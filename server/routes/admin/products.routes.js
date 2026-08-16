import express from 'express';
import * as db from '../../db/index.js';
import { authMiddleware, requireSuperAdmin } from '../../middleware/auth.js';
import { adminApiLimiter } from '../../middleware/rateLimit.js';
import { logRequestAudit } from '../../utils/audit.js';

const router = express.Router();
router.use(authMiddleware, adminApiLimiter);

/**
 * GET /api/admin/products
 * List products. Super admins see all; managers only see their permitted products.
 */
router.get('/', async (req, res) => {
  try {
    let rows;
    if (req.user.role === 'super_admin') {
      rows = await db.all('SELECT * FROM products ORDER BY id DESC');
    } else {
      rows = await db.all(`
        SELECT p.* FROM products p
        JOIN user_permissions up ON p.id = up.product_id
        WHERE up.user_id = ?
        ORDER BY p.id DESC
      `, [req.user.id]);
    }
    res.json({ success: true, data: rows });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/admin/products/create
 * Create a new product. Super admin only.
 * Body: { name, code }
 */
router.post('/create', requireSuperAdmin, async (req, res) => {
  const { name, code } = req.body;
  if (!name || !code) {
    return res.status(400).json({ success: false, error: 'Thiếu thông số name hoặc code' });
  }

  const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cleanName = String(name).trim();

  if (!cleanCode || cleanCode.length < 2) {
    return res.status(400).json({ success: false, error: 'Mã sản phẩm phải có ít nhất 2 ký tự chữ cái/số' });
  }

  try {
    const result = await db.run(
      'INSERT INTO products (name, code) VALUES (?, ?)',
      [cleanName, cleanCode]
    );
    logRequestAudit(req, 'CREATE_PRODUCT', 'products', result.id.toString(), { name: cleanName, code: cleanCode });
    res.json({ success: true, data: { id: result.id, name: cleanName, code: cleanCode } });
  } catch (error) {
    res.status(409).json({ success: false, error: 'Tên hoặc mã sản phẩm đã tồn tại.' });
  }
});

/**
 * DELETE /api/admin/products/:id
 * Delete a product and all its license keys. Super admin only.
 */
router.delete('/:id', requireSuperAdmin, async (req, res) => {
  const productId = parseInt(req.params.id);
  if (isNaN(productId)) {
    return res.status(400).json({ success: false, error: 'ID sản phẩm không hợp lệ' });
  }
  try {
    const product = await db.get('SELECT id, name FROM products WHERE id = ?', [productId]);
    if (!product) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy sản phẩm' });
    }
    await db.run('DELETE FROM products WHERE id = ?', [productId]);
    logRequestAudit(req, 'DELETE_PRODUCT', 'products', productId.toString(), { name: product.name });
    res.json({ success: true, message: `Đã xóa sản phẩm "${product.name}" và tất cả key thuộc về nó!` });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
