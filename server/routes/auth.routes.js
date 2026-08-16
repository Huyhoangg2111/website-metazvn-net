import express from 'express';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import * as db from '../db/index.js';
import { authMiddleware } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { clearSessionCookie, setSessionCookie } from '../utils/session.js';

const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;

// Configure Google OAuth Client
const googleClient = GOOGLE_CLIENT_ID && GOOGLE_CLIENT_ID !== 'YOUR_GOOGLE_CLIENT_ID_HERE'
  ? new OAuth2Client(GOOGLE_CLIENT_ID)
  : null;

async function getPermissionsForUser(user) {
  if (user.role === 'super_admin') {
    const products = await db.all('SELECT code FROM products');
    return [...products.map(p => p.code), 'TRACKING'];
  }

  const perms = await db.all(`
    SELECT p.code FROM user_permissions up
    JOIN products p ON up.product_id = p.id
    WHERE up.user_id = ?
  `, [user.id]);

  const permissions = perms.map(p => p.code);
  if (user.access_tracking === 1) permissions.push('TRACKING');
  return permissions;
}

/**
 * GET /api/auth/google/client-id
 * Return Google Client ID to frontend for OAuth initialization.
 */
router.get('/google/client-id', (req, res) => {
  res.json({ clientId: GOOGLE_CLIENT_ID || '' });
});

router.get('/session', authMiddleware, async (req, res) => {
  try {
    const user = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!user) {
      clearSessionCookie(res);
      return res.status(401).json({ success: false, error: 'Session user no longer exists' });
    }

    const permissions = await getPermissionsForUser(user);
    res.json({
      success: true,
      user: { id: user.id, email: user.email, role: user.role, permissions }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Unable to load session' });
  }
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ success: true });
});

/**
 * POST /api/auth/google
 * Verify Google ID token and issue a JWT session token.
 * Rate limited to prevent brute-force attempts.
 */
router.post('/google', authLimiter, async (req, res) => {
  const { credential } = req.body;
  if (!credential) {
    return res.status(400).json({ success: false, error: 'Missing credential token' });
  }

  try {
    if (!googleClient) {
      return res.status(500).json({
        success: false,
        error: 'Google Client ID is not configured on server. Please check .env file.'
      });
    }
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload.email_verified) {
      return res.status(403).json({
        success: false,
        error: 'Email Google này chưa được xác minh.'
      });
    }
    const email = payload.email.toLowerCase().trim();

    // Lookup user in DB
    const user = await db.get('SELECT * FROM users WHERE email = ?', [email]);
    if (!user) {
      return res.status(403).json({
        success: false,
        error: 'Tài khoản Google này không được cấp quyền quản trị trên hệ thống.'
      });
    }

    // Fetch product permissions for JWT payload
    const permissions = await getPermissionsForUser(user);

    // Issue session JWT
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, permissions },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    setSessionCookie(res, token);

    res.json({
      success: true,
      user: { email: user.email, role: user.role, permissions }
    });

  } catch (error) {
    console.error('[Auth Error] Google verify failed:', error.message);
    res.status(401).json({ success: false, error: 'Đăng nhập Google thất bại hoặc Token không hợp lệ.' });
  }
});

export default router;
