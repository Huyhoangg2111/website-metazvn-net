/**
 * Database abstraction layer.
 *
 * Currently backed by SQLite. To migrate to PostgreSQL in the future:
 * 1. Replace the sqlite3 import with `pg` (node-postgres)
 * 2. Update the run/get/all helpers to use PG's pool.query()
 * 3. Adjust SQL placeholders from ? to $1, $2 etc.
 * 4. The rest of the codebase (routes) doesn't need to change.
 */

import sqlite3 from 'sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const projectRoot = path.join(__dirname, '..', '..');
const legacyDbPath = path.join(projectRoot, 'database.db');
const defaultDataDir = path.join(projectRoot, 'data');
const dbPath = process.env.DATABASE_PATH
  || (fs.existsSync(legacyDbPath) ? legacyDbPath : path.join(defaultDataDir, 'database.db'));
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const _db = new sqlite3.Database(dbPath);

// Enable WAL mode for better concurrent read performance
_db.run('PRAGMA journal_mode = WAL');
_db.run('PRAGMA foreign_keys = ON');

/** Execute a SQL statement (INSERT, UPDATE, DELETE, CREATE) */
export function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    _db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

/** Fetch a single row */
export function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    _db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

/** Fetch all matching rows */
export function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    _db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

/** Run a list of SQL statements in sequence (used by migrations) */
export async function runAll(statements) {
  for (const { sql, params } of statements) {
    await run(sql, params || []);
  }
}

