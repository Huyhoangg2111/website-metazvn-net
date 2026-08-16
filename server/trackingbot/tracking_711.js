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
 * Một số trạng thái 7-Eleven mô tả kiện hàng đang/đã đi về cửa hàng hoàn.
 * main.js hiện có rule cũ map các cụm "退貨門市" thành "tồn", vì vậy chuẩn hóa
 * chúng về trạng thái canonical "包裹退往物流中心" để được map thành "Hoàn".
 *
 * Không chuẩn hóa "23:59 後將退回物流中心" vì đó là trạng thái cảnh báo
 * "Hoàn sau 23:59", chưa phải kiện hàng đã bước vào luồng hoàn.
 */
function normalizeReturnStatus(status) {
    const value = String(status || "").trim();
    const returnShopKeywords = [
        "即將前往退貨門市",
        "將配至指定退貨門市",
        "配達指定退貨門市",
        "前往指定退貨門市",
        "指定退貨門市",
        "退貨門市",
    ];

    if (returnShopKeywords.some((kw) => value.includes(kw))) {
        return "包裹退往物流中心";
    }

    return value;
}

/**
 * Trích xuất trạng thái + thời gian từ trang kết quả.
 * Thu thập tất cả event có timestamp, loại trùng và sort timestamp giảm dần
 * thay vì giả định phần tử đầu tiên trong DOM là trạng thái mới nhất.
 */
async function extractData(page) {
    try {
        await delay(2000);

        const result = await page.evaluate(() => {
            const dateRegex = /(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2})/;
            const elements = Array.from(
                document.querySelectorAll("div, li, td, p, span")
            );

            const entries = [];
            const seen = new Set();

            for (const el of elements) {
                if (el.children.length > 2) continue;

                const text = (el.innerText || "").trim();
                if (!text) continue;

                const match = text.match(dateRegex);
                if (!match) continue;

                const time = match[0];
                const lines = text
                    .split("\n")
                    .map((l) => l.trim())
                    .filter((l) => l);

                const dateIndex = lines.findIndex((l) => l.includes(time));
                let status = "";

                if (dateIndex > 0) {
                    status = lines[dateIndex - 1];
                } else if (dateIndex === 0 && lines.length > 1) {
                    status = lines[1];
                }

                if (!status || status === time || status.includes(time)) continue;

                const key = `${status}|${time}`;
                if (seen.has(key)) continue;
                seen.add(key);
                entries.push({ status, time });
            }

            if (!entries.length) return null;

            // YYYY/MM/DD HH:mm sort từ điển được vì luôn zero-padded.
            entries.sort((a, b) => b.time.localeCompare(a.time));

            return {
                status: entries[0].status,
                time: entries[0].time,
                eventCount: entries.length,
            };
        });

        if (result && result.status && result.time) {
            const normalizedStatus = normalizeReturnStatus(result.status);

            if (normalizedStatus !== result.status) {
                log.warn(
                    `Chuẩn hóa trạng thái hoàn: "${result.status}" -> "${normalizedStatus}"`
                );
            }

            log.debug(
                `Latest 7-11: "${result.status}" | ${result.time} (${result.eventCount || 1} event)`
            );
            return `${normalizedStatus} | ${result.time}`;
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
