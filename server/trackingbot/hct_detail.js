/**
 * ============================================================
 * HCT_DETAIL.JS
 * - Đóng popup thông báo (跨境電商...) đè form
 * - Sau trang tóm tắt → click mã → SearchGoods.aspx
 * - parse full timeline
 * ============================================================
 */

import { delay } from "./browser_utils.js";
import { createLogger } from "./logger.js";

const log = createLogger("HCT-DETAIL");

/** Marker trang chi tiết (không có trên summary list) */
function isHctDetailUrl(url) {
    const u = String(url || "").toLowerCase();
    return u.includes("searchgoods");
}

/**
 * Popup HCT còn đang đè form không?
 * (modal 跨境電商 / overlay / form tracking bị che)
 */
export async function isHctPopupBlocking(page) {
    return page.evaluate(() => {
        const body = document.body?.innerText || "";
        // Footer/policy luôn có chữ "跨境電商" / "消費爭議" → KHÔNG dùng bare includes
        // Chỉ coi là modal thật khi thấy tiêu đề popup / nút ✗ / khối nội dung modal
        const hasRealModalTitle =
            body.includes("退貨退款執行說明") ||
            body.includes("【跨境電商") ||
            body.includes("跨境電商消費爭議退貨退款");

        // Overlay full-screen
        const overlays = Array.from(
            document.querySelectorAll(
                ".modal, .popup, .overlay, [class*='modal'], [class*='popup'], [class*='overlay'], #fancybox-overlay, .fancybox-overlay, #fancybox-wrap, #fancybox-content"
            )
        ).filter((el) => {
            const st = getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden") return false;
            if (parseFloat(st.opacity || "1") < 0.05) return false;
            const r = el.getBoundingClientRect();
            return r.width > 100 && r.height > 80;
        });

        // Khối fixed/absolute lớn chứa tiêu đề modal (popup custom HCT)
        let modalBox = false;
        for (const el of document.querySelectorAll("div, section, aside")) {
            try {
                const st = getComputedStyle(el);
                if (st.display === "none" || st.visibility === "hidden") continue;
                const pos = st.position;
                if (pos !== "fixed" && pos !== "absolute") continue;
                const r = el.getBoundingClientRect();
                if (r.width < 200 || r.height < 120) continue;
                const txt = (el.innerText || "").slice(0, 200);
                if (
                    txt.includes("退貨退款執行說明") ||
                    txt.includes("【跨境電商") ||
                    txt.includes("跨境電商消費爭議退貨退款")
                ) {
                    modalBox = true;
                    break;
                }
            } catch {
                /* ignore */
            }
        }

        // Form tracking bị element khác che?
        const input = document.querySelector("#txtpKey");
        let formBlocked = false;
        if (input) {
            const r = input.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const topEl = document.elementFromPoint(cx, cy);
            if (topEl && topEl !== input && !input.contains(topEl)) {
                formBlocked = true;
            }
        }

        // Detail page: nút ✗ nổi + tiêu đề modal = popup đang mở
        const hasModalText = hasRealModalTitle || modalBox;

        return {
            blocking:
                overlays.length > 0 ||
                hasModalText ||
                formBlocked,
            hasModalText,
            overlayCount: overlays.length,
            formBlocked,
            modalBox,
        };
    });
}

/**
 * Đóng popup thông báo HCT (ảnh: nút X tròn đen góc phải + overlay).
 * Làm nhiều vòng: click X → Escape → gỡ DOM → kiểm tra form #txtpKey.
 *
 * @returns {Promise<{ok: boolean, rounds: number, detail: object}>}
 */
