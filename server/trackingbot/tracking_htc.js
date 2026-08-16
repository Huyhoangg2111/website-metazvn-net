/**
 * ============================================================
 * TRACKING_HTC.JS - Tra cứu HCT (Hsinchu Transport) — PRODUCTION
 * ============================================================
 * Luồng SearchGoods_n (mới):
 *   1. Form https://www.hct.com.tw/Search/SearchGoods_n.aspx
 *   2. Ô 10碼貨號/提單號 + captcha BuildCaptchaN + nút 查詢
 *   3. Submit → thẳng SearchGoods.aspx (full timeline, không summary)
 *   4. Trả "狀態中文 | YYYY/MM/DD HH:mm" (mốc mới nhất)
 *
 * Tối ưu session: mã HCT liên tiếp → goBack, chỉ đổi mã, GIỮ captcha.
 *
 * Dùng bởi: main.js → runTrackingModule("HCT")
 * ============================================================
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import config from "./config.js";
import {
    solveHctCaptcha,
    reloadCaptchaImage,
    recognizeCaptcha,
    captureCaptchaBuffer,
} from "./captcha_solver.js";
import {
    launchBrowser,
    createPage,
    clearAndType,
    clearInput,
    ensureInputValue,
    delay,
    closeBrowser,
    closePage,
} from "./browser_utils.js";
import { createLogger } from "./logger.js";
import {
    dismissHctPopup,
    extractHctDetailTimeline,
} from "./hct_detail.js";

const log = createLogger("HCT");

const URL_FORM =
    config.urls["HCT"] ||
    "https://www.hct.com.tw/Search/SearchGoods_n.aspx";
const CAPTCHA_LENGTH = config.captcha.lengths["HCT"] || 4;
const MAX_ATTEMPTS = config.retry.maxAttemptsHTC || 8;

/** Selectors SearchGoods_n.aspx */
const SEL = {
    code: 'input[name="ctl00$ContentFrame$txtpKey"], #ctl00_ContentFrame_txtpKey, input[id*="txtpKey"]',
    captchaInput:
        'input[name="ctl00$ContentFrame$txt_chk"], #ctl00_ContentFrame_txt_chk, input.captcha-input, input[placeholder*="驗證"]',
    captchaImg: 'img[name="imgCode"], img.imgCode, img[src*="BuildCaptcha"]',
    submit:
        'input[name="ctl00$ContentFrame$Button1"], #ctl00_ContentFrame_Button1, input.submit-button[type="submit"]',
};

/**
 * Session dùng chung giữa các lần track() HCT liên tiếp (cùng process).
 * Giữ page + captcha để goBack + reuse.
 */
const session = {
    browser: null,
    page: null,
    ownedBrowser: false,
    lastCaptcha: null,
    canReuseCaptcha: false,
    onDetail: false,
};

function resetSessionFlags() {
    session.lastCaptcha = null;
    session.canReuseCaptcha = false;
    session.onDetail = false;
}

async function destroySession() {
    try {
        if (session.page) {
            await closePage(session.page);
        }
    } catch {
        /* ignore */
    }
    try {
        if (session.browser && session.ownedBrowser) {
            await closeBrowser(session.browser);
        }
    } catch {
        /* ignore */
    }
    session.browser = null;
    session.page = null;
    session.ownedBrowser = false;
    resetSessionFlags();
}

/** Gọi khi killAllBrowsers / shutdown */
export async function resetHctSession() {
    await destroySession();
}

function installAlertHook(page) {
    return page.evaluateOnNewDocument(() => {
        window.__lastAlert = null;
        window.alert = (msg) => {
            window.__lastAlert = String(msg || "");
        };
        window.confirm = (msg) => {
            window.__lastAlert = String(msg || "");
            return true;
        };
        window.prompt = (msg) => {
            window.__lastAlert = String(msg || "");
            return "";
        };
    });
}

async function getAlert(page) {
    return page.evaluate(() => {
        const m = window.__lastAlert;
        window.__lastAlert = null;
        return m;
    });
}

