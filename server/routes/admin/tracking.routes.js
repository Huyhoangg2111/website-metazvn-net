import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import multer from 'multer';
import cron from 'node-cron';
import { authMiddleware, requireTrackingAccess } from '../../middleware/auth.js';
import { adminApiLimiter } from '../../middleware/rateLimit.js';
import db from '../../db/index.js';
import jwt from 'jsonwebtoken';
import { getTokenFromSocket } from '../../utils/session.js';

import * as trackingBotModule from '../../trackingbot/main.js';
import { logRequestAudit } from '../../utils/audit.js';

const trackingBot = trackingBotModule.default || trackingBotModule;
const { runSheet, lookupCode, lookupCodes, killAllBrowsers } = trackingBot;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TRACKINGBOT_DIR = path.join(__dirname, '..', '..', 'trackingbot');
const TRACKING_DATA_DIR = process.env.TRACKING_DATA_DIR || path.join(__dirname, '..', '..', '..', 'data', 'trackingbot');
const CREDENTIALS_PATH = process.env.TRACKING_CREDENTIALS_PATH || path.join(TRACKING_DATA_DIR, 'credentials.json');
const APP_SETTINGS_PATH = path.join(TRACKING_DATA_DIR, 'app_settings.json');
const SHEET_CACHE_PATH = path.join(TRACKING_DATA_DIR, 'sheets_cache.json');
const UPLOAD_DIR = path.join(TRACKING_DATA_DIR, 'uploads');

fs.mkdirSync(TRACKING_DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 256 * 1024, files: 1 }
});

function parseAndValidateServiceAccountJson(raw) {
  const parsed = JSON.parse(raw);
  const isServiceAccount = parsed.type === 'service_account'
    && typeof parsed.client_email === 'string'
    && typeof parsed.private_key === 'string'
    && parsed.private_key.includes('BEGIN PRIVATE KEY');

  if (!isServiceAccount) {
    throw new Error('File không đúng định dạng Google service account credentials.');
  }
  return parsed;
}