export async function dismissHctPopup(page, options = {}) {
    const maxRounds = options.maxRounds ?? 4;

    const clickCloseInPage = async () => {
        // Puppeteer click tọa độ nút X nếu tìm được
        const box = await page.evaluate(() => {
            const isVisible = (el) => {
                if (!el) return false;
                const st = getComputedStyle(el);
                if (st.display === "none" || st.visibility === "hidden") return false;
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            };

            // 1) Selector phổ biến
            const sels = [
                "#fancybox-close",
                ".fancybox-close",
                ".fancybox-close-small",
                ".fancybox-button--close",
                "button.close",
                "a.close",
                ".close-btn",
                ".btn-close",
                "[aria-label='Close']",
                "[aria-label='close']",
                "[title='Close']",
                "[title='關閉']",
                "[class*='close']",
            ];
            for (const sel of sels) {
                for (const btn of document.querySelectorAll(sel)) {
                    if (!isVisible(btn)) continue;
                    const r = btn.getBoundingClientRect();
                    // Nút close thường nhỏ
                    if (r.width <= 80 && r.height <= 80) {
                        return {
                            x: r.left + r.width / 2,
                            y: r.top + r.height / 2,
                            how: sel,
                        };
                    }
                }
            }

            // 2) Nút X / × / ✕ nhỏ (nút tròn đen góc modal)
            const candidates = [];
            for (const el of document.querySelectorAll("a, button, span, div, i, img")) {
                if (!isVisible(el)) continue;
                const t = (el.innerText || el.textContent || "").trim();
                const aria = (el.getAttribute("aria-label") || "").toLowerCase();
                const title = (el.getAttribute("title") || "").toLowerCase();
                const cls = String(el.className || "").toLowerCase();
                const r = el.getBoundingClientRect();
                if (r.width > 60 || r.height > 60) continue;
                if (r.width < 8 || r.height < 8) continue;
                // Góc trên phải màn hình / modal
                const looksClose =
                    t === "×" ||
                    t === "x" ||
                    t === "X" ||
                    t === "✕" ||
                    t === "✗" ||
                    t === "关闭" ||
                    t === "關閉" ||
                    aria.includes("close") ||
                    title.includes("close") ||
                    title.includes("關閉") ||
                    cls.includes("close");
                if (!looksClose) continue;
                candidates.push({
                    x: r.left + r.width / 2,
                    y: r.top + r.height / 2,
                    how: `text=${t || cls}`,
                    score: r.top < 200 ? 2 : 1,
                });
            }
            candidates.sort((a, b) => b.score - a.score || a.y - b.y);
            if (candidates[0]) return candidates[0];

            // 3) Tìm modal chứa "跨境電商" / "退貨退款" → lấy nút close trong đó / góc phải trên
            const walk = Array.from(document.querySelectorAll("div, section, aside"));
            for (const boxEl of walk) {
                if (!isVisible(boxEl)) continue;
                const txt = (boxEl.innerText || "").slice(0, 80);
                if (
                    !txt.includes("跨境電商") &&
                    !txt.includes("退貨退款") &&
                    !txt.includes("消費爭議")
                )
                    continue;
                const r = boxEl.getBoundingClientRect();
                if (r.width < 200 || r.height < 150) continue;
                // Ưu tiên con có chữ X
                for (const child of boxEl.querySelectorAll("a, button, span, div")) {
                    if (!isVisible(child)) continue;
                    const ct = (child.innerText || "").trim();
                    const cr = child.getBoundingClientRect();
                    if (cr.width > 48 || cr.height > 48) continue;
                    if (ct === "×" || ct === "X" || ct === "x" || ct === "✕") {
                        return {
                            x: cr.left + cr.width / 2,
                            y: cr.top + cr.height / 2,
                            how: "modal-child-x",
                        };
                    }
                }
                // Click góc phải trên modal (nơi nút X tròn đen thường nằm)
                return {
                    x: r.right - 18,
                    y: r.top + 18,
                    how: "modal-top-right-corner",
                };
            }
            return null;
        });

        if (box && Number.isFinite(box.x) && Number.isFinite(box.y)) {
            try {
                await page.mouse.click(box.x, box.y, { delay: 40 });
                return box.how || "mouse-click";
            } catch {
                /* ignore */
            }
        }

        // Fallback evaluate click
        await page.evaluate(() => {
            const tryClick = (el) => {
                try {
                    el.dispatchEvent(
                        new MouseEvent("click", { bubbles: true, cancelable: true, view: window })
                    );
                    el.click();
                    return true;
                } catch {
                    return false;
                }
            };
            for (const sel of [
                "#fancybox-close",
                ".fancybox-close",
                ".fancybox-close-small",
                "button.close",
                "a.close",
                ".btn-close",
            ]) {
                const el = document.querySelector(sel);
                if (el) {
                    tryClick(el);
                    return;
                }
            }
        });
        return "evaluate-fallback";
    };

    const forceRemoveOverlays = async () => {
        await page.evaluate(() => {
            const killSels = [
                "#fancybox-overlay",
                "#fancybox-wrap",
                "#fancybox-outer",
                "#fancybox-content",
                ".fancybox-overlay",
                ".fancybox-wrap",
                ".fancybox-container",
                ".modal-backdrop",
                ".modal.show",
                ".modal",
                ".popup",
                ".overlay",
                "[class*='modal']",
                "[class*='popup']",
                "[class*='overlay']",
                "[class*='fancybox']",
            ];
            for (const sel of killSels) {
                document.querySelectorAll(sel).forEach((el) => {
                    try {
                        el.remove();
                    } catch {
                        /* ignore */
                    }
                });
            }
            // Mọi fixed/absolute z-index cao che màn hình (trừ header nhỏ)
            document.querySelectorAll("div, section, aside").forEach((el) => {
                try {
                    const st = getComputedStyle(el);
                    const z = parseInt(st.zIndex, 10) || 0;
                    const r = el.getBoundingClientRect();
                    const pos = st.position;
                    const txt = (el.innerText || "").slice(0, 120);
                    const isModalContent =
                        txt.includes("退貨退款執行說明") ||
                        txt.includes("【跨境電商") ||
                        txt.includes("跨境電商消費爭議退貨退款");
                    if (
                        isModalContent ||
                        (z >= 50 &&
                            (pos === "fixed" || pos === "absolute") &&
                            r.width > window.innerWidth * 0.3 &&
                            r.height > window.innerHeight * 0.3)
                    ) {
                        if (
                            isModalContent ||
                            (pos === "fixed" || pos === "absolute")
                        ) {
                            el.remove();
                        }
                    }
                } catch {
                    /* ignore */
                }
            });
            // Mở khóa body
            document.body.style.overflow = "auto";
            document.documentElement.style.overflow = "auto";
            document.body.classList.remove("modal-open", "fancybox-lock", "overflow-hidden");
            document.documentElement.classList.remove("modal-open", "fancybox-lock");
        });
    };

    let last = { blocking: true };
    let rounds = 0;
    let lastHow = "";

    for (let i = 0; i < maxRounds; i++) {
        rounds = i + 1;
        last = await isHctPopupBlocking(page);
        if (!last.blocking) {
            log.debug(`Popup HCT không chặn form (round ${rounds})`);
            return { ok: true, rounds, detail: last };
        }

        log.info(
            `Đóng popup HCT round ${rounds}: formBlocked=${last.formBlocked} overlays=${last.overlayCount} modalText=${last.hasModalText}`
        );

        // Escape
        try {
            await page.keyboard.press("Escape");
            await delay(200);
            await page.keyboard.press("Escape");
        } catch {
            /* ignore */
        }
        await delay(200);

        lastHow = await clickCloseInPage();
        await delay(400);

        last = await isHctPopupBlocking(page);
        if (!last.blocking) {
            log.info(`Popup đã đóng sau click (${lastHow})`);
            return { ok: true, rounds, detail: last, how: lastHow };
        }

        // Gỡ DOM cứng
        await forceRemoveOverlays();
        await delay(250);

        last = await isHctPopupBlocking(page);
        if (!last.blocking) {
            log.info("Popup đã đóng sau forceRemove");
            return { ok: true, rounds, detail: last, how: "force-remove" };
        }
    }

    // Vòng cuối: gỡ lần nữa
    await forceRemoveOverlays();
    last = await isHctPopupBlocking(page);
    if (last.blocking) {
        log.warn(`Popup HCT VẪN chặn form sau ${rounds} vòng: ${JSON.stringify(last)}`);
    }
    return { ok: !last.blocking, rounds, detail: last, how: lastHow || "exhausted" };
}