async function waitForm(page, timeout = 15000) {
    await page.waitForSelector(SEL.code, { visible: true, timeout });
    await page.waitForSelector(SEL.captchaImg, { visible: true, timeout });
    await page.waitForSelector(SEL.captchaInput, { visible: true, timeout });
    await page.waitForSelector(SEL.submit, { visible: true, timeout });
    await dismissHctPopup(page, { maxRounds: 4 }).catch(() => {});
    await page
        .waitForFunction(
            (sel) => {
                const img = document.querySelector(sel);
                return (
                    img &&
                    img.complete &&
                    img.naturalWidth > 20 &&
                    img.naturalHeight > 10
                );
            },
            { timeout: 10000 },
            SEL.captchaImg
        )
        .catch(() => {});
    await delay(300);
}

async function isOnDetail(page) {
    const url = page.url();
    if (/SearchGoods\.aspx/i.test(url) && !/SearchGoods_n/i.test(url))
        return true;
    return page.evaluate(() => {
        const t = document.body?.innerText || "";
        return (
            t.includes("作業時間") &&
            (t.includes("貨物狀態") || t.includes("查貨號碼"))
        );
    });
}

async function isOnForm(page) {
    if (/SearchGoods_n/i.test(page.url())) return true;
    return !!(await page.$(SEL.code));
}

async function captureCaptchaN(page) {
    try {
        const dataUrl = await page.$eval(SEL.captchaImg, (img) => {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (w < 10 || h < 8) return null;
            const scale = 3;
            const canvas = document.createElement("canvas");
            canvas.width = w * scale;
            canvas.height = h * scale;
            const ctx = canvas.getContext("2d");
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            return canvas.toDataURL("image/png");
        });
        if (dataUrl) {
            const b64 = dataUrl.replace(/^data:image\/png;base64,/, "");
            const buffer = Buffer.from(b64, "base64");
            if (buffer.length > 200) {
                return { buffer, method: "canvas-3x" };
            }
        }
    } catch {
        /* fallthrough */
    }
    const cap = await captureCaptchaBuffer(page, SEL.captchaImg);
    return { buffer: cap.buffer, method: cap.method };
}

async function fillCaptcha(page, opts = {}) {
    const {
        forceReload = false,
        previousText = null,
        preferReuse = false,
        reuseText = null,
    } = opts;
    const input = await page.$(SEL.captchaInput);
    if (!input) throw new Error("Không thấy ô captcha");

    const current = await page.evaluate(
        (sel) => document.querySelector(sel)?.value?.trim() || "",
        SEL.captchaInput
    );

    if (!forceReload && preferReuse) {
        if (/^\d{4}$/.test(current)) {
            log.info(`Giữ captcha trong ô: [${current}]`);
            return { text: current, reused: true };
        }
        if (reuseText && /^\d{4}$/.test(reuseText)) {
            await clearAndType(input, reuseText);
            log.info(`Reuse captcha session: [${reuseText}]`);
            return { text: reuseText, reused: true };
        }
    }

    if (
        !forceReload &&
        /^\d{4}$/.test(current) &&
        (!previousText || current === previousText)
    ) {
        log.info(`Giữ captcha đã nhập: [${current}]`);
        return { text: current, reused: true };
    }

    await clearInput(input);

    let text = null;
    let method = "";
    for (let t = 0; t < 3 && !text; t++) {
        if (forceReload || t > 0) {
            const rel = await reloadCaptchaImage(page, SEL.captchaImg);
            log.info(
                `Reload captcha: changed=${rel.changed} via ${rel.method}`
            );
            if (!rel.changed) {
                await page.click(SEL.captchaImg).catch(() => {});
                await delay(400);
            }
            await delay(300);
        }
        const cap = await captureCaptchaN(page);
        method = cap.method;
        text = await recognizeCaptcha(cap.buffer, CAPTCHA_LENGTH, {
            profile: "hct",
            verbose: true,
        });
        if (!text) {
            text = await recognizeCaptcha(cap.buffer, CAPTCHA_LENGTH, {
                profile: "default",
                verbose: false,
            });
        }
        if (text && previousText && text === previousText) {
            log.warn(`OCR trùng [${text}] → reload`);
            text = null;
            continue;
        }
        if (!text) log.warn(`OCR fail try ${t + 1}/3 via ${method}`);
    }

    if (!text || text.length !== CAPTCHA_LENGTH) {
        const solved = await solveHctCaptcha(
            page,
            SEL.captchaImg,
            CAPTCHA_LENGTH,
            { forceReload: true, previousText }
        );
        if (solved.needPageReload) {
            return { text: null, reused: false, needPageReload: true };
        }
        text = solved.text;
        method = solved.method || method;
    }

    if (!text || text.length !== CAPTCHA_LENGTH) {
        return { text: null, reused: false };
    }
    await clearAndType(input, text);
    log.info(`OCR captcha: [${text}] via ${method || "?"}`);
    return { text, reused: false };
}

