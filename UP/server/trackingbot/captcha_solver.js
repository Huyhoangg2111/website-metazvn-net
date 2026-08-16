/**
 * ============================================================
 * CAPTCHA_SOLVER.JS - Module giải captcha dùng chung
 * ============================================================
 * Pipeline: Ảnh gốc → biến thể xử lý → OCR (PSM) → Voting
 *
 * HCT: số tím trên nền xanh lá — profile riêng (tách màu + scale cao).
 */

import fs from "fs";
import path from "path";
import Tesseract from "tesseract.js";
import { Jimp } from "jimp";
import { createLogger } from "./logger.js";

const log = createLogger("CAPTCHA");

const TESS_DEBUG_NUL =
    process.platform === "win32" ? "nul" : "/dev/null";

/**
 * Kiểm tra buffer PNG/JPEG có "nội dung" không (không phải ảnh trắng/đen trơn).
 */
export async function analyzeImageBuffer(imageBuffer) {
    if (!imageBuffer || imageBuffer.length < 50) {
        return { ok: false, reason: "empty-buffer", bytes: imageBuffer?.length || 0 };
    }
    try {
        const image = await Jimp.read(imageBuffer);
        const { width, height, data } = image.bitmap;
        if (width < 10 || height < 8) {
            return { ok: false, reason: "too-small", width, height, bytes: imageBuffer.length };
        }
        let sum = 0;
        let sumSq = 0;
        let n = 0;
        // Sample every 4th pixel
        for (let i = 0; i < data.length; i += 16) {
            const g = (data[i] + data[i + 1] + data[i + 2]) / 3;
            sum += g;
            sumSq += g * g;
            n++;
        }
        const mean = sum / n;
        const variance = sumSq / n - mean * mean;
        const ok = variance > 25 && mean > 5 && mean < 250;
        return {
            ok,
            reason: ok ? "ok" : "low-variance-or-blank",
            width,
            height,
            mean: Math.round(mean),
            variance: Math.round(variance),
            bytes: imageBuffer.length,
        };
    } catch (e) {
        return { ok: false, reason: e.message, bytes: imageBuffer.length };
    }
}

/**
 * Chờ img captcha load xong + có kích thước thật.
 * @param {import('puppeteer').Page|import('puppeteer').Frame} ctx
 * @param {string} selector
 */
export async function waitForCaptchaImage(ctx, selector, timeout = 10000) {
    await ctx.waitForSelector(selector, { visible: true, timeout });
    await ctx.waitForFunction(
        (sel) => {
            const img = document.querySelector(sel);
            return (
                img &&
                img.complete &&
                img.naturalWidth > 5 &&
                img.naturalHeight > 5 &&
                img.offsetWidth > 5 &&
                img.offsetHeight > 5
            );
        },
        { timeout },
        selector
    );
}

/**
 * Fingerprint nhẹ (src + pixel sample) — không chụp full screenshot lặp.
 */
export async function getCaptchaFingerprint(page, selector) {
    try {
        return await page.$eval(selector, (img) => {
            const src = img.getAttribute("src") || img.currentSrc || img.src || "";
            let hash = "";
            try {
                if (img.complete && img.naturalWidth > 0) {
                    const c = document.createElement("canvas");
                    const w = Math.min(img.naturalWidth, 80);
                    const h = Math.min(img.naturalHeight, 40);
                    c.width = w;
                    c.height = h;
                    const ctx = c.getContext("2d");
                    ctx.drawImage(img, 0, 0, w, h);
                    const data = ctx.getImageData(0, 0, w, h).data;
                    let hv = w * h;
                    for (let i = 0; i < data.length; i += 16) {
                        hv = (hv * 33 + data[i] + data[i + 1] + data[i + 2]) >>> 0;
                    }
                    hash = `${w}x${h}:${hv.toString(16)}`;
                }
            } catch {
                hash = "";
            }
            return {
                src,
                hash,
                complete: !!img.complete,
                naturalWidth: img.naturalWidth || 0,
            };
        });
    } catch {
        return { src: "", hash: "", complete: false, naturalWidth: 0 };
    }
}

/**
 * Ép captcha HCT đổi ảnh mới.
 * Click / cache-bust src / chờ fingerprint đổi.
 *
 * @returns {Promise<{changed: boolean, method: string, before: object, after: object}>}
 */
