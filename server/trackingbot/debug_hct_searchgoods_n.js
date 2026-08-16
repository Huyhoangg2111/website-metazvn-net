/**
 * ============================================================
 * DEBUG_HCT_SEARCHGOODS_N.JS — Local tra HCT (luồng mới)
 * ============================================================
 * URL form:  https://www.hct.com.tw/Search/SearchGoods_n.aspx
 * Submit → ra thẳng timeline SearchGoods.aspx (không qua summary)
 *
 * Selectors (DevTools):
 *   貨號:     input[name="ctl00$ContentFrame$txtpKey"]  placeholder=10碼貨號/提單號
 *   Captcha:  img[name="imgCode"]  src=BuildCaptchaN.aspx
 *   Ô captcha: input[name="ctl00$ContentFrame$txt_chk"]  class=captcha-input
 *   Nút:      input#ctl00_ContentFrame_Button1  class=submit-button  value=查詢
 *
 * Tối ưu: sau khi tra xong mã 1, goBack → chỉ sửa mã, GIỮ captcha đã nhập
 * (ảnh captcha session vẫn dùng được). Sai captcha mới OCR lại.
 *
 * Cách dùng (từ root project hoặc trackingbot):
 *
 *   node server/trackingbot/debug_hct_searchgoods_n.js 3402234500
 *   node server/trackingbot/debug_hct_searchgoods_n.js 3402234500 3392556650 --headed
 *   node server/trackingbot/debug_hct_searchgoods_n.js --codes=list.txt --headed
 *   node server/trackingbot/debug_hct_searchgoods_n.js 3402234500 --headless
 *
 * Options:
 *   --headed     mở Chrome (mặc định local = headed nếu không set HEADLESS)
 *   --headless   ép headless
 *   --slow       chậm thao tác (dễ xem) — bật sẵn khi --headed
 *   --keep=N     giữ browser mở N giây sau khi xong (mặc định headed=8)
 *   --codes=path 1 mã / dòng
 *   --delay=800  nghỉ giữa các mã (ms)
 *   --json=out.json  ghi kết quả
 * ============================================================
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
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
import {
    dismissHctPopup,
    extractHctDetailTimeline,
} from "./hct_detail.js";
import { createLogger } from "./logger.js";

const log = createLogger("HCT-N");
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const URL_FORM = "https://www.hct.com.tw/Search/SearchGoods_n.aspx";
const CAPTCHA_LEN = 4;
const MAX_ATTEMPTS = 8;

/** Tìm Chrome/Edge hệ thống (headed ổn định hơn Chromium bundled) */
function findSystemBrowser() {
    const candidates = [
        process.env.PUPPETEER_EXECUTABLE_PATH,
        process.env.CHROME_PATH,
        process.env.PROGRAMFILES &&
            path.join(
                process.env.PROGRAMFILES,
                "Google/Chrome/Application/chrome.exe"
            ),
        process.env["PROGRAMFILES(X86)"] &&
            path.join(
                process.env["PROGRAMFILES(X86)"],
                "Google/Chrome/Application/chrome.exe"
            ),
        process.env.LOCALAPPDATA &&
            path.join(
                process.env.LOCALAPPDATA,
                "Google/Chrome/Application/chrome.exe"
            ),
        process.env.PROGRAMFILES &&
            path.join(
                process.env.PROGRAMFILES,
                "Microsoft/Edge/Application/msedge.exe"
            ),
    ].filter(Boolean);
    for (const c of candidates) {
        if (fs.existsSync(c)) return c;
    }
    return null;
}

/** Selectors trang SearchGoods_n.aspx */
const SEL = {
    // Ô 1: 10碼貨號/提單號
    code:
        'input[name="ctl00$ContentFrame$txtpKey"], #ctl00_ContentFrame_txtpKey, input[id*="txtpKey"]',
    captchaInput:
        'input[name="ctl00$ContentFrame$txt_chk"], #ctl00_ContentFrame_txt_chk, input.captcha-input, input[placeholder*="驗證"]',
    captchaImg: 'img[name="imgCode"], img.imgCode, img[src*="BuildCaptcha"]',
    submit:
        'input[name="ctl00$ContentFrame$Button1"], #ctl00_ContentFrame_Button1, input.submit-button[type="submit"]',
};