async function goBackToForm(page) {
    log.info("← goBack form (giữ captcha session)");
    try {
        await page.goBack({ waitUntil: "networkidle2", timeout: 15000 });
    } catch {
        /* ignore */
    }
    await delay(500);
    if (!(await isOnForm(page))) {
        log.warn("goBack fail → mở lại SearchGoods_n");
        await page.goto(URL_FORM, {
            waitUntil: "networkidle2",
            timeout: 30000,
        });
        await delay(600);
        return { restored: false };
    }
    await waitForm(page, 10000).catch(() => {});
    return { restored: true };
}

async function parseDetail(page) {
    await dismissHctPopup(page, { maxRounds: 4 }).catch(() => {});
    await delay(400);
    let events = await extractHctDetailTimeline(page);
    if (!events.length) {
        await delay(1200);
        await dismissHctPopup(page, { maxRounds: 2 }).catch(() => {});
        events = await extractHctDetailTimeline(page);
    }

    const body = await page
        .evaluate(() => (document.body?.innerText || "").slice(0, 1200))
        .catch(() => "");

    if (
        !events.length &&
        (body.includes("查無狀態") ||
            body.includes("請檢查您的查貨資料") ||
            body.includes("查無"))
    ) {
        return {
            ok: true,
            notFound: true,
            display: "查無狀態",
            events: [],
        };
    }

    if (!events.length) {
        return {
            ok: false,
            display: null,
            events: [],
            message: "parse empty",
        };
    }

    const latest = events[0];
    log.success(
        `Timeline ${events.length} mốc → ${latest.status} | ${latest.time}`
    );
    log.debug(
        "Timeline:",
        events.map((e) => `${e.time} ${e.status}`).join(" | ")
    );

    return {
        ok: true,
        notFound: false,
        display: `${latest.status} | ${latest.time}`,
        events,
    };
}

async function submitQuery(page, code, captchaOpts) {
    await dismissHctPopup(page, { maxRounds: 2 }).catch(() => {});
    const codeEl = await page.$(SEL.code);
    if (!codeEl) throw new Error("Không thấy ô 10碼貨號/提單號");

    await ensureInputValue(codeEl, code);

    const cap = await fillCaptcha(page, captchaOpts);
    if (cap.needPageReload) {
        return { ok: false, reason: "captcha_stale", captchaText: null };
    }
    if (!cap.text) {
        return { ok: false, reason: "captcha_ocr_fail", captchaText: null };
    }

    await page.evaluate(() => {
        window.__lastAlert = null;
    });

    const btn = await page.$(SEL.submit);
    if (!btn) throw new Error("Không thấy nút 查詢");

    await Promise.all([
        page
            .waitForNavigation({ waitUntil: "networkidle2", timeout: 25000 })
            .catch(() => null),
        btn.click(),
    ]);
    await delay(800);

    const alertMsg = await getAlert(page);
    if (alertMsg) {
        log.warn(`Alert: ${alertMsg}`);
        return {
            ok: false,
            reason: "alert",
            alert: alertMsg,
            captchaText: cap.text,
        };
    }

    if (await isOnDetail(page)) {
        return { ok: true, captchaText: cap.text, reused: cap.reused };
    }
    for (let i = 0; i < 8; i++) {
        await delay(500);
        if (await isOnDetail(page)) {
            return { ok: true, captchaText: cap.text, reused: cap.reused };
        }
    }
    if (await isOnForm(page)) {
        return {
            ok: false,
            reason: "still_on_form",
            captchaText: cap.text,
        };
    }
    return { ok: true, captchaText: cap.text, reused: cap.reused, weak: true };
}

