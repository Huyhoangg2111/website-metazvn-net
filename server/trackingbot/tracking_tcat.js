/**
 * ============================================================
 * TRACKING_TCAT.JS - Tra cứu TCAT (T-Cat Logistics)
 * Đơn giản nhất: không captcha, truyền mã qua URL
 * ============================================================
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from './config.js';
import { launchBrowser, createPage, delay, closeBrowser, closePage } from './browser_utils.js';
import { createLogger } from './logger.js';

const log = createLogger("TCAT");

/**
 * Tra cứu trạng thái TCAT
 * @param {string} code - Mã vận đơn (12 chữ số)
 * @returns {Promise<string>} Kết quả dạng "Trạng thái | Thời gian"
 */
export async function track(code, browserRef, providedBrowser = null) {
    let shouldCloseBrowser = false;
    let browser = providedBrowser;
    if (!browser) {
        browser = await launchBrowser();
        shouldCloseBrowser = true;
    }
    if (browserRef) {
        browserRef.browser = browser;
    }
    const page = await createPage(browser);

    try {
        const url = `${config.urls["TCAT"]}?billID=${encodeURIComponent(code)}&method=result`;
        log.info(`Tra cứu: ${code}`);

        await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 });
        await delay(3000);

        // ===== TRÍCH XUẤT TỪ TRANG =====
        const data = await page.evaluate(() => {
            const result = {};
            const items = document.querySelectorAll("li");
            for (const li of items) {
                const text = li.innerText.trim();
                if (text.includes("目前狀態")) {
                    const lines = text.split("\n").map(l => l.trim()).filter(l => l);
                    if (lines.length >= 2) result.status = lines[1];
                }
                if (text.includes("資料登入時間")) {
                    const lines = text.split("\n").map(l => l.trim()).filter(l => l);
                    if (lines.length >= 2) result.time = lines[1];
                }
            }
            return result;
        });

        if (!data.status) {
            log.warn("Không tìm thấy trạng thái trên trang — đánh dấu TỒN");
            await closePage(page);
            if (shouldCloseBrowser) await closeBrowser(browser);
            return "TỒN";
        }

        const statusText = data.status;
        const timeText = data.time || "";

        // ===== GHÉP KẾT QUẢ =====
        const result = timeText ? `${statusText} | ${timeText}` : statusText;
        log.success(`KẾT QUẢ: ${result}`);

        await closePage(page);
        if (shouldCloseBrowser) await closeBrowser(browser);
        return result;

    } catch (e) {
        await closePage(page);
        if (shouldCloseBrowser) await closeBrowser(browser);
        log.error("Lỗi:", e.message);
        throw e;
    }
}

// ====== CHẾ ĐỘ STANDALONE ======
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
    const trackingNumber = process.argv[2];
    if (!trackingNumber) {
        console.log("❌ Thiếu mã vận đơn!");
        console.log("Cách dùng: node tracking_tcat.js <mã vận đơn>");
        process.exit(1);
    }

    track(trackingNumber)
        .then(result => {
            fs.writeFileSync("output.txt", result, "utf8");
            log.success("HOÀN THÀNH!");
            process.exit(0);
        })
        .catch(err => {
            fs.writeFileSync("output.txt", `ERROR: ${err?.message || String(err)}`, "utf8");
            process.exit(1);
        });
}
