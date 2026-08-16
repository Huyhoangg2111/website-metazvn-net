/**
 * ============================================================
 * TRACKING_FAMILY.JS - Tra cứu FamilyMart Logistics
 * Phức tạp nhất: captcha 6 số, iframe, popup chi tiết
 * ============================================================
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from './config.js';
import { recognizeCaptcha } from './captcha_solver.js';
import { launchBrowser, createPage, navigateTo, clearAndType, delay, closeBrowser, closePage } from './browser_utils.js';
import { createLogger } from './logger.js';

const log = createLogger("FAMILY");

const URL_FAMILY = config.urls["FAMILY"];
const CAPTCHA_LENGTH = config.captcha.lengths["FAMILY"];
const MAX_ATTEMPTS = config.retry.maxAttemptsFamily;

const SELECTORS = {
    inputCode: "#order_no_1",
    inputCaptcha: "#txtCODE",
    captchaImage: "#imgCode",
    btnReload: "#btnReload",
    btnSubmit: "#aInquiry",
};

/**
 * Chụp captcha qua selector cố định của FamilyMart.
 */
async function findAndCaptureCaptcha(frame) {
    try {
        await frame.waitForSelector(SELECTORS.captchaImage, {
            visible: true,
            timeout: 10000,
        });

        await frame.waitForFunction((selector) => {
            const img = document.querySelector(selector);
            return img &&
                img.complete &&
                img.naturalWidth > 0 &&
                img.naturalHeight > 0;
        }, { timeout: 10000 }, SELECTORS.captchaImage);

        const base64Data = await frame.$eval(SELECTORS.captchaImage, (img) => {
            try {
                const canvas = document.createElement("canvas");
                canvas.width = img.naturalWidth;
                canvas.height = img.naturalHeight;
                const context = canvas.getContext("2d");
                context.drawImage(img, 0, 0);
                return canvas.toDataURL("image/png");
            } catch (error) {
                return null;
            }
        });

        if (!base64Data || base64Data.length <= 100) return null;

        const imageBuffer = Buffer.from(
            base64Data.replace(/^data:image\/\w+;base64,/, ""),
            "base64"
        );
        return await recognizeCaptcha(imageBuffer, CAPTCHA_LENGTH, { verbose: true });

    } catch (e) {
        log.error("Lỗi đọc captcha:", e.message);
        return null;
    }
}

/**
 * Yêu cầu FamilyMart tạo captcha mới và chờ ảnh mới tải xong.
 * So sánh src để tránh OCR lại ảnh cũ sau khi click reload.
 */
async function reloadCaptcha(frame) {
    const oldSrc = await frame
        .$eval(SELECTORS.captchaImage, img => img.src)
        .catch(() => "");

    await frame.click(SELECTORS.btnReload);

    try {
        await frame.waitForFunction((selector, previousSrc) => {
            const img = document.querySelector(selector);
            return img &&
                img.src &&
                img.src !== previousSrc &&
                img.complete &&
                img.naturalWidth > 0 &&
                img.naturalHeight > 0;
        }, { timeout: 10000 }, SELECTORS.captchaImage, oldSrc);
    } catch (e) {
        log.warn("Captcha chưa xác nhận đổi src, tiếp tục với ảnh hiện tại");
        await delay(1000);
    }
}

/**
 * Đóng popup lỗi (SweetAlert2)
 */
async function closeErrorPopup(frame) {
    try {
        await delay(600);
        const selectors = [".swal2-confirm", ".swal2-close", "button.confirm"];
        for (const sel of selectors) {
            const btn = await frame.$(sel);
            if (btn) {
                const visible = await btn.evaluate(el => {
                    const style = window.getComputedStyle(el);
                    return style.display !== "none";
                });
                if (visible) {
                    await btn.click();
                    await delay(300);
                    return;
                }
            }
        }
    } catch (e) { /* popup không tồn tại */ }
}

