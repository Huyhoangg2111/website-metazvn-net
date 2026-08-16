import jwt from 'jsonwebtoken';
import * as db from '../db/index.js';
import { getTokenFromRequest } from '../utils/session.js';

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error('[FATAL] JWT_SECRET environment variable is not set. Refusing to start.');
}

/**
 * Verify JWT Bearer token and cross-check user still exists in DB.
 * Attaches req.user = { id, email, role } on success.
 */
export async function authMiddleware(req, res, next) {
  const token = getTokenFromRequest(req);
  if (!token) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Access token missing' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await db.get('SELECT * FROM users WHERE id = ?', [decoded.id]);
    if (!user) {
      return res.status(403).json({ success: false, error: 'Forbidden: Admin user no longer authorized' });
    }
    req.user = { id: user.id, email: user.email, role: user.role, access_tracking: user.access_tracking };
    next();
  } catch (error) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid or expired token' });
  }
}

/**
 * Only allow super_admin role. Must be used after authMiddleware.
 */
export function requireSuperAdmin(req, res, next) {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ success: false, error: 'Forbidden: Super Admin access required' });
  }
  next();
}

/**
 * Require tracking permission. Must be used after authMiddleware.
 */
export async function requireTrackingAccess(req, res, next) {
  if (req.user.role === 'super_admin') {
    return next();
  }
  try {
    const user = await db.get('SELECT access_tracking FROM users WHERE id = ?', [req.user.id]);
    if (user && user.access_tracking === 1) {
      return next();
    }
    return res.status(403).json({ success: false, error: 'Forbidden: Bạn không có quyền truy cập hệ thống tra cứu' });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * Get the list of product IDs the authenticated user can manage.
 * Super admins get all products; managers only get their assigned ones.
 */
export async function getAllowedProductIds(user) {
  if (user.role === 'super_admin') {
    const products = await db.all('SELECT id FROM products');
    return products.map(p => p.id);
  }
  const perms = await db.all(
    'SELECT product_id FROM user_permissions WHERE user_id = ?',
    [user.id]
  );
  return perms.map(p => p.product_id);
}

/**
 * Middleware: Verify the license key in req.body belongs to a product
 * the current manager is allowed to manage. Sets req.license on success.
 */
export async function verifyKeyOwnership(req, res, next) {
  const { key } = req.body;
  if (!key) {
    return res.status(400).json({ success: false, error: 'Thiếu thông tin Key' });
  }
  try {
    const license = await db.get('SELECT * FROM licenses WHERE license_key = ?', [key]);
    if (!license) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy Key' });
    }
    const allowed = await getAllowedProductIds(req.user);
    if (!allowed.includes(license.product_id)) {
      return res.status(403).json({ success: false, error: 'Bạn không có quyền thao tác trên key này' });
    }
    req.license = license;
    next();
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
}