export async function reloadCaptchaImage(page, selector = 'img[name="imgCode1"]', options = {}) {
    const { waitMs = 8000 } = options;
    const before = await getCaptchaFingerprint(page, selector);

    // 1) Click captcha + nút reload gần đó
    try {
        await page.evaluate((sel) => {
            const img = document.querySelector(sel);
            if (!img) return;
            try {
                img.click();
            } catch {
                /* ignore */
            }
            let node = img.parentElement;
            for (let depth = 0; depth < 3 && node; depth++) {
                for (const b of node.querySelectorAll(
                    "a, button, img, input[type=image], span, i"
                )) {
                    if (b === img) continue;
                    const t = (
                        (b.getAttribute("title") || "") +
                        " " +
                        (b.getAttribute("alt") || "") +
                        " " +
                        (b.className || "") +
                        " " +
                        (b.id || "")
                    ).toLowerCase();
                    if (/reload|refresh|renew|驗證|重新|換圖|換一|btnreload|recode/.test(t)) {
                        try {
                            b.click();
                        } catch {
                            /* ignore */
                        }
                    }
                }
                node = node.parentElement;
            }
        }, selector);
    } catch {
        /* ignore */
    }

    // 2) Cache-bust src (HCT BuildCaptcha thường chỉ đổi khi gán lại URL)
    try {
        await page.evaluate((sel) => {
            const img = document.querySelector(sel);
            if (!img) return;
            const raw = img.getAttribute("src") || img.src || "";
            if (!raw || raw.startsWith("data:")) return;
            const ts = String(Date.now()) + Math.random().toString(16).slice(2, 6);
            try {
                const u = new URL(raw, location.href);
                u.searchParams.set("_t", ts);
                u.searchParams.set("t", ts);
                img.removeAttribute("src");
                img.src = u.toString();
            } catch {
                const join = raw.includes("?") ? "&" : "?";
                img.src = `${raw.split("&_t=")[0].split("?_t=")[0]}${join}_t=${ts}`;
            }
        }, selector);
    } catch {
        /* ignore */
    }

    // 3) Chờ load + fingerprint đổi
    const start = Date.now();
    let after = before;
    while (Date.now() - start < waitMs) {
        await new Promise((r) => setTimeout(r, 200));
        try {
            await waitForCaptchaImage(page, selector, 2500);
        } catch {
            continue;
        }
        after = await getCaptchaFingerprint(page, selector);
        if (after.src && before.src && after.src !== before.src) {
            log.debug("Captcha src changed");
            return { changed: true, method: "src-changed", before, after };
        }
        if (after.hash && before.hash && after.hash !== before.hash) {
            log.debug("Captcha pixel hash changed");
            return { changed: true, method: "hash-changed", before, after };
        }
    }

    log.warn(
        `Captcha CHƯA đổi sau reload (cùng ảnh) srcEq=${before.src === after.src} hashEq=${before.hash === after.hash}`
    );
    return { changed: false, method: "unchanged", before, after };
}

/**
 * Chụp captcha chắc chắn: screenshot → validate → canvas → fetch src.
 * @returns {Promise<{buffer: Buffer, method: string, meta: object}>}
 */