const FAMILY_RESULT_MARKERS = [
    "查看貨件明細",
    "貨件配達取件店舖",
    "貨件配送取件店舖",
    "未取退回物流中心",
    "貨件已退回物流中心",
    "即將退回寄件店",
    "已完成取件",
    "已完成寄件",
    "貨件等待配送中",
    "貨件進行配送中",
    "貨件前往物流中心",
    "貨件抵達物流中心",
    "物流中心理貨中",
    "貨件已完成理貨",
    "貨件跨區轉運中",
    "訂單成立未寄件",
];

function hasFamilyResultText(text) {
    return FAMILY_RESULT_MARKERS.some((s) => String(text || "").includes(s));
}

function hasFamilyNoDataText(text) {
    const t = String(text || "");
    return t.includes("查無訂單資料") || t.includes("查無訂單") || t.includes("查無資料");
}

async function getCombinedVisibleText(page, frame) {
    const frameText = await frame
        .evaluate(() => document.body?.innerText || "")
        .catch(() => "");
    const pageText = await page
        .evaluate(() => document.body?.innerText || "")
        .catch(() => "");
    return `${frameText}\n${pageText}`;
}

/**
 * Lấy trạng thái từ popup chi tiết
 */
async function getStatusFromPopup(page) {
    try {
        const pageHTML = await page.content();
        const hasDialog = pageHTML.includes("貨件明細") || pageHTML.includes("已完成取件");

        if (!hasDialog) {
            log.debug("Popup chưa load, đợi thêm...");
            await delay(2000);
        }

        const result = await page.evaluate(() => {
            const document = window.document;
            const allText = document.body.innerText;
            const lines = allText.split("\n").map(l => l.trim()).filter(l => l);

            // Chỉ lấy mốc MỚI NHẤT (không ép hoàn theo lịch sử)
            let latestStatus = "";
            let latestTime = "";

            const skipPatterns = [
                "物流追蹤", "貨件明細", "訂單編號", "取貨截止",
                "取件店舖", "退貨店舖", "地址", "電話",
                "關閉", "查看", "全家", "more",
            ];

            // Mốc chuẩn Family (bảng map sheet)
            const knownStatuses = [
                "貨件配達取件店舖",
                "貨件配送取件店舖",
                "未取退回物流中心",
                "貨件已退回物流中心",
                "即將退回寄件店",
                "已完成取件",
                "已完成寄件",
                "貨件等待配送中",
                "貨件進行配送中",
                "貨件前往物流中心",
                "貨件抵達物流中心",
                "物流中心理貨中",
                "貨件已完成理貨",
                "貨件跨區轉運中",
                "訂單成立未寄件",
            ];

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const isStatusLine =
                    /[\u4e00-\u9fff]/.test(line) && !/^\d{4}\/\d{2}\/\d{2}/.test(line);
                if (!isStatusLine) continue;
                const isKnownStatus = knownStatuses.some((s) => line.includes(s));
                if (!isKnownStatus && skipPatterns.some((p) => line.includes(p))) continue;
                if (!isKnownStatus && line.length > 24) continue;

                let time = "";
                for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
                    if (lines[j].match(/\d{4}\/\d{2}\/\d{2}/)) {
                        time = lines[j];
                        break;
                    }
                }
                if (!time) continue;

                // Ưu tiên dòng khớp mốc known; không thì lấy dòng status đầu
                if (!latestStatus) {
                    latestStatus = line;
                    latestTime = time;
                }
            }

            // Fallback regex nếu parse line-by-line fail
            if (!latestStatus || !latestTime) {
                const match = allText.match(
                    /(貨件配達取件店舖|貨件配送取件店舖|未取退回物流中心|貨件已退回物流中心|即將退回寄件店|已完成取件|已完成寄件|貨件等待配送中|貨件進行配送中|貨件前往物流中心|貨件抵達物流中心|物流中心理貨中|貨件已完成理貨|貨件跨區轉運中|訂單成立未寄件)[^\n]*\n\s*(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2})/
                );
                if (match) {
                    latestStatus = match[1];
                    latestTime = match[2];
                }
            } else {
                // Chuẩn hóa latest về known phrase nếu chứa trong text
                for (const k of knownStatuses) {
                    if (latestStatus.includes(k)) {
                        latestStatus = k;
                        break;
                    }
                }
            }

            return {
                status: latestStatus,
                time: latestTime,
                found: !!(latestStatus && latestTime),
            };
        });

        return result.found ? result : null;

    } catch (e) {
        log.error("Lỗi đọc popup:", e.message);
        return null;
    }
}

