import express from 'express';
import * as db from '../db/index.js';
import { licenseLimiter } from '../middleware/rateLimit.js';

const router = express.Router();

/**
 * POST /api/license/verify
 * Public endpoint called by Chrome Extensions to validate a license key.
 * Rate limited per IP to prevent brute-force key guessing.
 *
 * Request body: { key: string, uuid: string }
 * Response status codes (in data.status):
 *   0 = Valid / Activated
 *   1 = Invalid / Blocked / Expired / Wrong device
 */
router.post('/verify', licenseLimiter, async (req, res) => {
  const { key, uuid } = req.body;

  if (!key || !uuid) {
    return res.status(400).json({ success: false, error: 'Thiếu thông số Key hoặc UUID' });
  }

  const cleanKey = String(key).trim();
  const cleanUuid = String(uuid).trim();

  if (cleanKey.length > 128 || cleanUuid.length > 128) {
    return res.status(400).json({ success: false, error: 'Thông số Key hoặc UUID không hợp lệ' });
  }

  try {
    const row = await db.get(`
      SELECT l.*, p.code AS product_code
      FROM licenses l
      JOIN products p ON l.product_id = p.id
      WHERE l.license_key = ?
    `, [cleanKey]);

    if (!row) {
      return res.json({ success: true, status: 1, message: 'Mã kích hoạt không đúng, đã bị khóa hoặc hết hạn sử dụng.' });
    }

    if (row.status === 'blocked') {
      return res.json({ success: true, status: 1, message: 'Mã kích hoạt không đúng, đã bị khóa hoặc hết hạn sử dụng.' });
    }

    const now = Math.floor(Date.now() / 1000);
    if (row.expiry_date < now) {
      return res.json({ success: true, status: 1, message: 'Mã kích hoạt không đúng, đã bị khóa hoặc hết hạn sử dụng.' });
    }

    // Device binding (atomic check-and-set)
    if (!row.machine_uuid || row.machine_uuid.trim() === '') {
      const updateResult = await db.run(
        'UPDATE licenses SET machine_uuid = ? WHERE id = ? AND (machine_uuid IS NULL OR machine_uuid = \'\')',
        [cleanUuid, row.id]
      );
      if (updateResult.changes !== 1) {
        return res.json({
          success: true,
          status: 1,
          message: 'Không thể liên kết thiết bị. Vui lòng liên hệ bộ phận hỗ trợ của META Z.'
        });
      }
      return res.json({
        success: true,
        status: 0,
        note: row.note || '',
        expiry_date: row.expiry_date,
        message: 'Kích hoạt bản quyền thành công! Thiết bị hiện tại đã được liên kết.'
      });
    }

    if (row.machine_uuid.toLowerCase() !== cleanUuid.toLowerCase()) {
      return res.json({
        success: true,
        status: 1,
        message: `Mã máy (UUID) không khớp! Vui lòng gửi mã này cho Admin để hỗ trợ đổi máy: ${cleanUuid}`
      });
    }

    return res.json({
      success: true,
      status: 0,
      note: row.note || '',
      expiry_date: row.expiry_date,
      message: 'Bản quyền hoạt động. Cảm ơn bạn đã sử dụng dịch vụ của META Z!'
    });

  } catch (error) {
    console.error('[License Verify Error]:', error);
    return res.status(500).json({ success: false, error: 'Lỗi cơ sở dữ liệu server' });
  }
});

/**
 * POST /api/license/track-campaign
 * Public endpoint called by Chrome Extensions to store campaign statistics.
 *
 * Request body: { key, fanpage_id, fanpage_name, fanpage_link, total_customers, sent_success, message_content, media_content }
 */
router.post('/track-campaign', async (req, res) => {
  const { key, campaign_id, fanpage_id, fanpage_name, fanpage_link, total_customers, sent_success, message_content, media_content } = req.body;

  if (!key) {
    return res.status(400).json({ success: false, error: 'Thiếu thông số Key' });
  }

  const cleanKey = String(key).trim();

  try {
    const row = await db.get(`
      SELECT l.*, p.code AS product_code
      FROM licenses l
      JOIN products p ON l.product_id = p.id
      WHERE l.license_key = ?
    `, [cleanKey]);

    if (!row) {
      return res.status(403).json({ success: false, error: 'Mã kích hoạt không đúng, đã bị khóa hoặc hết hạn sử dụng.' });
    }

    if (row.status === 'blocked') {
      return res.status(403).json({ success: false, error: 'Mã kích hoạt đã bị khóa.' });
    }

    const now = Math.floor(Date.now() / 1000);
    if (row.expiry_date < now) {
      return res.status(403).json({ success: false, error: 'Mã kích hoạt đã hết hạn sử dụng.' });
    }

    const runDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

    let existing = null;
    if (campaign_id) {
      existing = await db.get('SELECT id FROM autoinbox_stats WHERE campaign_id = ?', [campaign_id]);
    }

    if (existing) {
      await db.run(`
        UPDATE autoinbox_stats
        SET total_customers = ?, sent_success = ?, message_content = ?, media_content = ?, run_date = ?
        WHERE id = ?
      `, [
        parseInt(total_customers) || 0,
        parseInt(sent_success) || 0,
        String(message_content || ''),
        String(media_content || ''),
        runDate,
        existing.id
      ]);
    } else {
      await db.run(`
        INSERT INTO autoinbox_stats (
          license_key, run_date, fanpage_id, fanpage_name, fanpage_link, 
          total_customers, sent_success, message_content, media_content, campaign_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        cleanKey,
        runDate,
        String(fanpage_id || ''),
        String(fanpage_name || ''),
        String(fanpage_link || ''),
        parseInt(total_customers) || 0,
        parseInt(sent_success) || 0,
        String(message_content || ''),
        String(media_content || ''),
        campaign_id || null
      ]);
    }

    return res.json({ success: true, message: 'Lưu thống kê chiến dịch thành công' });

  } catch (error) {
    console.error('[Track Campaign Error]:', error);
    return res.status(500).json({ success: false, error: 'Lỗi cơ sở dữ liệu server' });
  }
});

router.get('/download-links', async (req, res) => {
  try {
    const links = await db.all('SELECT product_key, download_url, version, file_size, updated_date FROM download_links');
    return res.json({ success: true, links });
  } catch (error) {
    console.error('[Get Download Links Error]:', error);
    return res.status(500).json({ success: false, error: 'Lỗi cơ sở dữ liệu server' });
  }
});

export default router;