async function ensureSession(browserRef, providedBrowser) {
    // Browser còn sống? (isConnected là method — không dùng !browser.isConnected)
    if (session.browser) {
        try {
            const alive =
                typeof session.browser.isConnected === "function"
                    ? session.browser.isConnected()
                    : true;
            if (!alive) {
                session.browser = null;
                session.page = null;
                resetSessionFlags();
            } else {
                // Touch pages() để chắc process còn
                await session.browser.pages();
            }
        } catch {
            session.browser = null;
            session.page = null;
            resetSessionFlags();
        }
    }
    if (session.page) {
        try {
            if (
                typeof session.page.isClosed === "function" &&
                session.page.isClosed()
            ) {
                session.page = null;
                resetSessionFlags();
            }
        } catch {
            session.page = null;
            resetSessionFlags();
        }
    }

    if (!session.browser) {
        if (providedBrowser) {
            session.browser = providedBrowser;
            session.ownedBrowser = false;
        } else {
            session.browser = await launchBrowser();
            session.ownedBrowser = true;
        }
    }
    if (browserRef) browserRef.browser = session.browser;

    if (!session.page) {
        session.page = await createPage(session.browser);
        await installAlertHook(session.page);
        await session.page.goto(URL_FORM, {
            waitUntil: "networkidle2",
            timeout: 30000,
        });
        await delay(500);
        await waitForm(session.page);
        resetSessionFlags();
    }

    return session.page;
}

/**
 * Tra cứu trạng thái HCT.
 * @param {string} code - Mã 10 số
 * @param {{browser?: import('puppeteer').Browser}|null} browserRef
 * @param {import('puppeteer').Browser|null} providedBrowser
 * @returns {Promise<string|null>} "狀態 | time" hoặc null
 */
