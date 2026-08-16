import express from 'express';
import * as db from '../../db/index.js';
import { authMiddleware, verifyKeyOwnership, getAllowedProductIds } from '../../middleware/auth.js';
import { adminApiLimiter } from '../../middleware/rateLimit.js';
import { generateUniqueLicenseKey } from '../../utils/keygen.js';
import { logRequestAudit } from '../../utils/audit.js';

const router = express.Router();

// Apply auth + rate limit to all routes in this module
router.use(authMiddleware, adminApiLimiter);

function parseDays(value, { allowLifetime = false } = {}) {
  const days = Number(value);
  if (allowLifetime && days === -1) return -1;
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    throw new Error('Số ngày phải là số nguyên từ 1 đến 3650.');
  }
  return days;
}

/**
 * GET /api/admin/me
 * Return the currently authenticated user's profile.
 */
router.get('/me', (req, res) => {
  res.json({ success: true, user: req.user });
});

/**
 * GET /api/admin/stats
 * Aggregated license key stats for the products the user can manage.
 */
router.get('/stats', async (req, res) => {
  try {
    const allowed = await getAllowedProductIds(req.user);
    if (allowed.length === 0) {
      return res.json({ success: true, stats: { total: 0, active: 0, bound: 0, blocked: 0 } });
    }

    const ph = allowed.map(() => '?').join(',');
    const now = Math.floor(Date.now() / 1000);

    const [total, active, bound, blocked] = await Promise.all([
      db.get(`SELECT COUNT(*) as c FROM licenses WHERE product_id IN (${ph})`, allowed),
      db.get(`SELECT COUNT(*) as c FROM licenses WHERE product_id IN (${ph}) AND status='active' AND expiry_date>?`, [...allowed, now]),
      db.get(`SELECT COUNT(*) as c FROM licenses WHERE product_id IN (${ph}) AND machine_uuid IS NOT NULL AND machine_uuid!=''`, allowed),
      db.get(`SELECT COUNT(*) as c FROM licenses WHERE product_id IN (${ph}) AND status='blocked'`, allowed),
    ]);

    res.json({
      success: true,
      stats: { total: total.c, active: active.c, bound: bound.c, blocked: blocked.c }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/admin/list
 * List all license keys the user can manage.
 */
router.get('/list', async (req, res) => {
  try {
    const allowed = await getAllowedProductIds(req.user);
    if (allowed.length === 0) return res.json({ success: true, data: [] });

    const ph = allowed.map(() => '?').join(',');
    const rows = await db.all(`
      SELECT l.*, p.name AS product_name, p.code AS product_code
      FROM licenses l
      JOIN products p ON l.product_id = p.id
      WHERE l.product_id IN (${ph})
      ORDER BY l.id DESC
    `, allowed);

    res.json({ success: true, data: rows });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/create
 * Create a new license key for a product the user can manage.
 * Body: { product_id, days, note }
 */
router.post('/create', async (req, res) => {
  const { product_id, days, note } = req.body;
  if (!product_id || !days) {
    return res.status(400).json({ success: false, error: 'Thiếu thông số product_id hoặc days' });
  }

  try {
    const validDays = parseDays(days, { allowLifetime: true });
    const allowed = await getAllowedProductIds(req.user);
    const prodId = parseInt(product_id);
    if (!allowed.includes(prodId)) {
      return res.status(403).json({ success: false, error: 'Bạn không có quyền tạo key cho sản phẩm này' });
    }

    const product = await db.get('SELECT code FROM products WHERE id = ?', [prodId]);
    if (!product) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy sản phẩm' });
    }

    // Unique key generation with collision check
    const key = await generateUniqueLicenseKey(product.code, async (k) => {
      const row = await db.get('SELECT id FROM licenses WHERE license_key = ?', [k]);
      return !!row;
    });

    const expiryDate = validDays === -1
      ? Math.floor(new Date('2099-12-31').getTime() / 1000)
      : Math.floor(Date.now() / 1000) + (validDays * 86400);

    await db.run(
      'INSERT INTO licenses (product_id, license_key, expiry_date, note) VALUES (?, ?, ?, ?)',
      [prodId, key, expiryDate, note || '']
    );

    logRequestAudit(req, 'CREATE_LICENSE', 'licenses', key, { product_id: prodId, days: validDays, expiryDate, note });

    res.json({ success: true, key });
  } catch (error) {
    if (error.message.includes('Số ngày')) {
      return res.status(400).json({ success: false, error: error.message });
    }
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/reset-uuid
 * Reset the bound device UUID for a license key.
 */
router.post('/reset-uuid', verifyKeyOwnership, async (req, res) => {
  try {
    await db.run('UPDATE licenses SET machine_uuid = NULL WHERE id = ?', [req.license.id]);
    logRequestAudit(req, 'RESET_LICENSE_UUID', 'licenses', req.license.id.toString(), { license_key: req.license.license_key });
    res.json({ success: true, message: 'Đã xóa liên kết thiết bị thành công!' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/block
 * Block a license key.
 */
router.post('/block', verifyKeyOwnership, async (req, res) => {
  try {
    await db.run("UPDATE licenses SET status='blocked' WHERE id = ?", [req.license.id]);
    logRequestAudit(req, 'BLOCK_LICENSE', 'licenses', req.license.id.toString(), { license_key: req.license.license_key });
    res.json({ success: true, message: 'Đã khóa Key thành công!' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/unblock
 * Unblock a license key.
 */
router.post('/unblock', verifyKeyOwnership, async (req, res) => {
  try {
    await db.run("UPDATE licenses SET status='active' WHERE id = ?", [req.license.id]);
    logRequestAudit(req, 'UNBLOCK_LICENSE', 'licenses', req.license.id.toString(), { license_key: req.license.license_key });
    res.json({ success: true, message: 'Đã mở khóa Key thành công!' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/extend
 * Extend a license key's expiry date.
 * Body: { key, days }
 */
router.post('/extend', verifyKeyOwnership, async (req, res) => {
  try {
    const extendDays = parseDays(req.body.days);
    const now = Math.floor(Date.now() / 1000);
    const base = req.license.expiry_date < now ? now : req.license.expiry_date;
    const newExpiry = base + extendDays * 86400;
    await db.run('UPDATE licenses SET expiry_date = ? WHERE id = ?', [newExpiry, req.license.id]);
    logRequestAudit(req, 'EXTEND_LICENSE', 'licenses', req.license.id.toString(), { license_key: req.license.license_key, days: extendDays, newExpiry });
    res.json({ success: true, message: `Gia hạn thành công thêm ${extendDays} ngày!` });
  } catch (error) {
    if (error.message.includes('Số ngày')) {
      return res.status(400).json({ success: false, error: error.message });
    }
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/delete
 * Permanently delete a license key.
 */
router.post('/delete', verifyKeyOwnership, async (req, res) => {
  try {
    await db.run('DELETE FROM licenses WHERE id = ?', [req.license.id]);
    logRequestAudit(req, 'DELETE_LICENSE', 'licenses', req.license.id.toString(), { license_key: req.license.license_key });
    res.json({ success: true, message: 'Đã xóa Key thành công khỏi hệ thống!' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/admin/autoinbox-stats
 * Get tracking statistics of Auto Inbox FB tool.
 */
router.get('/autoinbox-stats', async (req, res) => {
  try {
    const allowed = await getAllowedProductIds(req.user);
    const eaifProduct = await db.get("SELECT id FROM products WHERE code = 'EAIF'");
    if (!eaifProduct || !allowed.includes(eaifProduct.id)) {
      return res.json({ success: true, data: [] });
    }

    const rows = await db.all(`
      SELECT s.*, l.note AS customer_note, l.status AS key_status
      FROM autoinbox_stats s
      LEFT JOIN licenses l ON s.license_key = l.license_key
      ORDER BY s.id DESC
    `);

    res.json({ success: true, data: rows });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/autoinbox-stats/delete
 * Delete a campaign tracking record.
 */
router.post('/autoinbox-stats/delete', async (req, res) => {
  const { id } = req.body;
  if (!id) {
    return res.status(400).json({ success: false, error: 'Thiếu thông số id' });
  }

  try {
    const allowed = await getAllowedProductIds(req.user);
    const eaifProduct = await db.get("SELECT id FROM products WHERE code = 'EAIF'");
    if (!eaifProduct || !allowed.includes(eaifProduct.id)) {
      return res.status(403).json({ success: false, error: 'Bạn không có quyền quản lý thống kê sản phẩm này' });
    }

    await db.run('DELETE FROM autoinbox_stats WHERE id = ?', [id]);
    logRequestAudit(req, 'DELETE_AUTOINBOX_STAT', 'autoinbox_stats', id.toString(), {});
    res.json({ success: true, message: 'Đã xóa thống kê thành công!' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/admin/download-links
 * Get all download links configurations for admin editing.
 */
router.get('/download-links', async (req, res) => {
  try {
    const links = await db.all('SELECT * FROM download_links ORDER BY id ASC');
    res.json({ success: true, links });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/download-links
 * Update download links configurations.
 */
router.post('/download-links', async (req, res) => {
  const { links } = req.body; // Expect array: [{ product_key, download_url, version, file_size, updated_date }]
  if (!Array.isArray(links)) {
    return res.status(400).json({ success: false, error: 'Dữ liệu không hợp lệ!' });
  }

  try {
    // Only allow super_admin to configure download links
    if (req.user.role !== 'super_admin') {
      return res.status(403).json({ success: false, error: 'Bạn không có quyền thực hiện chức năng này!' });
    }

    for (const link of links) {
      await db.run(`
        UPDATE download_links
        SET download_url = ?, version = ?, file_size = ?, updated_date = ?, updated_at = (strftime('%s', 'now'))
        WHERE product_key = ?
      `, [
        String(link.download_url || '#'),
        String(link.version || ''),
        String(link.file_size || ''),
        String(link.updated_date || ''),
        link.product_key
      ]);
    }

    logRequestAudit(req, 'UPDATE_DOWNLOAD_LINKS', 'download_links', 'all', { count: links.length });
    res.json({ success: true, message: 'Đã lưu cấu hình link tải thành công!' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
