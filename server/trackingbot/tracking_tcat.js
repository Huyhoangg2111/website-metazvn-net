/**
 * ============================================================
 * TRACKING_TCAT.JS - Tra cứu TCAT (T-Cat Logistics)
 * Không captcha, truyền mã qua URL.
 *
 * Batch 1 safety:
 * - Chỉ trả "TỒN" khi trang có tín hiệu not-found rõ ràng.
 * - Thiếu selector/status nhưng trang không xác nhận not-found => throw parse error.
 * ============================================================
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from './config.js';
import { launchBrowser, createPage, delay, closeBrowser, closePage } from './browser_utils.js';
import { createLogger } from './logger.js';

const log = createLogger("TCAT");

const NOT_FOUND_MARKERS = [
    "查無資料",
    "查無貨號",
    "無此貨號",
    "查無配送資料",
    "查無此筆",
    "沒有符合",
];

/**
 * Tra cứu trạng thái TCAT
 * @param {string} code - Mã vận đơn (12 chữ số)
 * @returns {Promise<string>} Kết quả dạng "Trạng thái | Thời gian" hoặc "TỒN"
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

        const data = await page.evaluate((notFoundMarkers) => {
            const result = {
                status: "",
                time: "",
                notFound: false,
                bodySample: "",
            };

            const bodyText = document.body?.innerText || "";
            result.bodySample = bodyText.slice(0, 1500);
            result.notFound = notFoundMarkers.some((m) => bodyText.includes(m));

            const items = document.querySelectorAll("li");
            for (const li of items) {
                const text = (li.innerText || "").trim();
                if (text.includes("目前狀態")) {
                    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
                    if (lines.length >= 2) result.status = lines[1];
                }
                if (text.includes("資料登入時間")) {
                    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
                    if (lines.length >= 2) result.time = lines[1];
                }
            }
            return result;
        }, NOT_FOUND_MARKERS);

        if (!data.status) {
            if (data.notFound) {
                log.success("Website TCAT xác nhận không có dữ liệu → TỒN");
                await closePage(page);
                if (shouldCloseBrowser) await closeBrowser(browser);
                return "TỒN";
            }

            const err = new Error("TCAT parse_failed: không tìm thấy trạng thái nhưng trang không báo not-found");
            err.code = "TCAT_PARSE_FAILED";
            log.error(err.message);
            throw err;
        }

        const statusText = data.status;
        const timeText = data.time || "";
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