export default function initTracking(io) {
  const router = express.Router();
  router.use(authMiddleware, requireTrackingAccess, adminApiLimiter);

  // ──────────────── STATE ────────────────
  const runningSheets = new Map();
  let globalAbort = false;
  let cronJob = null;
  let runAllActive = false;
  let runAllPromise = null;

  function sheetKey(spreadsheetId, sheetName) {
    return spreadsheetId + '::' + sheetName;
  }

  function hasActiveTrackingWork() {
    return runAllActive || runningSheets.size > 0;
  }

  // ── APP SETTINGS & CRON ──
  let appSettings = { cronEnabled: false, cronInterval: 30, executionMode: 'concurrent', sheetThreads: 3 };

  if (fs.existsSync(APP_SETTINGS_PATH)) {
    try {
      appSettings = { ...appSettings, ...JSON.parse(fs.readFileSync(APP_SETTINGS_PATH, 'utf8')) };
    } catch (e) {
      console.error('[TrackingBot] Lỗi đọc app_settings.json:', e.message);
    }
  }

  function saveAppSettings() {
    fs.writeFileSync(APP_SETTINGS_PATH, JSON.stringify(appSettings, null, 2), 'utf8');
    startCronJob();
  }

  function startCronJob() {
    if (cronJob) {
      if (cronJob.stop) cronJob.stop();
      else clearInterval(cronJob);
      cronJob = null;
    }

    if (appSettings.cronEnabled && appSettings.cronInterval > 0) {
      if (!appSettings.lastCronRun) appSettings.lastCronRun = Date.now();
      const intervalMin = appSettings.cronInterval;

      const cronCallback = async () => {
        appSettings.lastCronRun = Date.now();

        if (hasActiveTrackingWork()) {
          const msg = '⏭️ [CRON] Bỏ qua lượt này vì TrackingBot vẫn đang chạy.';
          console.log(msg);
          io.emit('log', { msg, type: 'system' });
          return;
        }

        console.log(`[CRON] Tự động chạy lúc ${new Date().toLocaleString()}`);
        io.emit('log', { msg: '🕒 [CRON] Bắt đầu tự động tra cứu...', type: 'system' });
        try {
          await runStartAll(true);
        } catch (e) {
          console.error('[CRON] TrackingBot error:', e.message);
          io.emit('log', { msg: '❌ [CRON] ' + e.message, type: 'error' });
        }
      };

      if (intervalMin <= 59) {
        cronJob = cron.schedule(`*/${intervalMin} * * * *`, cronCallback);
        cronJob.start();
      } else {
        cronJob = setInterval(cronCallback, intervalMin * 60 * 1000);
      }
      console.log(`[CRON] Lên lịch ${intervalMin} phút/lần.`);
    } else {
      appSettings.lastCronRun = null;
      console.log('[CRON] Tắt.');
    }
  }

  // ── SHEET CACHE API ──
  const sheetApi = {
    get: () => {
      if (fs.existsSync(SHEET_CACHE_PATH)) {
        try {
          return JSON.parse(fs.readFileSync(SHEET_CACHE_PATH, 'utf8'));
        } catch (_) {
          return [];
        }
      }
      return [];
    },
    save: (s) => {
      fs.writeFileSync(SHEET_CACHE_PATH, JSON.stringify(s), 'utf8');
      io.emit('sheets-updated');
    },
  };

  startCronJob();

  // ── BULK RUN LOCK ──
  async function runStartAll(isCron) {
    if (runAllActive) {
      io.emit('log', {
        msg: isCron
          ? '⏭️ [CRON] Bỏ qua vì một lượt Start All đang chạy.'
          : '⚠️ Start All bị từ chối vì một lượt khác đang chạy.',
        type: 'system',
      });
      return null;
    }

    const sheets = sheetApi.get();
    if (!sheets.length) {
      io.emit('log', { msg: '❌ Lỗi: Không có sheet.', type: 'error' });
      return null;
    }
    if (!fs.existsSync(CREDENTIALS_PATH)) {
      io.emit('log', { msg: '❌ Lỗi: Chưa có credentials.', type: 'error' });
      return null;
    }

    runAllActive = true;
    globalAbort = false;
    io.emit('run-all-status', { running: true });

    const execute = async () => {
      try {
        if (!isCron) {
          io.emit('log', { msg: '🚀 Bắt đầu quét thủ công...', type: 'system' });
        }

        const mode = appSettings.executionMode || 'concurrent';
        const threads = appSettings.sheetThreads || 3;
        io.emit('log', {
          msg: `🚀 Quét ${sheets.length} bảng [${mode === 'concurrent' ? 'Song song' : 'Lần lượt'}, ${threads} luồng/sheet]`,
          type: 'system',
        });

        global.lastRunStats = {
          codeCache: { thanhCong: [], hoan: [], khac: [], ton: [], loi: [] },
          summary: { thanhCong: 0, hoan: 0, khac: 0, ton: 0, khongDuLieu: 0 },
          perSheet: [],
        };

        const intercept = (d) => {
          if (global.lastRunStats.codeCache[d.status]) global.lastRunStats.codeCache[d.status].push(d);
        };

        if (mode === 'concurrent') {
          const results = await Promise.all(
            sheets.map((s, i) => startSheet(s, i, threads, intercept, { fromRunAll: true }))
          );
          results.forEach((st, i) => aggregateStats(st, sheets[i]));
        } else {
          for (let i = 0; i < sheets.length; i++) {
            if (globalAbort) {
              io.emit('log', { msg: '⏹ Dừng — bỏ ' + (sheets.length - i) + ' bảng', type: 'system' });
              break;
            }
            aggregateStats(
              await startSheet(sheets[i], i, threads, intercept, { fromRunAll: true }),
              sheets[i]
            );
          }
        }

        if (!globalAbort) io.emit('log', { msg: '\n✨ Hoàn thành!', type: 'summary' });
      } finally {
        // Dọn session HCT/browser còn sót đúng một lần sau toàn bộ job,
        // không dọn giữa từng sheet/carrier vì có thể giết task song song.
        try { await killAllBrowsers(); } catch (_) { /* ignore */ }
        runAllActive = false;
        runAllPromise = null;
        io.emit('run-all-status', { running: false });
      }
    };

    runAllPromise = execute();
    return runAllPromise;
  }

  function aggregateStats(st, sheet) {
    const lb = sheet.label || sheet.sheetName;
    if (st) {
      global.lastRunStats.summary.thanhCong += st.thanhCong;
      global.lastRunStats.summary.hoan += st.hoan;
      global.lastRunStats.summary.khac += st.khac;
      global.lastRunStats.summary.ton += st.ton || 0;
      global.lastRunStats.summary.khongDuLieu += st.khongDuLieu;
      global.lastRunStats.perSheet.push({ label: lb, ...st });
    } else {
      global.lastRunStats.perSheet.push({ label: lb, thanhCong: 0, hoan: 0, khac: 0, ton: 0, khongDuLieu: 0 });
    }
  }

  async function startSheet(sheet, index, maxParallel, interceptCallback = null, options = {}) {
    const key = sheetKey(sheet.spreadsheetId, sheet.sheetName);
    const display = sheet.label || sheet.sheetName;

    // Guard nằm ngay trong helper, không chỉ ở HTTP route.
    if (runningSheets.has(key)) {
      io.emit('log', {
        msg: `⏭️ [${display}] Bỏ qua vì sheet này đang chạy.`,
        type: 'system',
        sheetKey: key,
      });
      return null;
    }

    const ctl = new AbortController();
    runningSheets.set(key, ctl);
    io.emit('sheet-status', { key, running: true });

    const logFn = (msg) =>
      io.emit('log', { msg: msg.replace('[' + sheet.sheetName + ']', '[' + display + ']'), sheetName: display, sheetKey: key });

    let stats = null;
    try {
      stats = await runSheet({
        spreadsheetId: sheet.spreadsheetId,
        sheetName: sheet.sheetName,
        credentialsPath: CREDENTIALS_PATH,
        log: logFn,
        signal: ctl.signal,
        maxParallel: maxParallel || 3,
        onProgress: (p) => io.emit('sheet-progress', { key, ...p }),
        onCodeResult: (d) => {
          if (interceptCallback) interceptCallback(d);
          io.emit('code-result', { key, ...d });
        },
      });

      if (stats) {
        io.emit('log', {
          msg: '🏁 [' + display + '] ✅' + stats.thanhCong + ' 🔄' + stats.hoan + ' 📦' + stats.khac + ' 📥' + (stats.ton || 0) + ' ❌' + stats.khongDuLieu,
          type: 'summary',
          sheetKey: key,
        });
      }
    } catch (e) {
      if (e?.name !== 'AbortError' && e?.message !== 'ABORTED' && e?.code !== 'TRACKING_ABORTED') {
        io.emit('log', { msg: '❌ [' + display + '] ' + e.message, type: 'error', sheetKey: key });
      }
    } finally {
      // Chỉ xóa controller nếu vẫn là controller của run này.
      // Tránh run cũ xóa state của run mới trong trường hợp race.
      if (runningSheets.get(key) === ctl) {
        runningSheets.delete(key);
        io.emit('sheet-status', { key, running: false });
      }

      // Run sheet đơn lẻ: dọn session/browser khi không còn sheet nào chạy.
      if (!options.fromRunAll && runningSheets.size === 0) {
        try { await killAllBrowsers(); } catch (_) { /* ignore */ }
      }
    }
    return stats;
  }

  // ── ROUTE MAPPINGS ──
  router.get('/settings', (req, res) => {
    let nextRun = null;
    if (appSettings.cronEnabled && cronJob) {
      nextRun = (appSettings.lastCronRun || Date.now()) + appSettings.cronInterval * 60000;
    }
    res.json({ ...appSettings, nextRunTime: nextRun });
  });

  router.post('/settings', (req, res) => {
    const { enabled, intervalMin, executionMode, sheetThreads, sheetsCache } = req.body;
    if (enabled !== undefined) appSettings.cronEnabled = !!enabled;
    if (intervalMin !== undefined) appSettings.cronInterval = parseInt(intervalMin) || 30;
    if (executionMode !== undefined) appSettings.executionMode = executionMode;
    if (sheetThreads !== undefined) appSettings.sheetThreads = parseInt(sheetThreads) || 3;
    saveAppSettings();
    if (Array.isArray(sheetsCache)) sheetApi.save(sheetsCache);
    logRequestAudit(req, 'UPDATE_TRACKING_SETTINGS', 'tracking_settings', null, { enabled, intervalMin, executionMode, sheetThreads });
    res.json({ success: true, settings: appSettings });
  });

  router.get('/sheets', (req, res) => {
    res.json({ success: true, sheets: sheetApi.get() });
  });

  router.get('/credentials/status', (req, res) => {
    const exists = fs.existsSync(CREDENTIALS_PATH);
    let info = null;
    if (exists) {
      try {
        const c = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
        info = { project_id: c.project_id || '', client_email: c.client_email || '' };
      } catch (_) {}
    }
    res.json({ configured: exists, info });
  });

  router.post('/credentials', upload.single('file'), (req, res) => {
    try {
      let parsed;
      if (req.file) {
        const content = fs.readFileSync(req.file.path, 'utf8');
        parsed = parseAndValidateServiceAccountJson(content);
        fs.copyFileSync(req.file.path, CREDENTIALS_PATH);
        fs.unlinkSync(req.file.path);
      } else if (req.body && req.body.json) {
        parsed = parseAndValidateServiceAccountJson(req.body.json);
        fs.writeFileSync(CREDENTIALS_PATH, JSON.stringify(parsed, null, 2), 'utf8');
      } else {
        return res.status(400).json({ error: 'Không có file hoặc JSON' });
      }
      logRequestAudit(req, 'UPLOAD_CREDENTIALS', 'tracking_credentials', null, { project_id: parsed.project_id, client_email: parsed.client_email });
      res.json({ success: true, info: { project_id: parsed.project_id || '', client_email: parsed.client_email || '' } });
    } catch (e) {
      if (req.file?.path && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      res.status(400).json({ error: 'JSON không hợp lệ: ' + e.message });
    }
  });

  router.get('/status', (req, res) => {
    const running = {};
    for (const [key] of runningSheets) running[key] = true;
    res.json({ running, runAllActive });
  });

  router.post('/start-all', async (req, res) => {
    if (runAllActive || runningSheets.size > 0) {
      return res.status(409).json({ error: 'TrackingBot đang chạy. Hãy chờ hoặc dừng job hiện tại.' });
    }

    if (req.body?.sheets?.length) sheetApi.save(req.body.sheets);
    logRequestAudit(req, 'START_ALL_TRACKING', 'tracking_job', null, { sheets_count: req.body?.sheets?.length || 0 });
    res.json({ success: true });

    runStartAll(req.body?.isCron === true).catch((e) => {
      console.error('[TrackingBot] Start All error:', e.message);
      io.emit('log', { msg: '❌ Start All: ' + e.message, type: 'error' });
    });
  });

  router.post('/start-sheet', async (req, res) => {
    const { spreadsheetId, sheetName, label, maxParallel } = req.body;
    if (!spreadsheetId || !sheetName) return res.status(400).json({ error: 'Thiếu thông tin' });
    if (!fs.existsSync(CREDENTIALS_PATH)) return res.status(400).json({ error: 'Chưa có credentials' });
    if (runAllActive) return res.status(409).json({ error: 'Start All đang chạy' });

    const key = sheetKey(spreadsheetId, sheetName);
    if (runningSheets.has(key)) return res.status(409).json({ error: 'Đang chạy' });

    res.json({ success: true });
    startSheet({ spreadsheetId, sheetName, label }, 0, maxParallel || appSettings.sheetThreads || 3)
      .catch((e) => io.emit('log', { msg: '❌ [' + (label || sheetName) + '] ' + e.message, type: 'error' }));
  });

  router.post('/stop-sheet', (req, res) => {
    const { spreadsheetId, sheetName } = req.body;
    const key = sheetKey(spreadsheetId, sheetName);
    const ctl = runningSheets.get(key);
    if (!ctl) return res.status(400).json({ error: 'Không chạy' });
    ctl.abort();
    io.emit('log', { msg: '⏹ Dừng [' + sheetName + ']', type: 'system', sheetKey: key });
    res.json({ success: true });
  });

  router.post('/stop-all', async (req, res) => {
    globalAbort = true;
    const keys = [];
    for (const [k, c] of runningSheets) {
      c.abort();
      keys.push(k);
    }

    // Không clear map trước khi worker finally chạy; như vậy controller cũ
    // vẫn có thể tự xác nhận ownership trước khi xóa state.
    await killAllBrowsers();

    logRequestAudit(req, 'STOP_ALL_TRACKING', 'tracking_job', null, null);
    io.emit('log', { msg: '⏹ Đã gửi lệnh dừng tất cả', type: 'system' });
    res.json({ success: true, stopping: keys.length, runAllActive });
  });

  router.post('/lookup', async (req, res) => {
    const { spreadsheetId, sheetName, code, label } = req.body;
    if (!spreadsheetId || !sheetName || !code) return res.status(400).json({ error: 'Thiếu dữ liệu' });
    if (!fs.existsSync(CREDENTIALS_PATH)) return res.status(400).json({ error: 'Chưa có credentials' });
    if (hasActiveTrackingWork()) return res.status(409).json({ error: 'TrackingBot đang chạy; tránh tra cứu chồng task.' });

    res.json({ success: true });
    const logFn = (msg) => io.emit('log', { msg, sheetName: label || sheetName, type: '' });
    try {
      const r = await lookupCode({ spreadsheetId, sheetName, code: code.trim(), credentialsPath: CREDENTIALS_PATH, log: logFn });
      if (r) logFn('✅ Kết quả: ' + r.status + ' | ' + r.time);
      else logFn('❌ Không có kết quả');
    } catch (e) {
      io.emit('log', { msg: '❌ ' + e.message, type: 'error' });
    }
  });

  router.post('/lookup-all', async (req, res) => {
    const { codes, sheets, maxParallel } = req.body;
    if (!codes?.length) return res.status(400).json({ error: 'Chưa có mã' });
    if (!sheets?.length) return res.status(400).json({ error: 'Chưa có sheet' });
    if (!fs.existsSync(CREDENTIALS_PATH)) return res.status(400).json({ error: 'Chưa có credentials' });
    if (hasActiveTrackingWork()) return res.status(409).json({ error: 'TrackingBot đang chạy; tránh tra cứu chồng task.' });

    res.json({ success: true });
    io.emit('lookup-log', { msg: '🔍 Tra cứu ' + codes.length + ' mã...', type: 'system' });
    try {
      await lookupCodes({
        codes,
        sheets,
        credentialsPath: CREDENTIALS_PATH,
        log: (m) => io.emit('lookup-log', { msg: m }),
        maxParallel: maxParallel || 3,
      });
      io.emit('lookup-log', { msg: '\n✨ Xong!', type: 'summary' });
    } catch (e) {
      io.emit('lookup-log', { msg: '❌ ' + e.message, type: 'error' });
    } finally {
      try { await killAllBrowsers(); } catch (_) { /* ignore */ }
    }
    io.emit('lookup-done', {});
  });

  // ── SOCKET.IO LISTENERS ──
  const sharedUiState = {
    logs: [],
    sheetProgress: {},
    maxLogs: 1000,
  };

  const originalIoEmit = io.emit.bind(io);
  io.emit = (event, data) => {
    if (event === 'log' && data) {
      sharedUiState.logs.push(data);
      if (sharedUiState.logs.length > sharedUiState.maxLogs) {
        sharedUiState.logs.splice(0, sharedUiState.logs.length - sharedUiState.maxLogs);
      }
    }
    if (event === 'sheet-progress' && data && data.key) {
      sharedUiState.sheetProgress[data.key] = {
        current: data.current,
        total: data.total,
        stats: data.stats,
      };
    }
    if (event === 'sheet-status' && data && data.key && data.running) {
      if (!sharedUiState.sheetProgress[data.key]) {
        sharedUiState.sheetProgress[data.key] = { current: 0, total: 0, stats: null };
      }
    }
    return originalIoEmit(event, data);
  };

  io.use(async (socket, next) => {
    const token = getTokenFromSocket(socket);
    if (!token) return next(new Error('Unauthorized: Token missing'));
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await db.get('SELECT role, access_tracking FROM users WHERE id = ?', [decoded.id]);
      if (!user) {
        return next(new Error('Unauthorized: User not found'));
      }
      const isSuper = user.role === 'super_admin';
      const isTrackingManager = user.role === 'manager' && user.access_tracking === 1;

      if (!isSuper && !isTrackingManager) {
        return next(new Error('Forbidden: Cần quyền quản lý TrackingBot'));
      }
      socket.user = decoded;
      next();
    } catch (e) {
      return next(new Error('Unauthorized: Token invalid'));
    }
  });

  io.on('connection', (socket) => {
    const running = {};
    for (const [key] of runningSheets) running[key] = true;

    let nextRun = null;
    if (appSettings.cronEnabled && cronJob) {
      nextRun = (appSettings.lastCronRun || Date.now()) + appSettings.cronInterval * 60000;
    }

    socket.emit('state-sync', {
      running,
      runAllActive,
      logs: sharedUiState.logs,
      sheetProgress: sharedUiState.sheetProgress,
      settings: { ...appSettings, nextRunTime: nextRun },
    });

    socket.emit('init-status', { running, runAllActive });
  });

  return router;
}