/** Initialize database schema and seed default data */
export async function initDb() {
  // 1. Create products table (Software lists)
  await run(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      code TEXT UNIQUE NOT NULL,
      created_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `);

  // 2. Create users table (Google OAuth authorized admin/managers)
  await run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      role TEXT DEFAULT 'manager', -- 'super_admin' or 'manager'
      access_tracking INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `);

  // 3. Create permissions table (Manager software permissions)
  await run(`
    CREATE TABLE IF NOT EXISTS user_permissions (
      user_id INTEGER,
      product_id INTEGER,
      PRIMARY KEY (user_id, product_id),
      FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
    )
  `);

  // 4. Create licenses table
  await run(`
    CREATE TABLE IF NOT EXISTS licenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      license_key TEXT UNIQUE NOT NULL,
      machine_uuid TEXT,
      status TEXT DEFAULT 'active', -- 'active', 'blocked'
      expiry_date INTEGER NOT NULL,
      note TEXT,
      created_at INTEGER DEFAULT (strftime('%s', 'now')),
      FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
    )
  `);

  // 5. Create audit_logs table
  await run(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER,
      actor_email TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      metadata_json TEXT,
      ip TEXT,
      user_agent TEXT,
      created_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `);

  // 6. Create autoinbox_stats table
  await run(`
    CREATE TABLE IF NOT EXISTS autoinbox_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      license_key TEXT NOT NULL,
      run_date TEXT NOT NULL,          -- Format: YYYY-MM-DD
      fanpage_id TEXT NOT NULL,
      fanpage_name TEXT NOT NULL,
      fanpage_link TEXT NOT NULL,
      total_customers INTEGER DEFAULT 0,
      sent_success INTEGER DEFAULT 0,
      message_content TEXT,
      media_content TEXT,
      campaign_id TEXT,
      created_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `);

  await run(`CREATE INDEX IF NOT EXISTS idx_autoinbox_stats_key ON autoinbox_stats(license_key)`);
  await run(`CREATE INDEX IF NOT EXISTS idx_autoinbox_stats_date ON autoinbox_stats(run_date)`);

  // --- DB Migrations & Seeding ---
  
  // Ensure campaign_id column exists in autoinbox_stats (migration for existing databases)
  try {
    await run("ALTER TABLE autoinbox_stats ADD COLUMN campaign_id TEXT");
    console.log('[Database Migration] Added campaign_id column to autoinbox_stats table.');
  } catch (err) {
    // Column already exists, ignore
  }

  // Ensure index on campaign_id exists (must run after column is added)
  try {
    await run(`CREATE INDEX IF NOT EXISTS idx_autoinbox_stats_campaign ON autoinbox_stats(campaign_id)`);
  } catch (err) {
    // Ignore
  }
  
  // Ensure access_tracking column exists (migration for existing databases)
  try {
    await run("ALTER TABLE users ADD COLUMN access_tracking INTEGER DEFAULT 0");
    console.log('[Database Migration] Added access_tracking column to users table.');
  } catch (err) {
    // Column already exists, ignore
  }

  // Migrate existing Tracking permissions if TRACKING product exists
  try {
    const trackingProduct = await get("SELECT id FROM products WHERE code = 'TRACKING'");
    if (trackingProduct) {
      const trackingProdId = trackingProduct.id;
      const usersWithTracking = await all("SELECT user_id FROM user_permissions WHERE product_id = ?", [trackingProdId]);
      for (const row of usersWithTracking) {
        await run("UPDATE users SET access_tracking = 1 WHERE id = ?", [row.user_id]);
        console.log(`[Database Migration] Migrated access_tracking=1 for user ID: ${row.user_id}`);
      }
      // Clean up tracking from user_permissions and products table
      await run("DELETE FROM user_permissions WHERE product_id = ?", [trackingProdId]);
      await run("DELETE FROM products WHERE id = ?", [trackingProdId]);
      console.log('[Database Migration] Cleaned up legacy TRACKING product and permissions.');
    }
  } catch (err) {
    console.error('[Database Migration Error] Failed migrating tracking permissions:', err.message);
  }

  // Seed first product: Auto Inbox FB (EAIF) if none exists
  const existingProduct = await get('SELECT id FROM products WHERE code = ?', ['EAIF']);
  if (!existingProduct) {
    await run('INSERT INTO products (name, code) VALUES (?, ?)', ['Auto Inbox FB', 'EAIF']);
    console.log('[Database] Seeded initial product: Auto Inbox FB (EAIF)');
  }

  // Seed master admin if defined in environment variables and does not exist
  const masterEmail = process.env.MASTER_ADMIN_EMAIL;
  if (masterEmail) {
    const cleanEmail = masterEmail.trim().toLowerCase();
    const existingUser = await get('SELECT id FROM users WHERE email = ?', [cleanEmail]);
    if (!existingUser) {
      await run('INSERT INTO users (email, role, access_tracking) VALUES (?, ?, ?)', [cleanEmail, 'super_admin', 1]);
      console.log(`[Database] Seeded master super_admin: ${cleanEmail}`);
    } else {
      // Ensure role is super_admin and has access_tracking enabled
      await run('UPDATE users SET role = ?, access_tracking = 1 WHERE email = ?', ['super_admin', cleanEmail]);
    }
  }

  // 7. Create download_links table
  await run(`
    CREATE TABLE IF NOT EXISTS download_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_key TEXT UNIQUE NOT NULL,
      product_name TEXT NOT NULL,
      download_url TEXT NOT NULL,
      version TEXT,
      file_size TEXT,
      updated_date TEXT,
      created_at INTEGER DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `);

  // Seed default download links
  const defaultLinks = [
    { key: 'autoinbox', name: 'Auto Inbox', url: 'https://drive.google.com/uc?export=download&id=1UJZQkPw8j3tC-erqN3KL8Tny6XXMjzmR', ver: '3.0', size: '~390 KB', date: '23/06/2026' },
    { key: 'uidscanner', name: 'UID Scanner', url: '#', ver: '1.0-beta', size: 'Đang cập nhật', date: 'Đang phát triển' },
    { key: 'adsmanager', name: 'TikTok Manager', url: 'https://drive.google.com/uc?export=download&id=1dwJ_DIU8ltjFT99sEvBBW5DOePZ6F_Gm', ver: '1.0.0', size: '~56.8 MB', date: '24/06/2026' },
    { key: 'tiktoksalebot', name: 'Bot Tele TikTok Ads', url: '#', ver: '1.0.0', size: 'Chạy độc lập', date: '24/06/2026' },
    { key: 'tiktokandroid', name: 'TikTok Ads Android', url: '#', ver: '1.0.0-alpha', size: 'Đang cập nhật', date: 'Đang phát triển' },
    { key: 'recruitfb', name: 'Tuyển Dụng FB', url: '#', ver: '1.0.0-beta', size: 'Đang cập nhật', date: 'Đang phát triển' },
    { key: 'fbmanager', name: 'Facebook Manager', url: '#', ver: '1.0.0-alpha', size: 'Đang cập nhật', date: 'Đang phát triển' }
  ];

  for (const item of defaultLinks) {
    const existing = await get('SELECT id FROM download_links WHERE product_key = ?', [item.key]);
    if (!existing) {
      await run(`
        INSERT INTO download_links (product_key, product_name, download_url, version, file_size, updated_date)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [item.key, item.name, item.url, item.ver, item.size, item.date]);
    }
  }
  console.log('[Database] Download links table verified and seeded.');
}

export default { run, get, all, runAll, initDb };