export async function captureCaptchaBuffer(page, selector, options = {}) {
    const { timeout = 10000, skipWait = false } = options;
    if (!skipWait) {
        await waitForCaptchaImage(page, selector, timeout);
    } else {
        await waitForCaptchaImage(page, selector, Math.min(timeout, 3000)).catch(
            () => {}
        );
    }

    // A) Element screenshot
    try {
        const el = await page.$(selector);
        if (el) {
            await el.evaluate((node) =>
                node.scrollIntoView({ block: "center", inline: "center" })
            );
            await new Promise((r) => setTimeout(r, 150));
            const buffer = await el.screenshot({ type: "png" });
            const meta = await analyzeImageBuffer(buffer);
            if (meta.ok) {
                return { buffer, method: "element-screenshot", meta };
            }
            log.warn(`Screenshot captcha kém chất lượng: ${JSON.stringify(meta)}`);
        }
    } catch (e) {
        log.debug("element-screenshot fail:", e.message);
    }

    // B) Canvas drawImage (natural size)
    try {
        const dataUrl = await page.$eval(selector, (img) => {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, w, h);
            return canvas.toDataURL("image/png");
        });
        const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
        const buffer = Buffer.from(base64, "base64");
        const meta = await analyzeImageBuffer(buffer);
        if (meta.ok) {
            return { buffer, method: "canvas-drawImage", meta };
        }
        log.warn(`Canvas captcha kém: ${JSON.stringify(meta)}`);
    } catch (e) {
        log.debug("canvas capture fail:", e.message);
    }

    // C) Fetch src (BuildCaptcha.aspx / data URL)
    try {
        const src = await page.$eval(selector, (img) => img.currentSrc || img.src || "");
        if (src.startsWith("data:image")) {
            const base64 = src.split(",")[1];
            const buffer = Buffer.from(base64, "base64");
            const meta = await analyzeImageBuffer(buffer);
            if (meta.ok) return { buffer, method: "data-url", meta };
        } else if (src && !src.startsWith("blob:")) {
            const buffer = await page.evaluate(async (url) => {
                const res = await fetch(url, { credentials: "include", cache: "no-store" });
                if (!res.ok) throw new Error("fetch " + res.status);
                const ab = await res.arrayBuffer();
                return Array.from(new Uint8Array(ab));
            }, src);
            const buf = Buffer.from(buffer);
            const meta = await analyzeImageBuffer(buf);
            if (meta.ok) return { buffer: buf, method: "fetch-src", meta };
            log.warn(`Fetch src captcha kém: ${JSON.stringify(meta)}`);
            // Vẫn trả buffer để OCR thử
            if (buf.length > 100) return { buffer: buf, method: "fetch-src-weak", meta };
        }
    } catch (e) {
        log.debug("fetch-src fail:", e.message);
    }

    // D) Last resort: screenshot dù yếu
    const el = await page.$(selector);
    if (el) {
        const buffer = await el.screenshot({ type: "png" });
        const meta = await analyzeImageBuffer(buffer);
        return { buffer, method: "element-screenshot-fallback", meta };
    }

    throw new Error(`Không capture được captcha: ${selector}`);
}

/**
 * HCT: số tím (R/B cao) trên nền xanh (G cao) → tách kênh tạo ảnh digits đậm.
 */
async function preprocessHctPurpleOnGreen(image, scale) {
    const variants = [];
    const w = image.bitmap.width;
    const scaled = image.clone().resize({
        w: Math.max(w * scale, 200),
        mode: "bicubicInterpolation",
    });

    // H1: (R+B) - G  → digits sáng, nền tối → invert
    {
        const v = scaled.clone();
        v.scan(0, 0, v.bitmap.width, v.bitmap.height, function (x, y, idx) {
            const r = this.bitmap.data[idx];
            const g = this.bitmap.data[idx + 1];
            const b = this.bitmap.data[idx + 2];
            let score = r * 0.55 + b * 0.55 - g * 0.85 + 30;
            score = Math.max(0, Math.min(255, score));
            // digits → đen (tốt cho Tesseract)
            const val = 255 - score;
            this.bitmap.data[idx] = val;
            this.bitmap.data[idx + 1] = val;
            this.bitmap.data[idx + 2] = val;
        });
        variants.push(await v.getBuffer("image/png"));
    }

    // H2: H1 + threshold
    {
        const v = scaled.clone();
        v.scan(0, 0, v.bitmap.width, v.bitmap.height, function (x, y, idx) {
            const r = this.bitmap.data[idx];
            const g = this.bitmap.data[idx + 1];
            const b = this.bitmap.data[idx + 2];
            let score = r * 0.55 + b * 0.55 - g * 0.85 + 30;
            score = Math.max(0, Math.min(255, score));
            const val = score > 70 ? 0 : 255;
            this.bitmap.data[idx] = val;
            this.bitmap.data[idx + 1] = val;
            this.bitmap.data[idx + 2] = val;
        });
        variants.push(await v.getBuffer("image/png"));
    }

    // H3: greyscale + contrast (không invert)
    {
        const v = scaled
            .clone()
            .greyscale()
            .contrast(0.6)
            .normalize();
        variants.push(await v.getBuffer("image/png"));
    }

    // H4: greyscale invert + threshold 140
    {
        const v = scaled.clone().greyscale().invert();
        applyThreshold(v, 140);
        variants.push(await v.getBuffer("image/png"));
    }

    // H5: greyscale invert + threshold 100
    {
        const v = scaled.clone().greyscale().invert();
        applyThreshold(v, 100);
        variants.push(await v.getBuffer("image/png"));
    }

    // H6: scale lớn giữ màu + contrast
    {
        const v = image
            .clone()
            .resize({ w: Math.max(w * (scale + 2), 280), mode: "bicubicInterpolation" })
            .contrast(0.4);
        variants.push(await v.getBuffer("image/png"));
    }

    // H7: blue channel only
    {
        const v = scaled.clone();
        v.scan(0, 0, v.bitmap.width, v.bitmap.height, function (x, y, idx) {
            const b = this.bitmap.data[idx + 2];
            const val = 255 - b;
            this.bitmap.data[idx] = val;
            this.bitmap.data[idx + 1] = val;
            this.bitmap.data[idx + 2] = val;
        });
        applyThreshold(v, 130);
        variants.push(await v.getBuffer("image/png"));
    }

    return variants;
}