/**
 * Đảm bảo form tra cứu dùng được (đóng popup + chờ #txtpKey).
 */
export async function ensureHctFormReady(page) {
    await dismissHctPopup(page, { maxRounds: 4 });
    try {
        await page.waitForSelector("#txtpKey", { visible: true, timeout: 8000 });
    } catch {
        await dismissHctPopup(page, { maxRounds: 2 });
    }
    // Nếu vẫn bị che → dismiss thêm
    const st = await isHctPopupBlocking(page);
    if (st.blocking) {
        await dismissHctPopup(page, { maxRounds: 3 });
    }
    return !(await isHctPopupBlocking(page)).blocking;
}

/**
 * Đọc 1 dòng summary gắn với mã (trang list, trước khi click).
 * @returns {Promise<{time:string,status:string}|null>}
 */
export async function extractHctSummaryRow(page, code) {
    return page.evaluate((targetCode) => {
        const links = Array.from(document.querySelectorAll("a"));
        const targetLink = links.find((el) => el.innerText.trim() === targetCode);
        if (!targetLink) return null;

        let parent = targetLink.parentElement;
        for (let i = 0; i < 5; i++) {
            if (!parent) break;
            const children = Array.from(parent.children).filter((c) => c.tagName !== "SCRIPT");
            if (children.length >= 3) {
                return {
                    time: (children[1]?.innerText || "").trim(),
                    status: (children[2]?.innerText || "").trim(),
                };
            }
            parent = parent.parentElement;
        }
        return null;
    }, code);
}

/**
 * Có link mã trên trang summary không?
 */
export async function hasHctCodeLink(page, code) {
    return page.evaluate((c) => {
        return Array.from(document.querySelectorAll("a")).some(
            (a) => a.innerText.trim() === c
        );
    }, code);
}

/**
 * Thu thập meta các link liên quan mã (debug + chọn cách mở).
 */
export async function inspectHctCodeLinks(page, code) {
    return page.evaluate((c) => {
        const links = Array.from(document.querySelectorAll("a"));
        return links
            .filter((a) => {
                const t = (a.innerText || "").trim();
                return t === c || a.href?.includes(c);
            })
            .map((a, i) => ({
                index: i,
                text: (a.innerText || "").trim(),
                href: a.getAttribute("href") || "",
                fullHref: a.href || "",
                target: a.getAttribute("target") || "",
                onclick: (a.getAttribute("onclick") || "").slice(0, 300),
                id: a.id || "",
                className: a.className || "",
                outer: a.outerHTML.slice(0, 400),
            }));
    }, code);
}