export async function track(code, browserRef, providedBrowser = null) {
    let page;
    try {
        page = await ensureSession(browserRef, providedBrowser);
        log.info(`Tra cứu: ${code}`);

        // Chuẩn bị form: đang detail → goBack + reuse captcha
        if (session.onDetail || (await isOnDetail(page))) {
            const back = await goBackToForm(page);
            if (back.restored) {
                const val = await page.evaluate(
                    (sel) =>
                        document.querySelector(sel)?.value?.trim() || "",
                    SEL.captchaInput
                );
                if (/^\d{4}$/.test(val)) {
                    session.lastCaptcha = val;
                    session.canReuseCaptcha = true;
                    log.info(`Captcha còn form: [${val}] → reuse`);
                } else if (session.lastCaptcha) {
                    const inp = await page.$(SEL.captchaInput);
                    if (inp) {
                        await clearAndType(inp, session.lastCaptcha);
                        session.canReuseCaptcha = true;
                    }
                } else {
                    session.canReuseCaptcha = false;
                }
            } else {
                session.canReuseCaptcha = false;
                session.lastCaptcha = null;
            }
            session.onDetail = false;
        } else if (!(await isOnForm(page))) {
            await page.goto(URL_FORM, {
                waitUntil: "networkidle2",
                timeout: 30000,
            });
            await waitForm(page);
            session.canReuseCaptcha = false;
            session.lastCaptcha = null;
        }

        let captchaText = session.lastCaptcha;
        let canReuse = !!session.canReuseCaptcha && !!captchaText;

        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            log.info(
                `Lần ${attempt}/${MAX_ATTEMPTS} reuseCaptcha=${canReuse}`
            );

            if (!(await isOnForm(page))) {
                if (await isOnDetail(page)) {
                    await goBackToForm(page);
                    canReuse = !!captchaText;
                } else {
                    await page.goto(URL_FORM, {
                        waitUntil: "networkidle2",
                        timeout: 30000,
                    });
                    canReuse = false;
                    captchaText = null;
                }
            }

            try {
                await waitForm(page);
            } catch (e) {
                log.warn(`Form chưa sẵn: ${e.message}`);
                await page.goto(URL_FORM, {
                    waitUntil: "networkidle2",
                    timeout: 30000,
                });
                canReuse = false;
                captchaText = null;
                continue;
            }

            const submit = await submitQuery(page, code, {
                preferReuse: canReuse,
                reuseText: canReuse ? captchaText : null,
                forceReload: false,
                previousText: captchaText,
            });

            if (submit.reason === "captcha_stale") {
                await page.goto(URL_FORM, {
                    waitUntil: "networkidle2",
                    timeout: 30000,
                });
                canReuse = false;
                captchaText = null;
                continue;
            }

            if (!submit.ok) {
                log.warn(
                    `Submit fail: ${submit.reason || "?"} cap=${submit.captchaText || "-"}`
                );
                captchaText = submit.captchaText || captchaText;
                canReuse = false;
                if (await isOnForm(page)) {
                    await dismissHctPopup(page, { maxRounds: 2 }).catch(
                        () => {}
                    );
                    await reloadCaptchaImage(page, SEL.captchaImg).catch(
                        () => {}
                    );
                    const inp = await page.$(SEL.captchaInput);
                    if (inp) await clearInput(inp);
                    captchaText = null;
                } else {
                    await page.goto(URL_FORM, {
                        waitUntil: "networkidle2",
                        timeout: 30000,
                    });
                    captchaText = null;
                }
                await delay(config.retry.delayBetweenAttempts || 1000);
                continue;
            }

            captchaText = submit.captchaText || captchaText;
            const parsed = await parseDetail(page);

            if (parsed.ok) {
                session.lastCaptcha = captchaText;
                session.canReuseCaptcha = true;
                session.onDetail = true;
                if (submit.reused) log.info("Captcha reused");
                log.success(`KẾT QUẢ: ${parsed.display}`);
                // Giữ page/browser mở cho mã HCT kế tiếp
                return parsed.display;
            }

            log.warn(`Parse fail: ${parsed.message || "?"}`);
            canReuse = false;
            await goBackToForm(page);
            await reloadCaptchaImage(page, SEL.captchaImg).catch(() => {});
            const inp = await page.$(SEL.captchaInput);
            if (inp) await clearInput(inp);
            captchaText = null;
        }

        log.error("Hết lượt thử");
        // Session hỏng → reset page lần sau
        try {
            await page.goto(URL_FORM, {
                waitUntil: "networkidle2",
                timeout: 30000,
            });
        } catch {
            await destroySession();
        }
        resetSessionFlags();
        return null;
    } catch (error) {
        log.error("Lỗi:", error.message);
        await destroySession();
        return null;
    }
}

// ====== CHẾ ĐỘ STANDALONE ======
const isMain =
    process.argv[1] &&
    fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
    const codes = process.argv
        .slice(2)
        .filter((a) => !a.startsWith("-") && /^\d{8,12}$/.test(a));
    if (!codes.length) {
        console.log(
            "Cách dùng: node tracking_htc.js <mã...>   (1 hoặc nhiều mã 10 số)"
        );
        process.exit(1);
    }

    (async () => {
        let fail = 0;
        for (const code of codes) {
            const result = await track(code);
            if (result) {
                console.log(`OK ${code}: ${result}`);
            } else {
                console.log(`FAIL ${code}`);
                fail++;
            }
        }
        await resetHctSession();
        process.exit(fail ? 1 : 0);
    })().catch(async () => {
        await resetHctSession();
        process.exit(1);
    });
}
