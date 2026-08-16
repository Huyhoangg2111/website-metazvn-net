/**
 * ============================================================
 * TRACKING_HTC.JS - Tra cứu HCT (Hsinchu Transport) — PRODUCTION
 * ============================================================
 * Luồng chuẩn:
 *   1. Form + captcha (Default_en.aspx)
 *   2. Trang summary (list có link mã)
 *   3. Click mã → SearchGoods.aspx (full timeline)
 *   4. Trả về trạng thái MỚI NHẤT: "狀態中文 | YYYY/MM/DD HH:mm"
 *
 * Dùng bởi: server/trackingbot/main.js → runTrackingModule("HCT")
 * Helper:   ./hct_detail.js
 * ============================================================
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from './config.js';
import { solveHctCaptcha, reloadCaptchaImage } from './captcha_solver.js';
import {
    launchBrowser,
    createPage,
    navigateTo,
    clearAndType,
    ensureInputValue,
    clearInput,
    delay,
    closeBrowser,
    closePage,
} from './browser_utils.js';
import { createLogger } from './logger.js';
import {
    hasHctCodeLink,
    resolveHctFromSummaryPage,
    dismissHctPopup,
    ensureHctFormReady,
} from './hct_detail.js';

const log = createLogger("HCT");

const URL_HCT = config.urls["HCT"];
const CAPTCHA_LENGTH = config.captcha.lengths["HCT"];
const MAX_ATTEMPTS = config.retry.maxAttemptsHTC;

/**
 * Summary → click chi tiết SearchGoods → lấy latest từ full timeline.
 * @returns {Promise<string|null>} "狀態 | time" (format main.js / Sheets)
 */
async function extractResultFromDetail(page, code, browser) {
    try {
        await delay(800);
        const resolved = await resolveHctFromSummaryPage(page, code, browser);

        // Đóng tab detail nếu site mở tab mới (giữ browser sạch)
        if (resolved.openedNewTab && resolved.detailPage) {
            try {
                if (resolved.detailPage !== page && !resolved.detailPage.isClosed()) {
                    await resolved.detailPage.close();
                }
            } catch {
                /* ignore */
            }
        }

        if (!resolved.ok || !resolved.display) {
            log.warn(`Detail fail: ${resolved.message}`);
            return null;
        }

        const n = resolved.events?.length || 0;
        const via = resolved.method || "?";
        if (n >= 2 && !String(resolved.message || "").includes("summary")) {
            log.success(`Full timeline ${n} mốc via ${via} → ${resolved.display}`);
            log.debug(
                "Timeline:",
                resolved.events.map((e) => `${e.time} ${e.status}`).join(" | ")
            );
        } else {
            // Vẫn trả summary nếu không vào được SearchGoods (fallback)
            log.warn(
                `Chỉ lấy được summary/1 mốc (chưa full detail). method=${via} msg=${resolved.message} → ${resolved.display}`
            );
        }

        return resolved.display;
    } catch (e) {
        log.error("Lỗi extract detail:", e.message);
        return null;
    }
}

/** Đóng popup 跨境電商 đè form (shared hct_detail) */
async function dismissPopup(page) {
    const r = await dismissHctPopup(page);
    if (!r.ok) log.warn(`Popup HCT có thể còn: ${JSON.stringify(r.detail)}`);
    return r;
}

