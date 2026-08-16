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
    btnReload: "#btnReload",
    btnSubmit: "#aInquiry",
};

/**
 * Tìm và chụp captcha (nằm gần nút reload)
 */
async function findAndCaptureCaptcha(frame) {
    try {
        const captchaHandle = await frame.evaluateHandle((btnSelector) => {
            const btn = document.querySelector(btnSelector);
            if (!btn) return null;
            const btnRect = btn.getBoundingClientRect();
            const btnY = btnRect.top + (btnRect.height / 2);

            const allImages = document.querySelectorAll("img");
            let bestImg = null;
            let minDistance = 9999;

            for (const img of allImages) {
                const imgRect = img.getBoundingClientRect();
                const imgY = imgRect.top + (imgRect.height / 2);

                if (Math.abs(imgY - btnY) < 30 &&
                    imgRect.right <= btnRect.left + 50 &&
                    imgRect.width > 50 && imgRect.height > 20) {
                    const distance = btnRect.left - imgRect.right;
                    if (distance < minDistance) {
                        minDistance = distance;
                        bestImg = img;
                    }
                }
            }
            return bestImg;
        }, SELECTORS.btnReload);

        if (!captchaHandle.asElement()) return null;
        await delay(500);

        // Thử lấy qua canvas (cross-origin safe)
        const base64Data = await frame.evaluate((img) => {
            try {
                if (!img.complete || img.naturalWidth === 0) return null;
                const canvas = document.createElement("canvas");
                canvas.width = img.naturalWidth || img.width;
                canvas.height = img.naturalHeight || img.height;
                if (canvas.width === 0 || canvas.height === 0) return null;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0);
                return canvas.toDataURL("image/png");
            } catch (err) {
                return null;
            }
        }, captchaHandle);

        if (base64Data && base64Data.length > 100) {
            const imageBuffer = Buffer.from(base64Data.replace(/^data:image\/\w+;base64,/, ""), "base64");
            return await recognizeCaptcha(imageBuffer, CAPTCHA_LENGTH, { verbose: true });
        }

        // Fallback: screenshot
        const screenshot = await captchaHandle.screenshot();
        return await recognizeCaptcha(screenshot, CAPTCHA_LENGTH, { verbose: true });

    } catch (e) {
        log.error("Lỗi đọc captcha:", e.message);
        return null;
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

            // 1. Thu thập toàn bộ lịch sử trạng thái
            const historyEntries = [];
            let latestStatus = "";
            let latestTime = "";

            // Bỏ qua các dòng header/label, chỉ lấy trạng thái thật
            const skipPatterns = [
                "物流追蹤", "貨件明細", "訂單編號", "取貨截止",
                "取件店舖", "退貨店舖", "地址", "電話",
                "關閉", "查看", "全家", "more",
            ];

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                // Tìm các dòng trạng thái (chữ Trung Quốc, không phải ngày giờ)
                const isStatusLine = /[\u4e00-\u9fff]/.test(line) && !/^\d{4}\/\d{2}\/\d{2}/.test(line);
                if (isStatusLine) {
                    // Bỏ qua header/label
                    if (skipPatterns.some(p => line.includes(p))) continue;
                    // Bỏ qua dòng dài (địa chỉ, mô tả)
                    if (line.length > 20) continue;
                    // Tìm thời gian đi kèm (dòng ngay sau)
                    let time = "";
                    for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
                        if (lines[j].match(/\d{4}\/\d{2}\/\d{2}/)) {
                            time = lines[j];
                            break;
                        }
                    }
                    if (time) {
                        historyEntries.push({ status: line, time });
                        // Dòng đầu tiên tìm thấy = trạng thái mới nhất
                        if (!latestStatus) {
                            latestStatus = line;
                            latestTime = time;
                        }
                    }
                }
            }

            // 2. Kiểm tra "退回" (Hoàn/Trả về) trong toàn bộ lịch sử
            const hasReturn = historyEntries.some(entry =>
                entry.status.includes("退回")
            );

            // Fallback nếu không tìm thấy entry nào
            if (!latestStatus || !latestTime) {
                const match = allText.match(/(已完成取件|完成取件|貨件配達取件店舖|貨件跨倉轉運中|未取退回物流中心|貨件已退回物流中心|即將退回寄件店|退回)[^\n]*\n\s*(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2})/);
                if (match) {
                    latestStatus = match[1];
                    latestTime = match[2];
                }
                // Fallback check cho hasReturn
                if (!hasReturn && allText.includes("退回")) {
                    return {
                        status: latestStatus,
                        time: latestTime,
                        hasReturn: true,
                        found: !!(latestStatus && latestTime),
                    };
                }
            }

            return {
                status: latestStatus,
                time: latestTime,
                hasReturn,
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
 * Xử lý kết quả từ popup: nếu lịch sử có "退回" → ép "Hoàn"
 */
function resolveStatus(info) {
    if (info.hasReturn) {
        log.warn("Phát hiện trạng thái Hoàn ('退回') trong lịch sử → ép trạng thái Hoàn");
        return `未取退回物流中心 | ${info.time}`;
    }
    return `${info.status} | ${info.time}`;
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
                        await frame.click(SELECTORS.btnReload);
                        await delay(1500);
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

                const frameContent = await frame.content().catch(() => "");
                const pageContent = await page.content().catch(() => "");
                const allContent = frameContent + pageContent;

                if (allContent.includes("數字驗證失敗") || allContent.includes("驗證碼錯誤")) {
                    log.warn("Sai captcha, reload trang...");
                    await closeErrorPopup(frame);
                    await page.reload({ waitUntil: "networkidle2" });
                    await delay(3000);
                    continue;
                }

                let found = allContent.includes("查看貨件明細") || allContent.includes("已完成取件");
                if (!found) {
                    for (let wait = 0; wait < 4; wait++) {
                        await delay(2000);
                        const fc = await frame.content().catch(() => "");
                        const pc = await page.content().catch(() => "");
                        if (fc.includes("查看貨件明細") || fc.includes("已完成取件") ||
                            pc.includes("查看貨件明細") || pc.includes("已完成取件")) {
                            found = true;
                            break;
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