/**
 * Trang hiện tại đã là SearchGoods chi tiết?
 */
export async function isOnHctDetailPage(page) {
    return page.evaluate(() => {
        const href = location.href || "";
        const body = document.body?.innerText || "";
        if (/SearchGoods/i.test(href)) return true;
        // Summary có "最後作業時間" + "貨號"; detail có "查貨號碼" + "作業時間"
        if (body.includes("查貨號碼") && body.includes("作業時間")) return true;
        // Timeline nhiều mốc thời gian + trạng thái
        const times = body.match(/\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}/g) || [];
        if (times.length >= 3 && (body.includes("配送中") || body.includes("轉運中") || body.includes("已集貨"))) {
            return true;
        }
        return false;
    });
}

/**
 * Click link mã trên trang summary → mở trang chi tiết SearchGoods.
 * Link thường href="#" (JS) — có thể same-tab hoặc tab mới.
 * Không tin marker summary (貨物狀態 + 負責營業所) vì cũng có trên list.
 *
 * @param {import('puppeteer').Page} page
 * @param {string} code
 * @param {import('puppeteer').Browser} [browser]
 * @returns {Promise<{detailPage: import('puppeteer').Page, openedNewTab: boolean, url: string, method: string, linkMeta: object[]}>}
 */
export async function openHctDetailPage(page, code, browser = null) {
    const br = browser || page.browser();
    const beforeUrl = page.url();
    const linkMeta = await inspectHctCodeLinks(page, code);

    if (!linkMeta.length) {
        throw new Error(`Không thấy link mã ${code} trên trang summary`);
    }

    const waitForDetail = async (p, timeoutMs = 15000) => {
        try {
            await p.bringToFront();
        } catch {
            /* ignore */
        }
        // Tab mới: chờ document load
        try {
            await p.waitForFunction(() => document.readyState === "complete", {
                timeout: 10000,
            });
        } catch {
            /* ignore */
        }
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            if (await isOnHctDetailPage(p)) {
                // Chờ timeline có ít nhất 1 mốc giờ (AJAX / render chậm)
                try {
                    await p.waitForFunction(
                        () => {
                            const t = document.body?.innerText || "";
                            const times =
                                t.match(
                                    /\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}/g
                                ) || [];
                            return times.length >= 1;
                        },
                        { timeout: 8000 }
                    );
                } catch {
                    /* header có nhưng chưa có mốc — vẫn coi là detail page */
                }
                await delay(800);
                return true;
            }
            await delay(250);
        }
        return isOnHctDetailPage(p);
    };

    const trackNewPage = () => {
        let newPage = null;
        const onTarget = async (target) => {
            if (target.type() === "page") {
                try {
                    const p = await target.page();
                    if (p && p !== page) newPage = p;
                } catch {
                    /* ignore */
                }
            }
        };
        br.on("targetcreated", onTarget);
        return {
            get: () => newPage,
            stop: () => br.off("targetcreated", onTarget),
            wait: async (ms = 4000) => {
                const until = Date.now() + ms;
                while (!newPage && Date.now() < until) await delay(100);
                return newPage;
            },
        };
    };

    // ── Strategy A: Puppeteer click ElementHandle ──
    {
        const tracker = trackNewPage();
        try {
            const handles = await page.$$("a");
            let clicked = false;
            for (const h of handles) {
                const text = await h.evaluate((el) => (el.innerText || "").trim());
                if (text !== code) continue;
                await h.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
                await delay(200);
                await Promise.all([
                    page.waitForNavigation({ waitUntil: "networkidle2", timeout: 12000 }).catch(() => {}),
                    h.click({ delay: 40 }),
                ]);
                clicked = true;
                break;
            }
            if (clicked) {
                const np = await tracker.wait(3500);
                tracker.stop();
                const detailPage = np || page;
                if (await waitForDetail(detailPage, 8000)) {
                    return {
                        detailPage,
                        openedNewTab: !!np,
                        url: detailPage.url(),
                        method: np ? "click-new-tab" : "click-same-tab",
                        linkMeta,
                    };
                }
            } else {
                tracker.stop();
            }
        } catch {
            tracker.stop();
        }
    }

    // ── Strategy B: DOM click trong page.evaluate (kích hoạt onclick ASP.NET) ──
    {
        const tracker = trackNewPage();
        try {
            await page.evaluate((c) => {
                const a = Array.from(document.querySelectorAll("a")).find(
                    (el) => (el.innerText || "").trim() === c
                );
                if (!a) throw new Error("no link");
                a.scrollIntoView({ block: "center" });
                // Dispatch full mouse sequence — một số site không ăn .click() đơn
                const opts = { bubbles: true, cancelable: true, view: window };
                a.dispatchEvent(new MouseEvent("mousedown", opts));
                a.dispatchEvent(new MouseEvent("mouseup", opts));
                a.dispatchEvent(new MouseEvent("click", opts));
                if (typeof a.onclick === "function") a.onclick();
                // Fallback native
                a.click();
            }, code);

            await page.waitForNavigation({ waitUntil: "networkidle2", timeout: 12000 }).catch(() => {});
            const np = await tracker.wait(3500);
            tracker.stop();
            const detailPage = np || page;
            if (await waitForDetail(detailPage, 8000)) {
                return {
                    detailPage,
                    openedNewTab: !!np,
                    url: detailPage.url(),
                    method: np ? "dom-click-new-tab" : "dom-click-same-tab",
                    linkMeta,
                };
            }
        } catch {
            tracker.stop();
        }
    }

    // ── Strategy C: click link trạng thái (送達超商...) cùng hàng ──
    {
        const tracker = trackNewPage();
        try {
            const statusText = await page.evaluate((c) => {
                const links = Array.from(document.querySelectorAll("a")).filter(
                    (el) => (el.innerText || "").trim() === c
                );
                for (const a of links) {
                    let p = a.parentElement;
                    for (let i = 0; i < 5 && p; i++) {
                        const children = Array.from(p.children).filter((x) => x.tagName !== "SCRIPT");
                        if (children.length >= 3) {
                            const st = (children[2]?.innerText || "").trim();
                            const stLink = children[2]?.querySelector?.("a") || children[2];
                            if (stLink && stLink.tagName === "A") {
                                stLink.click();
                                return st;
                            }
                            // Tìm a khác trong row không phải mã
                            const other = p.querySelectorAll("a");
                            for (const o of other) {
                                if ((o.innerText || "").trim() !== c) {
                                    o.click();
                                    return (o.innerText || "").trim();
                                }
                            }
                            return st;
                        }
                        p = p.parentElement;
                    }
                }
                return null;
            }, code);

            if (statusText) {
                await page.waitForNavigation({ waitUntil: "networkidle2", timeout: 12000 }).catch(() => {});
                const np = await tracker.wait(3500);
                tracker.stop();
                const detailPage = np || page;
                if (await waitForDetail(detailPage, 8000)) {
                    return {
                        detailPage,
                        openedNewTab: !!np,
                        url: detailPage.url(),
                        method: `click-status-link(${statusText})`,
                        linkMeta,
                    };
                }
            } else {
                tracker.stop();
            }
        } catch {
            tracker.stop();
        }
    }

    // ── Strategy D: goto trực tiếp SearchGoods với các pattern query phổ biến ──
    const directCandidates = [
        `https://www.hct.com.tw/Search/SearchGoods.aspx?no=${code}`,
        `https://www.hct.com.tw/Search/SearchGoods.aspx?No=${code}`,
        `https://www.hct.com.tw/Search/SearchGoods.aspx?billNo=${code}`,
        `https://www.hct.com.tw/Search/SearchGoods.aspx?pKey=${code}`,
        `https://www.hct.com.tw/Search/SearchGoods.aspx?txtpKey=${code}`,
        `https://www.hct.com.tw/Search/SearchGoods.aspx?ID=${code}`,
        `https://www.hct.com.tw/Search/SearchGoods.aspx?${code}`,
    ];

    // Thêm URL từ onclick/href nếu parse được
    for (const m of linkMeta) {
        const blob = `${m.onclick} ${m.href} ${m.fullHref}`;
        const urlMatch = blob.match(/SearchGoods[^'"\s)]*/i);
        if (urlMatch) {
            let path = urlMatch[0];
            if (!path.startsWith("http")) {
                path = path.startsWith("/")
                    ? `https://www.hct.com.tw${path}`
                    : `https://www.hct.com.tw/Search/${path}`;
            }
            if (!directCandidates.includes(path)) directCandidates.unshift(path);
        }
        // window.open('...')
        const openMatch = blob.match(/open\s*\(\s*['"]([^'"]+)['"]/i);
        if (openMatch?.[1]) {
            let path = openMatch[1];
            if (!path.startsWith("http")) {
                path = new URL(path, "https://www.hct.com.tw/").href;
            }
            if (!directCandidates.includes(path)) directCandidates.unshift(path);
        }
    }

    for (const url of directCandidates) {
        try {
            await page.goto(url, { waitUntil: "networkidle2", timeout: 20000 });
            await delay(1500);
            if (await isOnHctDetailPage(page)) {
                return {
                    detailPage: page,
                    openedNewTab: false,
                    url: page.url(),
                    method: `direct-goto:${url}`,
                    linkMeta,
                };
            }
        } catch {
            /* try next */
        }
    }

    // Khôi phục trang summary nếu bay mất
    if (page.url() !== beforeUrl && !isHctDetailUrl(page.url())) {
        try {
            await page.goto(beforeUrl, { waitUntil: "networkidle2", timeout: 20000 });
        } catch {
            /* ignore */
        }
    }

    throw new Error(
        `Không mở được trang chi tiết SearchGoods cho ${code}. ` +
            `URL hiện tại: ${page.url()}. linkMeta=${JSON.stringify(linkMeta).slice(0, 500)}`
    );
}

/**
 * Parse full timeline trên trang SearchGoods (ảnh chi tiết).
 * UI: mỗi dòng thời gian + trạng thái (送達超商 / 退回處理中 / 配送中...).
 * events[0] = mốc mới nhất.
 *
 * @returns {Promise<Array<{time:string,status:string,raw:string,source:string}>>}
 */
export async function extractHctDetailTimeline(page) {
    // Chờ thêm nếu timeline render chậm
    try {
        await page.waitForFunction(
            () => {
                const t = document.body?.innerText || "";
                return (
                    (t.match(/\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}/g) || [])
                        .length >= 1
                );
            },
            { timeout: 10000 }
        );
        await delay(500);
    } catch {
        /* parse anyway */
    }

    return page.evaluate(() => {
        const events = [];
        const oneDateRe = /(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})/;
        const headerRe =
            /作業時間|貨物狀態|貨物件數|負責營業所|查貨號碼|查貨時間|貨號|NEWS|最後作業時間|查貨號碼/;
        // Cụm DÀI trước — DOM HCT hay chèn space giữa cell ("暫置 營業所保管中")
        const KNOWN_STATUSES = [
            "退回處理中",
            "暫置營業所保管中",
            "暫置營業所",
            "送達超商",
            "順利送達",
            "配送中",
            "轉運中",
            "空運中",
            "已集貨",
            "配達完畢",
            "貨件拒收",
            "客戶不在",
            "查無此人",
            "不在家",
            "攜回營業所",
            "約定再配",
            "退貨完成",
            "拒收",
            "配達",
            "退回",
            "簽收",
            "到店",
            "取件",
            "未取",
            "轉運",
            "集貨",
            "暫置",
        ];
        const statusHints = new RegExp(KNOWN_STATUSES.join("|"));
        const branchOnly =
            /^(中和|北轉|大園|桃園|台北|新竹|台中|高雄|板橋|三重|新莊|土城|樹林|中壢|平鎮|楊梅|湖口|竹北|竹南|苗栗|豐原|彰化|員林|斗六|嘉義|新營|永康|岡山|鳳山|屏東|宜蘭|花蓮|台東|基隆|南港|內湖|士林|信義|中山|中正|文山|萬華)$/;
        const branchStrip =
            /中和|北轉|大園|桃園|台北|新竹|台中|高雄|板橋|三重|新莊|土城|樹林|中壢|平鎮|楊梅|湖口|竹北|竹南|苗栗|豐原|彰化|員林|斗六|嘉義|新營|永康|岡山|鳳山|屏東|宜蘭|花蓮|台東|基隆|南港|內湖|士林|信義|中山|中正|文山|萬華/g;

        const normalizeStatus = (raw) => {
            // Gộp bỏ mọi khoảng trắng/xuống dòng giữa chữ Hán
            // → "暫置 營業所保管中" / "暫置\n營業所保管中" → "暫置營業所保管中"
            let compact = String(raw || "")
                .replace(/\d+\s*件/g, "")
                .replace(/[|｜·•.,，。]/g, " ")
                .replace(/\s+/g, "")
                .trim();
            if (!compact) return "";

            // Bỏ tên chi nhánh dính sau status
            compact = compact.replace(branchStrip, "");

            for (const phrase of KNOWN_STATUSES) {
                if (compact.includes(phrase)) return phrase;
            }

            // Fallback: cụm Hán 2–20 ký tự
            const zh = compact.match(/[\u4e00-\u9fff]{2,20}/);
            return zh ? zh[0] : "";
        };

        const pushEvent = (time, status, raw, source) => {
            const t = (time || "").trim();
            let s = normalizeStatus(status);
            if (!t || !s) return;
            if (headerRe.test(s)) return;
            if (branchOnly.test(s)) return;
            if (/^\d+$/.test(s)) return;
            events.push({
                time: t,
                status: s,
                raw: (raw || "").slice(0, 200),
                source,
            });
        };

        // 1) Table rows / list items
        for (const row of document.querySelectorAll("tr, li")) {
            const text = (row.innerText || "").replace(/\s+/g, " ").trim();
            if (!text || text.length > 300) continue;
            const m = text.match(oneDateRe);
            if (!m) continue;
            if (headerRe.test(text) && !statusHints.test(text)) continue;

            // Ưu tiên cell chứa status
            const cells = Array.from(
                row.querySelectorAll("td, th, a, span, div, p, label")
            )
                .map((c) => (c.innerText || "").replace(/\s+/g, " ").trim())
                .filter(Boolean);

            let status = "";
            for (const c of cells) {
                if (oneDateRe.test(c) && c.length < 22) continue;
                if (/^\d{8,}$/.test(c)) continue;
                if (/^\d+\s*件$/.test(c)) continue;
                if (headerRe.test(c)) continue;
                if (branchOnly.test(c)) continue;
                if (statusHints.test(c) || /[\u4e00-\u9fff]{2,}/.test(c)) {
                    const ns = normalizeStatus(c);
                    if (ns && !branchOnly.test(ns)) {
                        status = ns;
                        if (statusHints.test(c)) break;
                    }
                }
            }
            if (!status) {
                const after = text.slice(text.indexOf(m[0]) + m[0].length).trim();
                status = normalizeStatus(after);
            }
            pushEvent(m[0], status, text, "detail-row");
        }

        // 2) Mọi dòng text body (timeline HCT đôi khi không nằm trong <tr>)
        {
            const body = document.body?.innerText || "";
            const lines = body
                .split(/\n+/)
                .map((l) => l.replace(/\s+/g, " ").trim())
                .filter(Boolean);
            for (const line of lines) {
                if (line.length > 160) continue;
                const m = line.match(oneDateRe);
                if (!m) continue;
                if (headerRe.test(line) && !statusHints.test(line)) continue;
                const after = line.slice(line.indexOf(m[0]) + m[0].length).trim();
                pushEvent(m[0], after, line, "detail-line");
            }
        }

        // 3) Quét toàn body: date + cụm chữ ngay sau
        // (không dùng lookahead tới date kế — body footer có số điện thoại/năm
        //  sẽ làm fail match; normalizeStatus đã gộp space + khớp cụm dài)
        {
            const body = (document.body?.innerText || "").replace(/\s+/g, " ");
            const re =
                /(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})\s*([^\d]{2,60})/g;
            let match;
            while ((match = re.exec(body)) !== null) {
                pushEvent(match[1], match[2], match[0], "detail-body-scan");
            }
        }

        // Dedupe theo time: ưu tiên status dài hơn (暫置營業所保管中 > 暫置)
        const byTime = new Map();
        for (const e of events) {
            const prev = byTime.get(e.time);
            if (
                !prev ||
                (e.status || "").length > (prev.status || "").length ||
                (e.status === prev.status &&
                    (e.raw || "").length > (prev.raw || "").length)
            ) {
                byTime.set(e.time, e);
            }
        }
        const uniq = [...byTime.values()];

        // Sort mới → cũ
        const parseT = (s) => {
            const m = s.match(
                /(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/
            );
            if (!m) return 0;
            return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
        };
        return [...uniq].sort((a, b) => parseT(b.time) - parseT(a.time));
    });
}