/**
 * Tạo biến thể xử lý ảnh captcha
 * @param {Buffer} imageBuffer
 * @param {number} [scale=4]
 * @param {{ profile?: 'default'|'hct' }} [options]
 */
export async function preprocessCaptcha(imageBuffer, scale = 4, options = {}) {
    const profile = options.profile || "default";
    if (!imageBuffer || imageBuffer.length === 0) {
        log.warn("Buffer ảnh rỗng");
        return [];
    }

    try {
        const image = await Jimp.read(imageBuffer);
        if (profile === "hct") {
            return await preprocessHctPurpleOnGreen(image, Math.max(scale, 5));
        }

        const variants = [];
        const w = image.bitmap.width;

        const v1 = image
            .clone()
            .resize({ w: w * scale, mode: "bicubicInterpolation" })
            .greyscale()
            .invert()
            .contrast(0.5)
            .normalize();
        variants.push(await v1.getBuffer("image/png"));

        const v2 = image
            .clone()
            .resize({ w: w * scale, mode: "bicubicInterpolation" })
            .greyscale()
            .invert();
        applyThreshold(v2, 150);
        variants.push(await v2.getBuffer("image/png"));

        const v3 = image
            .clone()
            .resize({ w: w * scale, mode: "bicubicInterpolation" })
            .greyscale()
            .invert();
        applyThreshold(v3, 120);
        variants.push(await v3.getBuffer("image/png"));

        const v4 = image
            .clone()
            .resize({ w: w * (scale + 1), mode: "bicubicInterpolation" })
            .greyscale()
            .invert()
            .blur(1)
            .contrast(0.8);
        variants.push(await v4.getBuffer("image/png"));

        const v5 = image
            .clone()
            .resize({ w: w * scale, mode: "bicubicInterpolation" })
            .greyscale()
            .invert()
            .posterize(3)
            .contrast(0.6);
        variants.push(await v5.getBuffer("image/png"));

        const v6 = image
            .clone()
            .resize({ w: w * scale, mode: "bicubicInterpolation" });
        variants.push(await v6.getBuffer("image/png"));

        return variants;
    } catch (error) {
        log.error("Lỗi xử lý ảnh:", error.message);
        return [];
    }
}

function applyThreshold(jimpImage, threshold) {
    jimpImage.scan(
        0,
        0,
        jimpImage.bitmap.width,
        jimpImage.bitmap.height,
        function (x, y, idx) {
            const gray = this.bitmap.data[idx];
            const val = gray > threshold ? 255 : 0;
            this.bitmap.data[idx] = val;
            this.bitmap.data[idx + 1] = val;
            this.bitmap.data[idx + 2] = val;
        }
    );
}

/**
 * Rút 1 candidate độ dài đúng từ chuỗi digits OCR.
 * Ưu tiên exact length; nếu dài hơn lấy cửa sổ liên tiếp tốt nhất (giữa).
 */
function extractDigitCandidate(rawText, captchaLength) {
    const digits = String(rawText || "").replace(/\D/g, "");
    if (!digits) return null;
    if (digits.length === captchaLength) return digits;
    if (digits.length > captchaLength) {
        // Thường OCR dính thêm 1 số — thử các cửa sổ
        const cands = [];
        for (let i = 0; i <= digits.length - captchaLength; i++) {
            cands.push(digits.slice(i, i + captchaLength));
        }
        return cands;
    }
    // Ngắn hơn: bỏ
    return null;
}

