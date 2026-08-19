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
import { resolveFamilyLatestWithHistory } from './tracking_family_logic.js';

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

async function findAndCaptureCaptcha(frame) {
    try {
        await frame.waitForSelector(SELECTORS.captchaImage, {
            visible: true,
            timeout: 10000,
        });

        await frame.waitForFunction((selector) => {
            const img = document.querySelector(selector);
            return img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
        }, { timeout: 10000 }, SELECTORS.captchaImage);

        const base64Data = await frame.$eval(SELECTORS.captchaImage, (img) => {
            try {
                const canvas = document.createElement("canvas");
                canvas.width = img.naturalWidth;
                canvas.height = img.naturalHeight;
                const context = canvas.getContext("2d");
                context.drawImage(img, 0, 0);
                return canvas.toDataURL("image/png");
            } catch (_) {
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
    } catch (_) {
        log.warn("Captcha chưa xác nhận đổi src, tiếp tục với ảnh hiện tại");
        await delay(1000);
    }
}

async function closeErrorPopup(frame) {
    try {
        await delay(600);
        const selectors = [".swal2-confirm", ".swal2-close", "button.confirm"];
        for (const sel of selectors) {
            const btn = await frame.$(sel);
            if (!btn) continue;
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
    } catch (_) { /* popup không tồn tại */ }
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
 * Lấy toàn bộ timeline từ popup chi tiết, sort theo timestamp và suy luận
 * business outcome từ lịch sử. Không phụ thuộc thứ tự DOM của popup.
 */
async function getStatusFromPopup(page) {
    try {
        const pageHTML = await page.content();
        const hasDialog = pageHTML.includes("貨件明細") || pageHTML.includes("已完成取件");

        if (!hasDialog) {
            log.debug("Popup chưa load, đợi thêm...");
            await delay(2000);
        }

        const entries = await page.evaluate(() => {
            const allText = document.body?.innerText || "";
            const lines = allText.split("\n").map((line) => line.trim()).filter(Boolean);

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

            const timeRegex = /^\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}$/;
            const results = [];
            const seen = new Set();

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const status = knownStatuses.find((candidate) => line.includes(candidate));
                if (!status) continue;

                let time = "";
                for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
                    if (timeRegex.test(lines[j])) {
                        time = lines[j];
                        break;
                    }
                }
                if (!time) continue;

                const key = `${status}|${time}`;
                if (seen.has(key)) continue;
                seen.add(key);
                results.push({ status, time });
            }

            return results;
        });

        const resolved = resolveFamilyLatestWithHistory(entries);
        if (!resolved?.status || !resolved?.time) return null;

        if (resolved.inferredFromHistory) {
            log.info(
                `Family return-flow detected from history: final pickup is treated as Hoàn (${resolved.time})`
            );
        }

        log.debug(
            `Latest FAMILY resolved: "${resolved.status}" | ${resolved.time} (${entries.length || 1} event)`
        );

        return {
            status: resolved.status,
            time: resolved.time,
            found: true,
            eventCount: entries.length,
        };
    } catch (e) {
        log.error("Lỗi đọc popup:", e.message);
        return null;
    }
}

function resolveStatus(info) {
    const time = (info.time || "").trim();
    const status = (info.status || "").trim();
    return time ? `${status} | ${time}` : status;
}

async function clickDetailAndExtract(page) {
    await delay(1000);
    log.info("Tìm nút '查看貨件明細'...");

    const extractAfterClick = async () => {
        await delay(3000);
        const info = await getStatusFromPopup(page);
        if (info && info.status) return resolveStatus(info);
        await delay(2000);
        const info2 = await getStatusFromPopup(page);
        if (info2 && info2.status) return resolveStatus(info2);
        return null;
    };

    for (const f of page.frames()) {
        try {
            const buttons = await f.$$('button, a, [role="button"], .btn');
            for (const btn of buttons) {
                const text = await f.evaluate(el => el.textContent?.trim() || "", btn).catch(() => "");
                if (text.includes("查看貨件明細") || text.includes("查看明細")) {
                    log.debug(`Tìm thấy nút: "${text}"`);
                    try {
                        await btn.click();
                    } catch (_) {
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
            } catch (_) {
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

export async function track(code, browserRef, providedBrowser = null) {
    let shouldCloseBrowser = false;
    let browser = providedBrowser;
    if (!browser) {
        browser = await launchBrowser();
        shouldCloseBrowser = true;
    }
    if (browserRef) browserRef.browser = browser;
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
                } catch (_) {
                    log.warn("Không điền được mã");
                    continue;
                }

                const captcha = await findAndCaptureCaptcha(frame);
                if (!captcha || captcha.length !== CAPTCHA_LENGTH) {
                    log.warn("Captcha không hợp lệ");
                    try { await reloadCaptcha(frame); } catch (_) { /* ignore */ }
                    continue;
                }

                log.info(`Nhập captcha: ${captcha}`);
                try {
                    const inputCaptcha = await frame.$(SELECTORS.inputCaptcha);
                    await clearAndType(inputCaptcha, captcha);
                } catch (_) {
                    continue;
                }

                await closeErrorPopup(frame);
                log.info("Submit...");

                try {
                    const btn = await frame.$(SELECTORS.btnSubmit);
                    await btn.click();
                    await delay(3000);
                } catch (_) {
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