/**
 * Tra cứu trạng thái HCT (API production).
 * @param {string} code - Mã vận đơn (10 chữ số)
 * @param {{browser?: import('puppeteer').Browser}|null} browserRef
 * @param {import('puppeteer').Browser|null} providedBrowser
 * @returns {Promise<string|null>} "狀態 | time" hoặc null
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

    await page.evaluateOnNewDocument(() => {
        window.__lastAlert = null;
        window.alert = (msg) => {
            window.__lastAlert = msg;
        };
        window.confirm = (msg) => {
            window.__lastAlert = msg;
            return true;
        };
        window.prompt = (msg) => {
            window.__lastAlert = msg;
            return "";
        };
    });

    try {
        await navigateTo(page, URL_HCT, 3000);
        log.info(`Tra cứu: ${code}`);
        // Đóng popup 跨境電商 + đảm bảo form #txtpKey bấm được
        await ensureHctFormReady(page);

        let attempts = 0;
        let lastCaptchaText = null;

        while (attempts < MAX_ATTEMPTS) {
            attempts++;
            log.info(`Lần ${attempts}/${MAX_ATTEMPTS}`);

            await page.evaluate(() => {
                window.__lastAlert = null;
            });

            // Mỗi vòng: chắc popup không đè captcha
            await dismissPopup(page);

            const inputTrack = await page.$("#txtpKey");
            const inputTrack2 = await page.$("#txtpKey2");
            const inputCaptcha = await page.$("#txtCode1");
            const captchaImg = await page.$('img[name="imgCode1"]');
            const btnTrack = await page.$("#Button1");

            if (!inputTrack || !inputCaptcha || !captchaImg || !btnTrack) {
                log.warn("Không tìm thấy form, reload...");
                await page.reload({ waitUntil: "networkidle2" });
                await delay(1000);
                await ensureHctFormReady(page);
                lastCaptchaText = null;
                continue;
            }

            // Retry captcha: không gõ lại mã nếu đã đúng (tránh dính đôi)
            await ensureInputValue(inputTrack, code);
            if (inputTrack2) await ensureInputValue(inputTrack2, code);
            await clearInput(inputCaptcha);

            // Lần 2+: bắt buộc đổi ảnh captcha trước khi OCR (tránh lặp [4175]x5)
            let captchaText = null;
            try {
                const solved = await solveHctCaptcha(
                    page,
                    'img[name="imgCode1"]',
                    CAPTCHA_LENGTH,
                    {
                        forceReload: attempts > 1,
                        previousText: lastCaptchaText,
                    }
                );
                if (solved.needPageReload) {
                    log.warn("Captcha không đổi → reload trang form");
                    await navigateTo(page, URL_HCT, 2000);
                    await ensureHctFormReady(page);
                    lastCaptchaText = null;
                    await delay(config.retry.delayBetweenAttempts);
                    continue;
                }
                captchaText = solved.text;
                log.info(
                    `OCR: [${captchaText || "___"}] via ${solved.method}`
                );
            } catch (e) {
                log.warn(`Capture/OCR captcha fail: ${e.message}`);
            }

            if (!captchaText || captchaText.length !== CAPTCHA_LENGTH) {
                const rel = await reloadCaptchaImage(page, 'img[name="imgCode1"]');
                if (!rel.changed) {
                    await navigateTo(page, URL_HCT, 2000);
                    await ensureHctFormReady(page);
                    lastCaptchaText = null;
                }
                await clearInput(await page.$("#txtCode1"));
                await delay(config.retry.delayBetweenAttempts);
                continue;
            }

            lastCaptchaText = captchaText;
            await clearAndType(inputCaptcha, captchaText);

            try {
                await Promise.all([
                    page
                        .waitForNavigation({ waitUntil: "networkidle2", timeout: 15000 })
                        .catch(() => {}),
                    btnTrack.click(),
                ]);
            } catch (e) {
                log.debug("Navigation error:", e.message);
            }
            await delay(1500);

            const alertMsg = await page.evaluate(() => window.__lastAlert);
            if (alertMsg) {
                log.warn(`Sai captcha (${alertMsg}) — reload ảnh mới`);
                await dismissPopup(page);
                const rel = await reloadCaptchaImage(page, 'img[name="imgCode1"]');
                if (!rel.changed) {
                    await navigateTo(page, URL_HCT, 2000);
                    await ensureHctFormReady(page);
                    lastCaptchaText = null;
                }
                await clearInput(await page.$("#txtCode1"));
                await delay(config.retry.delayBetweenAttempts);
                continue;
            }

            // Có link mã trên summary → vào SearchGoods lấy full timeline
            if (await hasHctCodeLink(page, code)) {
                const result = await extractResultFromDetail(page, code, browser);
                if (result) {
                    log.success(`KẾT QUẢ: ${result}`);
                    await closePage(page);
                    if (shouldCloseBrowser) await closeBrowser(browser);
                    return result;
                }
                log.warn("Có summary nhưng không extract được detail/latest");
            } else {
                log.warn("Không thấy link mã trên trang summary");
            }

            // Thử lại captcha / form
            try {
                // Có thể đã rời form (sang summary) — reload form gốc
                const stillForm = await page.$("#txtpKey");
                if (!stillForm) {
                    await navigateTo(page, URL_HCT, 2000);
                    await ensureHctFormReady(page);
                } else {
                    const img = await page.$('img[name="imgCode1"]');
                    if (img) await img.click();
                    await clearInput(await page.$("#txtCode1"));
                }
                await delay(config.retry.delayBetweenAttempts);
            } catch {
                await navigateTo(page, URL_HCT, 2000);
                await ensureHctFormReady(page);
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

// ====== CHẾ ĐỘ STANDALONE (production CLI) ======
const isMain =
    process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
    const trackingNumber = process.argv[2];
    if (!trackingNumber) {
        console.log("Cách dùng: node tracking_htc.js <mã vận đơn 10 số>");
        process.exit(1);
    }

    track(trackingNumber)
        .then((result) => {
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
