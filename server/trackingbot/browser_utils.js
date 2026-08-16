/**
 * ============================================================
 * BROWSER_UTILS.JS - Hàm Puppeteer dùng chung
 * ============================================================
 * Production / VPS Ubuntu: LUÔN headless (không cần display/X11).
 * Local debug: set HEADLESS=false hoặc --headed trên script crawl.
 */

import puppeteer from 'puppeteer';
import config from './config.js';
import { createLogger } from './logger.js';

const log = createLogger("BROWSER");

// Global registry of active browsers for force-kill
const activeBrowsers = new Set();

/**
 * Headless mặc định true (VPS).
 * Override: process.env.HEADLESS=false | 0 | no
 */
export function isHeadlessMode() {
    const env = process.env.HEADLESS;
    if (env !== undefined && env !== "") {
        const v = String(env).trim().toLowerCase();
        if (["0", "false", "no", "off"].includes(v)) return false;
        if (["1", "true", "yes", "on"].includes(v)) return true;
    }
    // config.browser.headless (mặc định true)
    return config.browser?.headless !== false;
}

/**
 * Khởi tạo browser — VPS-safe headless.
 * @param {{ headless?: boolean }} [opts]
 * @returns {Promise<import('puppeteer').Browser>}
 */
export async function launchBrowser(opts = {}) {
    const useHeadless = opts.headless !== undefined
        ? !!opts.headless
        : isHeadlessMode();

    // Args an toàn cho Ubuntu VPS (không cần X server)
    const vpsArgs = [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--disable-software-rasterizer",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-sync",
        "--disable-default-apps",
        "--mute-audio",
        "--no-first-run",
        "--no-zygote",
        "--disable-features=site-per-process",
        "--font-render-hinting=none",
        // Headless: viewport đủ lớn để form/captcha render đúng
        "--window-size=1280,900",
    ];

    // Headed local: bỏ args ẩn cửa sổ production cũ
    let configArgs = Array.isArray(config.browser?.args)
        ? [...config.browser.args]
        : [];
    if (useHeadless) {
        // Không cần window-position âm / size 1x1 trên headless
        configArgs = configArgs.filter(
            (a) =>
                !String(a).includes("window-position") &&
                !String(a).includes("window-size=1")
        );
        // Puppeteer headless mode "new" không cần --headless trong args trùng
    } else {
        configArgs = configArgs.filter(
            (a) => !String(a).includes("window-position=-")
        );
        configArgs.push("--window-position=40,40", "--start-maximized");
    }

    const launchOptions = {
        headless: useHeadless ? "new" : false,
        args: [...new Set([...configArgs, ...vpsArgs])],
        defaultViewport: config.browser?.viewport || { width: 1280, height: 900 },
        protocolTimeout: 300000,
    };

    // Docker/VPS: chromium hệ thống
    if (process.env.PUPPETEER_EXECUTABLE_PATH) {
        launchOptions.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
    }

    try {
        const browser = await puppeteer.launch(launchOptions);
        activeBrowsers.add(browser);
        log.info(
            `Browser launched | headless=${useHeadless} | exe=${launchOptions.executablePath || "bundled"}`
        );
        return browser;
    } catch (e) {
        log.error(
            `Launch browser FAIL (headless=${useHeadless}): ${e.message}`
        );
        if (useHeadless) {
            log.error(
                "VPS tip: cài chromium + deps, set PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium"
            );
        }
        throw e;
    }
}

/**
 * Tạo page mới với anti-detection
 * @param {import('puppeteer').Browser} browser
 * @returns {Promise<import('puppeteer').Page>}
 */
export async function createPage(browser) {
    const page = await browser.newPage();
    await page.setViewport(config.browser?.viewport || { width: 1280, height: 900 });
    await page.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, "webdriver", { get: () => false });
    });
    return page;
}

/**
 * Điều hướng đến URL với xử lý lỗi
 * @param {import('puppeteer').Page} page
 * @param {string} url
 * @param {number} [waitAfter=2000] - Thời gian đợi sau khi load (ms)
 */