/**
 * Nhận diện captcha bằng OCR + voting
 * @param {Buffer} imageBuffer
 * @param {number} captchaLength
 * @param {object} [options]
 * @param {boolean} [options.verbose]
 * @param {'default'|'hct'} [options.profile]
 * @returns {Promise<string|null>}
 */
export async function recognizeCaptcha(imageBuffer, captchaLength, options = {}) {
    const { verbose = false, profile = "default" } = options;

    const quality = await analyzeImageBuffer(imageBuffer);
    if (!quality.ok) {
        log.warn(`Ảnh captcha nghi ngờ rỗng/blank: ${JSON.stringify(quality)}`);
    }

    const scale = profile === "hct" ? 5 : 4;
    const variants = await preprocessCaptcha(imageBuffer, scale, { profile });
    if (variants.length === 0) return null;

    const results = [];
    const worker = await Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
        logger: () => {},
        errorHandler: () => {},
    });

    try {
        // Tắt spam debug Leptonica (Mean=, Total count=...)
        try {
            await worker.setParameters({
                debug_file: TESS_DEBUG_NUL,
            });
        } catch {
            /* ignore */
        }

        const psmConfigs = [
            { mode: Tesseract.PSM.SINGLE_LINE, name: "L" },
            { mode: Tesseract.PSM.SINGLE_WORD, name: "W" },
            { mode: Tesseract.PSM.SINGLE_BLOCK, name: "B" },
            { mode: Tesseract.PSM.RAW_LINE, name: "R" },
            { mode: Tesseract.PSM.SINGLE_CHAR, name: "C" }, // đôi khi 4 số dính
        ];

        for (let i = 0; i < variants.length; i++) {
            for (const config of psmConfigs) {
                // SINGLE_CHAR ít hữu ích cho cả 4 số — skip trừ profile hct thử thêm
                if (config.name === "C" && profile !== "hct") continue;
                try {
                    await worker.setParameters({
                        tessedit_char_whitelist: "0123456789",
                        tessedit_pageseg_mode: config.mode,
                        preserve_interword_spaces: "0",
                        debug_file: TESS_DEBUG_NUL,
                    });

                    const {
                        data: { text, confidence },
                    } = await worker.recognize(variants[i]);
                    const extracted = extractDigitCandidate(text, captchaLength);
                    if (!extracted) continue;

                    const list = Array.isArray(extracted) ? extracted : [extracted];
                    for (const cleaned of list) {
                        if (cleaned.length !== captchaLength) continue;
                        if (verbose) {
                            log.debug(
                                `V${i + 1}-${config.name}: [${cleaned}] (${(confidence || 0).toFixed(0)}%)`
                            );
                        }
                        results.push({
                            text: cleaned,
                            confidence: confidence || 0,
                        });
                    }
                } catch {
                    // OCR fail 1 variant
                }
            }
        }
    } finally {
        await worker.terminate();
    }

    if (results.length === 0) {
        log.debug(
            `Không đọc được captcha (profile=${profile}, variants=${variants.length}, img=${quality.width}x${quality.height})`
        );
        return null;
    }

    // Voting
    const counts = {};
    results.forEach((r) => {
        counts[r.text] = (counts[r.text] || 0) + 1;
    });

    let best = results[0];
    let maxCount = counts[best.text];

    for (const result of results) {
        const count = counts[result.text];
        if (
            count > maxCount ||
            (count === maxCount && result.confidence > best.confidence)
        ) {
            best = result;
            maxCount = count;
        }
    }

    log.info(
        `Captcha[${profile}]: [${best.text}] (${maxCount}/${results.length} votes, conf=${(best.confidence || 0).toFixed(0)}%)`
    );
    return best.text;
}

/**
 * Lưu ảnh captcha raw + meta OCR để soi tay (đúng/sai OCR).
 * Tên file: <prefix>_ocr-<text|NULL>.png + .json
 *
 * @param {Buffer|null} buffer
 * @param {string} outDir
 * @param {string} filePrefix  vd: "01" hoặc "3409728335_01"
 * @param {object} meta
 * @returns {{ pngPath: string|null, jsonPath: string|null }}
 */