/**
 * Raw Family: "狀態中文 | time" — map VN ở main.js (không ép hoàn).
 */
function resolveStatus(info) {
    const time = (info.time || "").trim();
    const status = (info.status || "").trim();
    return time ? `${status} | ${time}` : status;
}

async function clickDetailAndExtract(page) {
    await delay(1000);
    log.info("Tìm nút '查看貨件明細'...");

    // Helper: sau khi click, đọc popup
    const extractAfterClick = async () => {
        await delay(3000);
        const info = await getStatusFromPopup(page);
        if (info && info.status) return resolveStatus(info);
        // Thử lần 2 nếu popup chậm
        await delay(2000);
        const info2 = await getStatusFromPopup(page);
        if (info2 && info2.status) return resolveStatus(info2);
        return null;
    };

    // Cách 1: Tìm trong tất cả frames theo text
    for (const f of page.frames()) {
        try {
            const buttons = await f.$$('button, a, [role="button"], .btn');
            for (const btn of buttons) {
                const text = await f.evaluate(el => el.textContent?.trim() || "", btn).catch(() => "");
                if (text.includes("查看貨件明細") || text.includes("查看明細")) {
                    log.debug(`Tìm thấy nút: "${text}"`);
                    try {
                        await btn.click();
                    } catch (clickErr) {
                        log.debug("Click gây context change, tiếp tục...");
                    }
                    return await extractAfterClick();
                }
            }
        } catch (e) {
            if (e.message && e.message.includes("Execution context")) {
                log.debug("Frame context destroyed, thử đọc popup...");
                return await extractAfterClick();
            }
        }
    }

    // Cách 2: Evaluate trực tiếp trên page
    try {
        const buttonInfo = await page.evaluate(() => {
            const elements = document.querySelectorAll('button, a, [role="button"]');
            for (let i = 0; i < elements.length; i++) {
                const el = elements[i];
                const text = el.textContent?.trim() || "";
                if (text.includes("查看貨件明細") || text.includes("查看明細")) {
                    return { found: true, index: i, text, tagName: el.tagName };
                }
            }
            return { found: false };
        });

        if (buttonInfo.found) {
            log.debug(`Tìm thấy ${buttonInfo.tagName}: "${buttonInfo.text}"`);
            try {
                await page.evaluate((index) => {
                    const elements = document.querySelectorAll('button, a, [role="button"]');
                    elements[index]?.click();
                }, buttonInfo.index);
            } catch (clickErr) {
                log.debug("Click gây context change, tiếp tục...");
            }
            return await extractAfterClick();
        }
    } catch (e) {
        if (e.message && e.message.includes("Execution context")) {
            log.debug("Page context thay đổi, thử đọc popup...");
            return await extractAfterClick();
        }
    }

    log.warn("Không tìm thấy nút chi tiết");
    return null;
}

