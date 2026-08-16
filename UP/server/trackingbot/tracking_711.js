/**
 * ============================================================
 * TRACKING_711.JS - Tra cứu 7-Eleven Logistics
 * Có captcha 4 chữ số, dùng shared captcha_solver
 * ============================================================
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from './config.js';
import { recognizeCaptcha } from './captcha_solver.js';
import { launchBrowser, createPage, navigateTo, clearAndType, delay, closeBrowser, closePage } from './browser_utils.js';
import { createLogger } from './logger.js';

const log = createLogger("711");

const URL_711 = config.urls["7-11"];
const CAPTCHA_LENGTH = config.captcha.lengths["7-11"];
const MAX_ATTEMPTS = config.retry.maxAttempts711;

/**
 * Các trạng thái "hoàn" cần phát hiện trong lịch sử 7-11
 */
const RETURN_KEYWORDS_711 = [
    "退貨門市",
];

/**
 * Trích xuất trạng thái + thời gian từ trang kết quả
 * Quét toàn bộ lịch sử, nếu có trạng thái hoàn → ép "Hoàn"
 */
async function extractData(page) {
    try {
        await delay(2000);

        const result = await page.evaluate((returnKeywords) => {
            const dateRegex = /(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2})/;
            const elements = Array.from(document.querySelectorAll("div, li, td, p, span"));

            // 1. Thu thập toàn bộ lịch sử trạng thái
            const historyEntries = [];
            let latestStatus = "";
            let latestTime = "";

            for (const el of elements) {
                if (el.children.length > 2) continue;
                const text = el.innerText.trim();
                const match = text.match(dateRegex);

                if (match) {
                    const time = match[0];
                    const lines = text.split("\n").map(l => l.trim()).filter(l => l);
                    const dateIndex = lines.findIndex(l => l.includes(time));

                    let status = "";
                    if (dateIndex > 0) {
                        status = lines[dateIndex - 1];
                    } else if (lines.length > 1 && dateIndex === 0) {
                        status = lines[1];
                    }

                    if (status && time) {
                        historyEntries.push({ status, time });
                        // Entry đầu tiên = trạng thái mới nhất
                        if (!latestStatus) {
                            latestStatus = status;
                            latestTime = time;
                        }
                    }
                }
            }

            // 2. Kiểm tra có trạng thái hoàn trong lịch sử không
            const hasReturn = historyEntries.some(entry =>
                returnKeywords.some(kw => entry.status.includes(kw))
            );

            if (!latestStatus || !latestTime) return null;

            return { status: latestStatus, time: latestTime, hasReturn };
        }, RETURN_KEYWORDS_711);

        if (result && result.status && result.time) {
            if (result.hasReturn) {
                log.warn("Phát hiện trạng thái hoàn trong lịch sử → ép trạng thái Hoàn");
                return `退貨門市 | ${result.time}`;
            }
            return `${result.status} | ${result.time}`;
        }
        return null;
    } catch (e) {
        log.error("Lỗi trích xuất:", e.message);
        return null;
    }
}