export function saveCaptchaDebug(buffer, outDir, filePrefix, meta = {}) {
    try {
        if (!outDir) return { pngPath: null, jsonPath: null };
        fs.mkdirSync(outDir, { recursive: true });
        const ocrTag = meta.text != null && meta.text !== ""
            ? String(meta.text).replace(/[^\w.-]/g, "")
            : "NULL";
        const base = `${filePrefix}_ocr-${ocrTag}`;
        let pngPath = null;
        if (buffer && buffer.length) {
            pngPath = path.join(outDir, `${base}.png`);
            fs.writeFileSync(pngPath, buffer);
        }
        const jsonPath = path.join(outDir, `${base}.json`);
        fs.writeFileSync(
            jsonPath,
            JSON.stringify(
                {
                    savedAt: new Date().toISOString(),
                    ocr: meta.text ?? null,
                    ...meta,
                    png: pngPath ? path.basename(pngPath) : null,
                },
                null,
                2
            ),
            "utf8"
        );
        log.info(`Đã lưu captcha debug: ${pngPath || jsonPath}`);
        return { pngPath, jsonPath };
    } catch (e) {
        log.warn(`Lưu captcha debug fail: ${e.message}`);
        return { pngPath: null, jsonPath: null };
    }
}

/**
 * Capture + OCR 1 lần cho HCT (tiện production).
 * @param {import('puppeteer').Page} page
 * @param {string} [selector]
 * @param {number} [length=4]
 * @param {{ forceReload?: boolean, previousText?: string|null, dumpDir?: string|null, dumpPrefix?: string }} [options]
 */
export async function solveHctCaptcha(
    page,
    selector = 'img[name="imgCode1"]',
    length = 4,
    options = {}
) {
    const {
        forceReload = false,
        previousText = null,
        dumpDir = null,
        dumpPrefix = "captcha",
    } = options;

    if (forceReload) {
        const rel = await reloadCaptchaImage(page, selector);
        log.info(
            `Reload captcha: changed=${rel.changed} via ${rel.method}`
        );
        // Nếu cache-bust không ăn → caller nên reload page
        if (!rel.changed) {
            return {
                text: null,
                buffer: null,
                method: "reload-failed",
                meta: { reload: rel },
                needPageReload: true,
            };
        }
        await new Promise((r) => setTimeout(r, 300));
    }

    const { buffer, method, meta } = await captureCaptchaBuffer(page, selector);
    log.debug(`HCT captcha capture: ${method}`, meta);
    let text = await recognizeCaptcha(buffer, length, {
        profile: "hct",
        verbose: false,
    });
    let outBuffer = buffer;
    let outMethod = method;
    let outMeta = meta;
    let needPageReload = false;
    let note = "";

    // Trùng OCR lần trước → ảnh có thể chưa đổi → reload bắt buộc 1 lần
    if (text && previousText && text === previousText) {
        log.warn(`OCR trùng lần trước [${text}] → force reload captcha`);
        // Lưu ảnh lần 1 (trùng) để so
        if (dumpDir) {
            saveCaptchaDebug(buffer, dumpDir, `${dumpPrefix}_dup`, {
                text,
                method,
                meta,
                note: "same-as-previous-before-reload",
                previousText,
            });
        }
        const rel = await reloadCaptchaImage(page, selector);
        if (rel.changed) {
            await new Promise((r) => setTimeout(r, 300));
            const second = await captureCaptchaBuffer(page, selector);
            text = await recognizeCaptcha(second.buffer, length, {
                profile: "hct",
                verbose: false,
            });
            outBuffer = second.buffer;
            outMethod = `${method}+reload+${second.method}`;
            outMeta = second.meta;
            note = "after-force-reload-on-dup";
        } else {
            text = null;
            outMethod = "same-ocr-reload-failed";
            outMeta = { ...meta, reload: rel };
            needPageReload = true;
            note = "reload-failed-same-image";
        }
    }

    // Xuất ảnh raw + OCR để soi tay: đúng captcha hay OCR sai
    let dump = { pngPath: null, jsonPath: null };
    if (dumpDir) {
        dump = saveCaptchaDebug(outBuffer, dumpDir, dumpPrefix, {
            text,
            method: outMethod,
            meta: outMeta,
            previousText,
            forceReload,
            needPageReload,
            note,
        });
    }

    return {
        text,
        buffer: outBuffer,
        method: outMethod,
        meta: outMeta,
        needPageReload,
        dump,
    };
}
