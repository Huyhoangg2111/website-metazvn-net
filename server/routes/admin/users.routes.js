import express from 'express';
import * as db from '../../db/index.js';
import { authMiddleware, requireSuperAdmin } from '../../middleware/auth.js';
import { adminApiLimiter } from '../../middleware/rateLimit.js';
import { logRequestAudit } from '../../utils/audit.js';

const router = express.Router();
router.use(authMiddleware, adminApiLimiter);

/**
 * GET /api/admin/users
 * List all admin users with their product permissions. Super admin only.
 */
router.get('/', requireSuperAdmin, async (req, res) => {
  try {
    const users = await db.all('SELECT id, email, role, access_tracking, created_at FROM users ORDER BY id DESC');
    const usersWithPermissions = await Promise.all(users.map(async (u) => {
      const perms = await db.all(`
        SELECT p.id, p.name
        FROM user_permissions up
        JOIN products p ON up.product_id = p.id
        WHERE up.user_id = ?
      `, [u.id]);
      return { ...u, products: perms };
    }));
    res.json({ success: true, data: usersWithPermissions });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/users/create
 * Grant admin access to a Google account. Super admin only.
 * Body: { email, role, product_ids: number[] }
 */
router.post('/create', requireSuperAdmin, async (req, res) => {
  const { email, role, product_ids, access_tracking } = req.body;
  if (!email) {
    return res.status(400).json({ success: false, error: 'Thiếu email Google' });
  }

  const cleanEmail = email.trim().toLowerCase();
  const validRole = ['super_admin', 'manager'].includes(role) ? role : 'manager';
  const validAccessTracking = access_tracking === 1 || access_tracking === true ? 1 : 0;

  try {
    const result = await db.run(
      'INSERT INTO users (email, role, access_tracking) VALUES (?, ?, ?)',
      [cleanEmail, validRole, validAccessTracking]
    );
    const userId = result.id;

    if (validRole === 'manager' && Array.isArray(product_ids) && product_ids.length > 0) {
      for (const prodId of product_ids) {
        if (Number.isInteger(prodId)) {
          await db.run(
            'INSERT OR IGNORE INTO user_permissions (user_id, product_id) VALUES (?, ?)',
            [userId, prodId]
          );
        }
      }
    }
    logRequestAudit(req, 'CREATE_USER', 'users', userId.toString(), { email: cleanEmail, role: validRole, access_tracking: validAccessTracking, product_ids });
    res.json({ success: true, message: 'Đã thêm tài khoản phân quyền thành công!' });
  } catch (error) {
    if (error.message && error.message.includes('UNIQUE')) {
      return res.status(409).json({ success: false, error: 'Email này đã được thêm từ trước.' });
    }
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/users/update-permissions
 * Update role and product permissions for an existing admin user. Super admin only.
 * Body: { user_id, role, product_ids: number[] }
 */
router.post('/update-permissions', requireSuperAdmin, async (req, res) => {
  const { user_id, role, product_ids, access_tracking } = req.body;
  if (!user_id || !role) {
    return res.status(400).json({ success: false, error: 'Thiếu user_id hoặc role' });
  }

  const validRole = ['super_admin', 'manager'].includes(role) ? role : 'manager';
  const uid = parseInt(user_id);
  const validAccessTracking = access_tracking === 1 || access_tracking === true ? 1 : 0;

  if (isNaN(uid)) {
    return res.status(400).json({ success: false, error: 'user_id không hợp lệ' });
  }

  // Prevent self-demotion
  if (uid === req.user.id && validRole !== 'super_admin') {
    return res.status(400).json({ success: false, error: 'Bạn không thể tự hạ quyền của chính mình' });
  }

  try {
    await db.run('UPDATE users SET role = ?, access_tracking = ? WHERE id = ?', [validRole, validAccessTracking, uid]);
    await db.run('DELETE FROM user_permissions WHERE user_id = ?', [uid]);

    if (validRole === 'manager' && Array.isArray(product_ids) && product_ids.length > 0) {
      for (const prodId of product_ids) {
        if (Number.isInteger(prodId)) {
          await db.run(
            'INSERT OR IGNORE INTO user_permissions (user_id, product_id) VALUES (?, ?)',
            [uid, prodId]
          );
        }
      }
    }
    logRequestAudit(req, 'UPDATE_USER_PERMISSIONS', 'users', uid.toString(), { role: validRole, access_tracking: validAccessTracking, product_ids });
    res.json({ success: true, message: 'Đã cập nhật quyền hạn thành công!' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * DELETE /api/admin/users/:id
 * Remove admin access from a user. Super admin only.
 * Cannot delete yourself.
 */
router.delete('/:id', requireSuperAdmin, async (req, res) => {
  const userId = parseInt(req.params.id);

  if (isNaN(userId)) {
    return res.status(400).json({ success: false, error: 'ID không hợp lệ' });
  }

  if (userId === req.user.id) {
    return res.status(400).json({ success: false, error: 'Bạn không thể tự xóa tài khoản của chính mình' });
  }

  try {
    const user = await db.get('SELECT email FROM users WHERE id = ?', [userId]);
    if (!user) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
    }
    await db.run('DELETE FROM users WHERE id = ?', [userId]);
    logRequestAudit(req, 'DELETE_USER', 'users', userId.toString(), { email: user.email });
    res.json({ success: true, message: `Đã xóa quyền truy cập của ${user.email}!` });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