/**
 * Luồng đầy đủ: summary page → click mã → timeline chi tiết.
 */
export async function resolveHctFromSummaryPage(page, code, browser = null) {
    const summary = await extractHctSummaryRow(page, code);
    const hasLink = await hasHctCodeLink(page, code);

    // Website báo không có trạng thái — không phải lỗi tool
    const summaryStatus = (summary?.status || "").replace(/\s+/g, "").trim();
    if (
        summaryStatus.includes("查無狀態") ||
        summaryStatus.includes("查無") ||
        summaryStatus.includes("無資料")
    ) {
        const status = summary.status || "查無狀態";
        return {
            ok: true,
            latest: { time: summary?.time || "", status },
            display: summary?.time ? `${status} | ${summary.time}` : status,
            events: [
                {
                    time: summary?.time || "",
                    status,
                    raw: status,
                    source: "summary-not-found",
                },
            ],
            summary,
            detailUrl: null,
            openedNewTab: false,
            detailPage: null,
            method: "summary-not-found",
            linkMeta: [],
            message: "not_found: website báo 查無狀態",
            kind: "not_found",
        };
    }

    if (!hasLink) {
        return {
            ok: false,
            latest: null,
            display: null,
            events: [],
            summary,
            detailUrl: null,
            openedNewTab: false,
            detailPage: null,
            method: null,
            linkMeta: [],
            message: "Không thấy link mã trên trang summary",
        };
    }

    let detailPage = page;
    let openedNewTab = false;
    let detailUrl = null;
    let method = null;
    let linkMeta = [];

    try {
        const opened = await openHctDetailPage(page, code, browser);
        detailPage = opened.detailPage;
        openedNewTab = opened.openedNewTab;
        detailUrl = opened.url;
        method = opened.method;
        linkMeta = opened.linkMeta || [];
    } catch (e) {
        if (summary?.time && summary?.status) {
            return {
                ok: true,
                latest: summary,
                display: `${summary.status} | ${summary.time}`,
                events: [
                    {
                        time: summary.time,
                        status: summary.status,
                        raw: `${summary.status} | ${summary.time}`,
                        source: "summary-fallback",
                    },
                ],
                summary,
                detailUrl: page.url(),
                openedNewTab: false,
                detailPage: null,
                method: null,
                linkMeta: await inspectHctCodeLinks(page, code).catch(() => []),
                message: `Click detail fail, dùng summary (1 event): ${e.message}`,
            };
        }
        return {
            ok: false,
            latest: null,
            display: null,
            events: [],
            summary,
            detailUrl: page.url(),
            openedNewTab: false,
            detailPage: null,
            method: null,
            linkMeta: [],
            message: e.message || String(e),
        };
    }

    // Tab/detail SearchGoods cũng bị popup 跨境電商 đè — PHẢI đóng trước khi parse
    try {
        await detailPage.bringToFront();
    } catch {
        /* ignore */
    }
    await dismissHctPopup(detailPage, { maxRounds: 5 });
    await delay(500);

    let onDetail = await isOnHctDetailPage(detailPage);
    let events = await extractHctDetailTimeline(detailPage);

    // Đã vào SearchGoods mà parse rỗng → đóng popup lần nữa + đợi + parse lại
    if (
        events.length === 0 &&
        (onDetail || /SearchGoods/i.test(detailUrl || ""))
    ) {
        await dismissHctPopup(detailPage, { maxRounds: 4 });
        await delay(1500);
        events = await extractHctDetailTimeline(detailPage);
    }
    if (events.length === 0) {
        await delay(2000);
        await dismissHctPopup(detailPage, { maxRounds: 3 });
        events = await extractHctDetailTimeline(detailPage);
    }

    onDetail = await isOnHctDetailPage(detailPage);

    let bodySnippet = "";
    try {
        bodySnippet = await detailPage.evaluate(() =>
            (document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 900)
        );
    } catch {
        /* ignore */
    }

    // Nếu vẫn trên summary: không tin "full list"
    if (!onDetail && !/SearchGoods/i.test(detailUrl || "")) {
        if (summary?.time && summary?.status) {
            return {
                ok: true,
                latest: summary,
                display: `${summary.status} | ${summary.time}`,
                events: [
                    {
                        time: summary.time,
                        status: summary.status,
                        raw: `${summary.status} | ${summary.time}`,
                        source: "still-on-summary",
                    },
                ],
                summary,
                detailUrl,
                openedNewTab,
                detailPage,
                method,
                linkMeta,
                bodySnippet,
                message: `Vẫn ở trang summary (chưa SearchGoods). method=${method}`,
            };
        }
    }

    // Detail rỗng + summary 查無狀態 → carrier not_found (không phải parse lỗi)
    const sumStEmpty = (summary?.status || "").replace(/\s+/g, "").trim();
    if (
        events.length === 0 &&
        (sumStEmpty.includes("查無狀態") ||
            sumStEmpty.includes("查無") ||
            sumStEmpty.includes("無資料"))
    ) {
        const status = summary.status || "查無狀態";
        return {
            ok: true,
            latest: { time: summary?.time || "", status },
            display: summary?.time ? `${status} | ${summary.time}` : status,
            events: [
                {
                    time: summary?.time || "",
                    status,
                    raw: status,
                    source: "summary-not-found-after-detail",
                },
            ],
            summary,
            detailUrl,
            openedNewTab,
            detailPage,
            method: method || "summary-not-found",
            linkMeta,
            bodySnippet,
            message: "not_found: website báo 查無狀態 (detail rỗng)",
            kind: "not_found",
        };
    }

    if (events.length > 0) {
        const latest = { time: events[0].time, status: events[0].status };
        return {
            ok: true,
            latest,
            display: `${latest.status} | ${latest.time}`,
            events,
            summary,
            detailUrl,
            openedNewTab,
            detailPage,
            method,
            linkMeta,
            bodySnippet,
            message:
                onDetail || /SearchGoods/i.test(detailUrl || "")
                    ? `detail ${events.length} events via ${method}`
                    : `parsed ${events.length} events (onDetail=${onDetail}) via ${method}`,
        };
    }

    if (summary?.time && summary?.status) {
        return {
            ok: true,
            latest: summary,
            display: `${summary.status} | ${summary.time}`,
            events: [
                {
                    time: summary.time,
                    status: summary.status,
                    raw: `${summary.status} | ${summary.time}`,
                    source: "summary-after-empty-detail",
                },
            ],
            summary,
            detailUrl,
            openedNewTab,
            detailPage,
            method,
            linkMeta,
            bodySnippet,
            message: `Detail page không parse được timeline (url=${detailUrl}), dùng summary`,
        };
    }

    return {
        ok: false,
        latest: null,
        display: null,
        events: [],
        summary,
        detailUrl,
        openedNewTab,
        detailPage,
        method,
        linkMeta,
        bodySnippet,
        message: "Vào được detail nhưng không parse event",
    };
}