// ── CLI ──────────────────────────────────────────────────────
function parseArgs(argv) {
    const opts = {
        codes: [],
        codesFile: null,
        headed: null, // null = auto
        slow: false,
        keepSec: null,
        delayMs: 600,
        jsonOut: null,
    };
    for (const a of argv) {
        if (a === "--headed") opts.headed = true;
        else if (a === "--headless") opts.headed = false;
        else if (a === "--slow") opts.slow = true;
        else if (a.startsWith("--keep="))
            opts.keepSec = Math.max(0, parseInt(a.slice(7), 10) || 0);
        else if (a.startsWith("--codes=")) opts.codesFile = a.slice(8);
        else if (a.startsWith("--delay="))
            opts.delayMs = Math.max(0, parseInt(a.slice(8), 10) || 0);
        else if (a.startsWith("--json=")) opts.jsonOut = a.slice(7);
        else if (a === "--help" || a === "-h") opts.help = true;
        else if (!a.startsWith("-") && /^\d{8,12}$/.test(a.trim()))
            opts.codes.push(a.trim());
    }
    return opts;
}

function readCodesFile(p) {
    const abs = path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
    return fs
        .readFileSync(abs, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#") && /^\d{8,12}$/.test(l));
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
    // Chờ ảnh captcha load thật (natural size)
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
    await delay(400);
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
    const url = page.url();
    if (/SearchGoods_n/i.test(url)) return true;
    const el = await page.$(SEL.code);
    return !!el;
}

/**
 * Parse timeline + chuẩn hóa status (dùng extractHctDetailTimeline).
 */
async function parseDetail(page, code) {
    // Popup có thể đè detail
    await dismissHctPopup(page, { maxRounds: 4 }).catch(() => {});
    await delay(400);
    let events = await extractHctDetailTimeline(page);
    if (!events.length) {
        await delay(1500);
        await dismissHctPopup(page, { maxRounds: 2 }).catch(() => {});
        events = await extractHctDetailTimeline(page);
    }

    // not_found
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
            kind: "not_found",
            code,
            latest: { time: "", status: "查無狀態" },
            display: "查無狀態",
            events: [
                {
                    time: "",
                    status: "查無狀態",
                    raw: "查無狀態",
                    source: "not-found",
                },
            ],
            message: "website 查無狀態",
        };
    }

    if (!events.length) {
        return {
            ok: false,
            kind: "parse_failed",
            code,
            latest: null,
            display: null,
            events: [],
            message: "Vào detail nhưng không parse event",
            bodySnippet: body.slice(0, 400),
        };
    }

    const latest = events[0];
    return {
        ok: true,
        kind: "success",
        code,
        latest: { time: latest.time, status: latest.status },
        display: `${latest.status} | ${latest.time}`,
        events,
        message: `detail ${events.length} events`,
    };
}

/**
 * Capture captcha BuildCaptchaN.
 * Ưu tiên canvas natural size (đúng ảnh đang hiện — không fetch URL mới).
 */