export async function navigateTo(page, url, waitAfter = 2000) {
    await page.goto(url, {
        waitUntil: "networkidle2",
        timeout: config.browser.timeout,
    });
    await delay(waitAfter);
}

/**
 * Click an toàn với error handling
 * @param {import('puppeteer').ElementHandle} element
 * @param {object} [options]
 * @returns {Promise<boolean>} true nếu click thành công
 */
export async function safeClick(element, options = {}) {
    try {
        if (!element) return false;
        await element.click(options);
        return true;
    } catch (e) {
        log.debug("Click thất bại:", e.message);
        return false;
    }
}

/**
 * Xoá sạch value của input (không phụ thuộc triple-click select).
 * Triple-click hay fail trên form ASP.NET → type() bị append (dính đôi mã).
 * @param {import('puppeteer').ElementHandle} input
 */
export async function clearInput(input) {
    if (!input) return;
    await input.focus();
    await input.evaluate((el) => {
        el.focus();
        if (typeof el.select === "function") {
            try { el.select(); } catch { /* ignore */ }
        }
        // Gán qua native setter (tương thích site chặn el.value = '')
        const proto = window.HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, "value");
        if (desc && desc.set) desc.set.call(el, "");
        else el.value = "";
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    });
}

/**
 * Xoá input và nhập text mới
 * @param {import('puppeteer').ElementHandle} input
 * @param {string} text
 * @param {number} [typeDelay=20]
 */
export async function clearAndType(input, text, typeDelay = 20) {
    await clearInput(input);
    await input.type(text, { delay: typeDelay });
}

/**
 * Chỉ gõ khi value hiện tại khác expected (tránh append khi retry captcha).
 * @param {import('puppeteer').ElementHandle} input
 * @param {string} text
 * @param {number} [typeDelay=20]
 * @returns {Promise<boolean>} true nếu đã gõ lại, false nếu giữ nguyên
 */
export async function ensureInputValue(input, text, typeDelay = 20) {
    if (!input) return false;
    const current = await input.evaluate((el) => (el.value || "").trim());
    if (current === String(text).trim()) return false;
    await clearAndType(input, text, typeDelay);
    return true;
}

/**
 * Delay helper
 * @param {number} ms
 */
export function delay(ms) {
    return new Promise(r => setTimeout(r, ms));
}

/**
 * Đóng page an toàn
 * @param {import('puppeteer').Page} page
 */
export async function closePage(page) {
    try {
        if (page && !page.isClosed()) {
            await page.close();
            log.debug("Page đã đóng");
        }
    } catch (e) {
        log.debug("Lỗi khi đóng page:", e.message);
    }
}

/**
 * Đóng browser an toàn
 * @param {import('puppeteer').Browser} browser
 */
export async function closeBrowser(browser) {
    try {
        activeBrowsers.delete(browser);
        await delay(1000);
        await browser.close();
        log.debug("Browser đã đóng");
    } catch (e) {
        log.warn("Lỗi khi đóng browser:", e.message);
    }
}

/**
 * Force-kill TẤT CẢ browser đang chạy (dùng cho nút Dừng)
 */
export async function killAllBrowsers() {
    const promises = [];
    for (const browser of activeBrowsers) {
        promises.push(
            (async () => {
                try {
                    const proc = browser.process();
                    if (proc) proc.kill("SIGKILL");
                    else await browser.close();
                } catch (e) { /* ignore */ }
            })()
        );
    }
    activeBrowsers.clear();
    await Promise.allSettled(promises);
}

/**
 * Kill các browser được tạo sau snapshot, dùng để dọn rác khi một worker timeout
 * mà không thể xác định chính xác browser của nó.
 * @param {Set} snapshot - Set browser trước khi khởi chạy
 */
export async function killBrowsersAfter(snapshot) {
    const promises = [];
    for (const browser of activeBrowsers) {
        if (snapshot && snapshot.has(browser)) continue;
        promises.push(
            (async () => {
                try {
                    activeBrowsers.delete(browser);
                    const proc = browser.process();
                    if (proc && !proc.killed) proc.kill("SIGKILL");
                    else await browser.close();
                } catch (e) { /* ignore */ }
            })()
        );
    }
    await Promise.allSettled(promises);
}
