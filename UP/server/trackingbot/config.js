/**
 * ============================================================
 * CONFIG.JS - Cấu hình tập trung cho hệ thống tracking
 * ============================================================
 */

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const config = {
    // ── Server ──
    port: parseInt(process.env.PORT, 10) || 8386,

    // ── Browser / Puppeteer ──
    // VPS Ubuntu: headless=true (không cần GUI/X11).
    // Local debug: HEADLESS=false hoặc script --headed.
    browser: {
        headless: !["0", "false", "no", "off"].includes(
            String(process.env.HEADLESS ?? "true").trim().toLowerCase()
        ),
        viewport: { width: 1280, height: 900 },
        // Args bổ sung; browser_utils thêm no-sandbox / headless "new"
        args: [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-gpu",
            "--disable-dev-shm-usage",
        ],
        timeout: 60000,
    },

    // ── Google Sheets columns ──
    sheets: {
        rangeRead: "P2:W",       // Cột đọc
        colWrite: "W",           // Cột bắt đầu ghi (W = status, X = date, Y = time, Z = runTime)
        credentialsFile: path.join(__dirname, "credentials.json"),
    },

    // ── Retry ──
    retry: {
        maxAttempts711: 5,
        maxAttemptsFamily: 5,
        maxAttemptsHTC: 5,
        delayBetweenAttempts: 1500,
        delayAfterSubmit: 3000,
    },

    // ── Concurrency ──
    concurrency: {
        maxParallel: parseInt(process.env.MAX_PARALLEL, 10) || 2,
        delayBetweenBatches: 500,
    },

    // ── Carrier URLs ──
    urls: {
        "7-11": "https://eservice.7-11.com.tw/e-tracking/search.aspx",
        "FAMILY": "https://fmec.famiport.com.tw/FP_Entrance/QueryBox",
        "HCT": "https://www.hct.com.tw/Default_en.aspx",
        "TCAT": "https://www.t-cat.com.tw/Inquire/Trace.aspx",
    },

    // ── Captcha ──
    captcha: {
        lengths: {
            "7-11": 4,
            "HCT": 4,
            "FAMILY": 6,
        },
        ocrWhitelist: "0123456789",
    },
};

export default config;