/**
 * Tra cứu trạng thái FamilyMart
 * @param {string} code - Mã vận đơn (11 chữ số)
 * @returns {Promise<string|null>}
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
        await navigateTo(page, URL_FAMILY, 3000);
        log.info(`Tra cứu: ${code}`);

        let attempts = 0;

        const findFrame = async () => {
            for (const frame of page.frames()) {
                if (await frame.$(SELECTORS.btnReload)) return frame;
            }
            return null;
        };

        while (attempts < MAX_ATTEMPTS) {
            attempts++;
            log.divider();
            log.info(`Lần ${attempts}/${MAX_ATTEMPTS}`);

            try {
                const frame = await findFrame();
                if (!frame) {
                    log.warn("Không tìm thấy frame, reload...");
                    await page.reload({ waitUntil: "networkidle2" });
                    await delay(3000);
                    continue;
                }

                try {
                    const input = await frame.$(SELECTORS.inputCode);
                    await clearAndType(input, code);
                } catch (e) {
                    log.warn("Không điền được mã");
                    continue;
                }

                const captcha = await findAndCaptureCaptcha(frame);
                if (!captcha || captcha.length !== CAPTCHA_LENGTH) {
                    log.warn("Captcha không hợp lệ");
                    try {
                        await reloadCaptcha(frame);
                    } catch (e) { /* ignore */ }
                    continue;
                }

                log.info(`Nhập captcha: ${captcha}`);
                try {
                    const inputCaptcha = await frame.$(SELECTORS.inputCaptcha);
                    await clearAndType(inputCaptcha, captcha);
                } catch (e) {
                    continue;
                }

                await closeErrorPopup(frame);

                log.info("Submit...");
                try {
                    const btn = await frame.$(SELECTORS.btnSubmit);
                    await btn.click();
                    await delay(3000);
                } catch (e) {
                    continue;
                }

                let allContent = await getCombinedVisibleText(page, frame);

                if (allContent.includes("數字驗證失敗") || allContent.includes("驗證碼錯誤")) {
                    log.warn("Sai captcha, reload trang...");
                    await closeErrorPopup(frame);
                    await page.reload({ waitUntil: "networkidle2" });
                    await delay(3000);
                    continue;
                }

                let found = hasFamilyResultText(allContent);
                if (!found && hasFamilyNoDataText(allContent)) {
                    log.success("Website báo 查無訂單資料 → tồn");
                    await closePage(page);
                    if (shouldCloseBrowser) await closeBrowser(browser);
                    // Format "狀態 | time" để main.js translateStatus map → tồn
                    return "查無訂單資料 |";
                }

                if (!found) {
                    for (let wait = 0; wait < 4; wait++) {
                        await delay(2000);
                        allContent = await getCombinedVisibleText(page, frame);
                        found = hasFamilyResultText(allContent);
                        if (found) break;
                        if (hasFamilyNoDataText(allContent)) {
                            log.success("Website báo 查無訂單資料 → tồn");
                            await closePage(page);
                            if (shouldCloseBrowser) await closeBrowser(browser);
                            return "查無訂單資料 |";
                        }
                    }
                }

                if (found) {
                    log.success("Tra cứu thành công!");

                    const result = await clickDetailAndExtract(page);
                    if (result) {
                        log.success(`KẾT QUẢ: ${result}`);
                        await closePage(page);
                        if (shouldCloseBrowser) await closeBrowser(browser);
                        return result;
                    }

                    log.warn("Không đọc được chi tiết, thử lại...");
                    await delay(2000);
                    const retry = await clickDetailAndExtract(page);
                    if (retry) {
                        log.success(`KẾT QUẢ: ${retry}`);
                        await closePage(page);
                        if (shouldCloseBrowser) await closeBrowser(browser);
                        return retry;
                    }
                    break;
                }

                log.warn("Không tìm thấy kết quả, reload trang...");
                await page.reload({ waitUntil: "networkidle2" });
                await delay(3000);

            } catch (loopErr) {
                if (loopErr.message && loopErr.message.includes("Execution context")) {
                    log.warn("Frame bị mất, reload trang...");
                    try { await page.reload({ waitUntil: "networkidle2" }); } catch (_) { }
                    await delay(3000);
                    continue;
                }
                log.warn("Lỗi tạm:", loopErr.message);
                try { await page.reload({ waitUntil: "networkidle2" }); } catch (_) { }
                await delay(3000);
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
        console.log("Cách dùng: node tracking_family.js <mã vận đơn>");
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