async function captureCaptchaN(page) {
    // 1) Canvas drawImage natural size (tránh DPR headed làm OCR lệch)
    try {
        const dataUrl = await page.$eval(SEL.captchaImg, (img) => {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (w < 10 || h < 8) return null;
            const canvas = document.createElement("canvas");
            // Scale 3x cho OCR
            const scale = 3;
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
    // 2) Shared capture
    const cap = await captureCaptchaBuffer(page, SEL.captchaImg);
    return { buffer: cap.buffer, method: cap.method };
}

/**
 * OCR + điền captcha (chỉ khi cần).
 * @param {{ forceReload?: boolean, previousText?: string|null, preferReuse?: boolean, reuseText?: string|null }} opts
 */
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

    // Ưu tiên reuse: ô đã có 4 số HOẶC session còn captcha text
    if (!forceReload && preferReuse) {
        if (/^\d{4}$/.test(current)) {
            log.info(`Giữ captcha trong ô: [${current}] (không OCR)`);
            return { text: current, reused: true };
        }
        if (reuseText && /^\d{4}$/.test(reuseText)) {
            await clearAndType(input, reuseText);
            log.info(`Reuse captcha session: [${reuseText}] (không OCR)`);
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

    // Reload ảnh nếu cần rồi OCR (thử tối đa 3 lần / vòng submit)
    let text = null;
    let method = "";
    for (let t = 0; t < 3 && !text; t++) {
        if (forceReload || t > 0) {
            const rel = await reloadCaptchaImage(page, SEL.captchaImg);
            log.info(
                `Reload captcha: changed=${rel.changed} via ${rel.method}`
            );
            if (!rel.changed && t === 0) {
                // click img để initN()
                await page.click(SEL.captchaImg).catch(() => {});
                await delay(400);
            }
            await delay(350);
        }
        const cap = await captureCaptchaN(page);
        method = cap.method;
        text = await recognizeCaptcha(cap.buffer, CAPTCHA_LEN, {
            profile: "hct",
            verbose: true,
        });
        // Thử default profile nếu hct fail
        if (!text) {
            text = await recognizeCaptcha(cap.buffer, CAPTCHA_LEN, {
                profile: "default",
                verbose: false,
            });
        }
        if (text && previousText && text === previousText) {
            log.warn(`OCR trùng [${text}] → reload`);
            text = null;
            continue;
        }
        if (!text) {
            log.warn(`OCR fail try ${t + 1}/3 via ${method}`);
        }
    }

    if (!text || text.length !== CAPTCHA_LEN) {
        // Fallback solver cũ
        const solved = await solveHctCaptcha(page, SEL.captchaImg, CAPTCHA_LEN, {
            forceReload: true,
            previousText,
        });
        if (solved.needPageReload) {
            return { text: null, reused: false, needPageReload: true };
        }
        text = solved.text;
        method = solved.method || method;
    }

    if (!text || text.length !== CAPTCHA_LEN) {
        return { text: null, reused: false };
    }
    await clearAndType(input, text);
    log.info(`OCR captcha: [${text}] via ${method || "?"}`);
    return { text, reused: false };
}

/**
 * Điền mã + captcha (tùy) + click 查詢
 */
async function submitQuery(page, code, captchaOpts = {}) {
    await dismissHctPopup(page, { maxRounds: 2 }).catch(() => {});

    const codeEl = await page.$(SEL.code);
    if (!codeEl) throw new Error("Không thấy ô 10碼貨號/提單號");

    // Chỉ sửa mã — không đụng captcha trước khi fillCaptcha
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

/**
 * Quay lại form SearchGoods_n (giữ session captcha nếu server cho phép).
 */
async function goBackToForm(page) {
    log.info("← goBack về form (giữ captcha session)...");
    try {
        await page.goBack({ waitUntil: "networkidle2", timeout: 15000 });
    } catch {
        /* ignore */
    }
    await delay(600);

    if (!(await isOnForm(page))) {
        log.warn("goBack không về form → navigate lại SearchGoods_n");
        await page.goto(URL_FORM, { waitUntil: "networkidle2", timeout: 30000 });
        await delay(800);
        return { restored: false };
    }
    await waitForm(page, 10000).catch(() => {});
    return { restored: true };
}

/**
 * Tra 1 mã (trong session page đã mở).
 * @param {{ lastCaptcha?: string|null, canReuseCaptcha?: boolean }} session
 */
async function trackOne(page, code, session = {}) {
    const result = {
        code,
        ok: false,
        kind: "error",
        message: "",
        events: [],
        display: null,
        captchaReused: false,
        attempts: 0,
    };

    let captchaText = session.lastCaptcha || null;
    let canReuse = !!session.canReuseCaptcha && !!captchaText;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        result.attempts = attempt;
        log.divider();
        log.info(`[${code}] attempt ${attempt}/${MAX_ATTEMPTS} reuseCaptcha=${canReuse}`);

        // Đảm bảo đang ở form
        if (!(await isOnForm(page))) {
            if (await isOnDetail(page)) {
                await goBackToForm(page);
                // sau goBack: captcha có thể còn trong ô
                canReuse = true;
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
            await page.goto(URL_FORM, { waitUntil: "networkidle2", timeout: 30000 });
            canReuse = false;
            captchaText = null;
            continue;
        }

        // Reuse captcha khi goBack; fail → OCR. Chỉ forceReload ảnh sau lần OCR đã thử
        const submit = await submitQuery(page, code, {
            preferReuse: canReuse,
            reuseText: canReuse ? captchaText : null,
            forceReload: false,
            previousText: captchaText,
        });

        if (submit.reason === "captcha_stale") {
            log.warn("Captcha không đổi → reload form");
            await page.goto(URL_FORM, { waitUntil: "networkidle2", timeout: 30000 });
            canReuse = false;
            captchaText = null;
            continue;
        }

        if (!submit.ok) {
            log.warn(
                `Submit fail: ${submit.reason || "?"} alert=${submit.alert || "-"} cap=${submit.captchaText || "-"}`
            );
            captchaText = submit.captchaText || captchaText;
            canReuse = false;
            // Reload captcha trên form rồi OCR vòng sau
            if (await isOnForm(page)) {
                await dismissHctPopup(page, { maxRounds: 2 }).catch(() => {});
                await reloadCaptchaImage(page, SEL.captchaImg).catch(() => {});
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
            await delay(1000);
            continue;
        }

        captchaText = submit.captchaText || captchaText;
        result.captchaReused = !!submit.reused;

        const parsed = await parseDetail(page, code);
        Object.assign(result, parsed);
        if (parsed.ok) {
            // Session: lần sau có thể goBack + reuse captcha
            session.lastCaptcha = captchaText;
            session.canReuseCaptcha = true;
            session.onDetail = true;
            log.success(
                `OK ${code}: ${parsed.display} (${parsed.events?.length || 0} events)` +
                    (result.captchaReused ? " [captcha reused]" : "")
            );
            return result;
        }

        // Parse fail → về form, OCR lại
        log.warn(`Parse fail: ${parsed.message}`);
        canReuse = false;
        await goBackToForm(page);
        await reloadCaptchaImage(page, SEL.captchaImg).catch(() => {});
        const inp = await page.$(SEL.captchaInput);
        if (inp) await clearInput(inp);
    }

    result.kind = "captcha_failed";
    result.message = "Hết lượt thử / không vào được detail";
    session.canReuseCaptcha = false;
    return result;
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
        console.log(`
Usage:
  node debug_hct_searchgoods_n.js <mã...> [--headed|--headless] [--codes=file] [--json=out.json]
`);
        process.exit(0);
    }

    let codes = [...opts.codes];
    if (opts.codesFile) codes = codes.concat(readCodesFile(opts.codesFile));
    codes = [...new Set(codes)];
    if (!codes.length) {
        console.error("Thiếu mã. VD: node debug_hct_searchgoods_n.js 3402234500 --headed");
        process.exit(1);
    }

    // Local: mặc định headed để soi; --headless / HEADLESS=true thì headless
    const headed =
        opts.headed === null
            ? process.env.HEADLESS === undefined
                ? true
                : !["1", "true", "yes", "on"].includes(
                      String(process.env.HEADLESS).toLowerCase()
                  )
            : opts.headed;
    const slow = opts.slow || headed;
    const keepSec =
        opts.keepSec !== null ? opts.keepSec : headed ? 10 : 0;

    // Headed: ưu tiên Chrome máy (screenshot captcha ổn hơn bundled)
    if (headed) {
        const chrome = findSystemBrowser();
        if (chrome) {
            process.env.PUPPETEER_EXECUTABLE_PATH = chrome;
            console.log(" Chrome:", chrome);
        }
    }

    console.log("════════════════════════════════════════");
    console.log(" HCT SearchGoods_n (local)");
    console.log(" URL  :", URL_FORM);
    console.log(" Codes:", codes.join(", "));
    console.log(" Mode :", headed ? "HEADED (xem được)" : "HEADLESS");
    if (slow) console.log(" Slow : bật (dễ quan sát)");
    if (keepSec) console.log(" Keep :", keepSec, "s sau khi xong");
    console.log("════════════════════════════════════════");

    // Force env cho browser_utils
    process.env.HEADLESS = headed ? "false" : "true";

    const browser = await launchBrowser({ headless: !headed });
    const page = await createPage(browser);
    if (slow) {
        // Chậm thao tác để nhìn rõ
        const client = await page.createCDPSession();
        await client.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => {});
        page.setDefaultTimeout(45000);
    }
    await installAlertHook(page);
    // Cửa sổ lên trước (Windows)
    if (headed) {
        try {
            const [win] = await browser.pages();
            if (win) await win.bringToFront();
        } catch {
            /* ignore */
        }
    }

    const session = {
        lastCaptcha: null,
        canReuseCaptcha: false,
        onDetail: false,
    };
    const results = [];

    try {
        await page.goto(URL_FORM, { waitUntil: "networkidle2", timeout: 30000 });
        await delay(slow ? 1500 : 600);
        await waitForm(page);

        for (let i = 0; i < codes.length; i++) {
            const code = codes[i];
            console.log(`\n── [${i + 1}/${codes.length}] ${code} ──`);

            // Mã sau mã đầu: nếu đang ở detail → goBack, reuse captcha
            if (i > 0 && session.onDetail) {
                const back = await goBackToForm(page);
                if (!back.restored) {
                    session.canReuseCaptcha = false;
                    session.lastCaptcha = null;
                } else {
                    // Kiểm tra ô captcha còn 4 số không
                    const val = await page.evaluate(
                        (sel) =>
                            document.querySelector(sel)?.value?.trim() || "",
                        SEL.captchaInput
                    );
                    if (/^\d{4}$/.test(val)) {
                        session.lastCaptcha = val;
                        session.canReuseCaptcha = true;
                        log.info(`Captcha còn trong form: [${val}] → reuse`);
                    } else if (session.lastCaptcha) {
                        // Gõ lại captcha đã dùng (session server còn)
                        const inp = await page.$(SEL.captchaInput);
                        if (inp) {
                            await clearAndType(inp, session.lastCaptcha);
                            session.canReuseCaptcha = true;
                            log.info(
                                `Điền lại captcha session: [${session.lastCaptcha}]`
                            );
                        }
                    } else {
                        session.canReuseCaptcha = false;
                    }
                }
                session.onDetail = false;
            }

            const row = await trackOne(page, code, session);
            results.push(row);

            if (row.ok && row.events?.length) {
                console.log(" Timeline:");
                for (const e of row.events.slice(0, 20)) {
                    console.log(`   ${e.time || "—"}  ${e.status}`);
                }
                if (row.events.length > 20)
                    console.log(`   ... +${row.events.length - 20} mốc`);
            } else {
                console.log(` FAIL: ${row.kind} ${row.message || ""}`);
            }

            if (i < codes.length - 1)
                await delay(Math.max(opts.delayMs, slow ? 1200 : 600));
        }

        if (keepSec > 0) {
            console.log(`\n⏳ Giữ browser ${keepSec}s để bạn xem... (Ctrl+C để tắt sớm)`);
            await delay(keepSec * 1000);
        }
    } finally {
        await closePage(page);
        await closeBrowser(browser);
    }

    // Summary
    const ok = results.filter((r) => r.ok).length;
    console.log("\n════════════════════════════════════════");
    console.log(` Xong: ${ok}/${results.length} OK`);
    for (const r of results) {
        console.log(
            `  ${r.ok ? "OK" : "FAIL"} ${r.code}  ${r.display || r.message || r.kind}` +
                (r.captchaReused ? "  (captcha reused)" : "")
        );
    }
    console.log("════════════════════════════════════════");

    if (opts.jsonOut) {
        const abs = path.isAbsolute(opts.jsonOut)
            ? opts.jsonOut
            : path.resolve(process.cwd(), opts.jsonOut);
        fs.writeFileSync(
            abs,
            JSON.stringify({ url: URL_FORM, results }, null, 2),
            "utf8"
        );
        console.log("JSON:", abs);
    }

    process.exit(ok === results.length ? 0 : 1);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