/**
 * Tra cứu trạng thái 7-11
 * @param {string} code - Mã vận đơn (1 chữ cái + 11 số)
 * @returns {Promise<string|null>} Kết quả dạng "Trạng thái | Thời gian" hoặc null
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
    let page = await createPage(browser);
    let dialogMessage = "";

    // Tự động dismiss alert() popup (7-11 dùng alert khi sai captcha)
    function setupDialogHandler(p) {
        p.on("dialog", async (dialog) => {
            dialogMessage = dialog.message();
            log.debug(`Dialog: "${dialogMessage}"`);
            await dialog.accept();
        });
    }
    setupDialogHandler(page);

    try {
        await navigateTo(page, URL_711, 2000);
        log.info(`Tra cứu: ${code}`);

        let attempts = 0;

        while (attempts < MAX_ATTEMPTS) {
            attempts++;
            dialogMessage = "";
            log.info(`Lần ${attempts}/${MAX_ATTEMPTS}`);

            try {
                const inputCode = await page.$("#txtProductNum");
                const inputCaptcha = await page.$("#tbChkCode");
                const captchaImg = await page.$("#ImgVCode");

                if (!inputCode || !inputCaptcha || !captchaImg) {
                    log.warn("Không tìm thấy form, reload...");
                    await page.reload({ waitUntil: "networkidle2" });
                    await delay(1500);
                    continue;
                }

                // Điền mã vận đơn
                await clearAndType(inputCode, code);

                // Đọc captcha
                await delay(500);
                const buffer = await captchaImg.screenshot();
                const captchaText = await recognizeCaptcha(buffer, CAPTCHA_LENGTH);
                log.debug(`OCR: ${captchaText || "___"}`);

                if (captchaText && captchaText.length === CAPTCHA_LENGTH) {
                    await clearAndType(inputCaptcha, captchaText);

                    const btnSearch = await page.$("#btnSearch") || await page.$('input[type="submit"]');
                    if (btnSearch) {
                        await btnSearch.click();
                        await delay(config.retry.delayAfterSubmit);

                        // Alert popup đã bị bắt bởi dialog handler
                        if (dialogMessage.includes("驗證碼") || dialogMessage.includes("錯誤")) {
                            log.warn("Sai captcha (alert popup)");
                            await page.reload({ waitUntil: "networkidle2" });
                            await delay(1500);
                            continue;
                        }

                        const content = await page.content();

                        if (content.includes("貨態追蹤")) {
                            log.success("Tra cứu thành công!");
                            await delay(1000);
                            const result = await extractData(page);
                            if (result) {
                                log.success(`KẾT QUẢ: ${result}`);
                                await closePage(page);
                                if (shouldCloseBrowser) await closeBrowser(browser);
                                return result;
                            }
                        } else if (content.includes("驗證碼") || content.includes("錯誤")) {
                            log.warn("Sai captcha");
                        } else if (content.includes("查無")) {
                            log.error("Mã đơn không tồn tại!");
                            break;
                        }
                    }
                }

                await page.reload({ waitUntil: "networkidle2" });
                await delay(config.retry.delayBetweenAttempts);

            } catch (retryError) {
                // Xử lý protocolTimeout — đóng page cũ, mở page mới;
                // chỉ đóng browser nếu module tự quản lý browser.
                log.warn(`Lỗi lần ${attempts}: ${retryError.message.substring(0, 80)}`);
                try { await closePage(page); } catch (e) { /* ignore */ }
                if (shouldCloseBrowser) {
                    try { await closeBrowser(browser); } catch (e) { /* ignore */ }
                }

                if (attempts < MAX_ATTEMPTS) {
                    log.info("Khởi tạo lại page...");
                    if (shouldCloseBrowser) {
                        browser = await launchBrowser();
                        if (browserRef) browserRef.browser = browser;
                    }
                    page = await createPage(browser);
                    setupDialogHandler(page);
                    await navigateTo(page, URL_711, 2000);
                }
            }
        }

        log.error("Hết lượt thử");
        await closePage(page);
        if (shouldCloseBrowser) await closeBrowser(browser);
        return null;

    } catch (error) {
        log.error("Lỗi:", error.message);
        await closePage(page);
        if (shouldCloseBrowser) await closeBrowser(browser);
        return null;
    }
}

// ====== CHẾ ĐỘ STANDALONE ======
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
    const trackingNumber = process.argv[2];
    if (!trackingNumber) {
        console.log("❌ Thiếu mã vận đơn!");
        console.log("Cách dùng: node tracking_711.js <mã vận đơn>");
        process.exit(1);
    }

    track(trackingNumber)
        .then(result => {
            if (result) {
                fs.writeFileSync("output.txt", result, "utf8");
                log.success("HOÀN THÀNH!");
            } else {
                log.error("THẤT BẠI");
            }
            process.exit(result ? 0 : 1);
        })
        .catch(() => process.exit(1));
}
