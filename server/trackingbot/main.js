/**
 * ============================================================
 * MAIN.JS - TrackingBot orchestration
 * ============================================================
 * Safety rules:
 *   - Mapping trạng thái nằm tập trung trong status_mapper.js.
 *   - Chỉ ghi "Tồn" do lỗi tra cứu khi website trả not-found rõ ràng.
 *   - Timeout / network / parser / captcha failure => "Lỗi".
 *   - "Hoàn sau 23:59" KHÔNG phải trạng thái kết thúc.
 *   - Giữ thứ tự batch: HCT → FAMILY → 7-11 → TCAT.
 *   - Timeout/abort phải đóng browser của đúng task, không kill browser task khác.
 *   - HCT dùng session singleton nên được serialize toàn process.
 * ============================================================
 */

import { google } from "googleapis";
import config from "./config.js";
import {
    killAllBrowsers as killBrowsersRaw,
    closeBrowser,
} from "./browser_utils.js";
import { translateStatus } from "./status_mapper.js";

import * as tracking711 from "./tracking_711.js";
import * as trackingFamily from "./tracking_family.js";
import * as trackingHtc from "./tracking_htc.js";
import * as trackingTcat from "./tracking_tcat.js";

const CARRIER_ORDER = ["HCT", "FAMILY", "7-11", "TCAT"];
const FINAL_STATUSES = new Set(["Thành công", "Đã nhận", "Hoàn"]);
const TRACKING_TIMEOUT_MS = 3 * 60 * 1000;

let hctQueue = Promise.resolve();
function withHctLock(fn) {
    const run = hctQueue.then(fn, fn);
    hctQueue = run.catch(() => {});
    return run;
}

async function killAllBrowsers() {
    try {
        if (trackingHtc.resetHctSession) await trackingHtc.resetHctSession();
    } catch {
        /* ignore */
    }
    return killBrowsersRaw();
}

async function cleanupAfterCarrier(carrier, emit) {
    if (emit) emit(`   🧹 Kết thúc batch ${carrier} (browser task tự dọn)`);
}

function formatSheetValues(status, timeRaw, runTime) {
    let datePart = "";
    let timePart = "";
    if (timeRaw) {
        const parts = String(timeRaw).trim().split(/\s+/);
        if (parts.length >= 2) {
            datePart = parts[0];
            timePart = parts.slice(1).join(" ");
        } else {
            datePart = String(timeRaw).trim();
        }
    }
    return [status, datePart, timePart, runTime];
}

function detectCarrier(code) {
    code = String(code).trim();
    if (/^\d{10}$/.test(code)) return "HCT";
    if (/^[A-Z]\d{11}$/.test(code)) return "7-11";
    if (/^\d{12}$/.test(code)) return "TCAT";
    if (/^\d{11}$/.test(code)) return "FAMILY";
    return null;
}

function groupByCarrier(items) {
    const map = new Map(CARRIER_ORDER.map((c) => [c, []]));
    for (const item of items) {
        if (item?.carrier && map.has(item.carrier)) map.get(item.carrier).push(item);
    }
    return CARRIER_ORDER
        .map((carrier) => ({ carrier, items: map.get(carrier) }))
        .filter((g) => g.items.length);
}

function parallelismForCarrier(carrier, maxParallel) {
    if (carrier === "HCT") return 1;
    return Math.max(1, maxParallel || 1);
}

function explicitNotFound(rawResult, carrier) {
    const raw = String(rawResult || "").trim();
    if (!raw) return false;
    if (raw === "TỒN") return true;

    const markers = {
        HCT: ["查無狀態", "請檢查您的查貨資料"],
        FAMILY: ["查無訂單資料", "查無訂單", "查無資料"],
        "7-11": ["查無"],
        TCAT: ["查無資料", "查無貨號", "無此貨號", "查無配送資料"],
    };
    return (markers[carrier] || []).some((m) => raw.includes(m));
}

async function stopTrackingTask(carrier, browserRef) {
    if (browserRef) browserRef.cancelled = true;

    if (carrier === "HCT") {
        try {
            if (trackingHtc.resetHctSession) await trackingHtc.resetHctSession();
        } catch {
            /* ignore */
        }
        return;
    }

    const browser = browserRef?.browser;
    if (!browser) return;
    try {
        await closeBrowser(browser);
    } catch {
        /* ignore */
    }
}

async function invokeCarrier(carrier, code, browserRef) {
    switch (carrier) {
        case "HCT":
            return withHctLock(() => trackingHtc.track(code, browserRef));
        case "7-11":
            return tracking711.track(code, browserRef);
        case "TCAT":
            return trackingTcat.track(code, browserRef);
        case "FAMILY":
            return trackingFamily.track(code, browserRef);
        default:
            throw new Error(`Unsupported carrier: ${carrier}`);
    }
}

async function runTrackingModule(carrier, code, signal = null) {
    const browserRef = { browser: null, cancelled: false };
    let timeoutId = null;
    let abortHandler = null;
    let stopped = false;

    const stopOnce = async () => {
        if (stopped) return;
        stopped = true;
        await stopTrackingTask(carrier, browserRef);
    };

    try {
        const racers = [invokeCarrier(carrier, code, browserRef)];

        racers.push(
            new Promise((_, reject) => {
                timeoutId = setTimeout(() => {
                    const err = new Error(`Timeout after ${TRACKING_TIMEOUT_MS}ms`);
                    err.code = "TRACKING_TIMEOUT";
                    reject(err);
                }, TRACKING_TIMEOUT_MS);
            })
        );

        if (signal) {
            racers.push(
                new Promise((_, reject) => {
                    abortHandler = () => {
                        const err = new Error("ABORTED");
                        err.code = "TRACKING_ABORTED";
                        reject(err);
                    };
                    if (signal.aborted) abortHandler();
                    else signal.addEventListener("abort", abortHandler, { once: true });
                })
            );
        }

        const raw = await Promise.race(racers);

        if (explicitNotFound(raw, carrier)) {
            return {
                ok: false,
                kind: "not_found",
                raw: raw || "",
                message: "Website xác nhận không có dữ liệu",
            };
        }
        if (!raw) {
            return {
                ok: false,
                kind: "lookup_failed",
                raw: "",
                message: "Module không trả kết quả",
            };
        }
        return { ok: true, kind: "ok", raw: String(raw), message: "" };
    } catch (e) {
        const aborted = e?.code === "TRACKING_ABORTED" || e?.message === "ABORTED";
        const timedOut =
            e?.code === "TRACKING_TIMEOUT" || /timeout/i.test(e?.message || "");

        if (aborted || timedOut) await stopOnce();
        if (aborted) throw e;

        return {
            ok: false,
            kind: timedOut ? "timeout" : "lookup_failed",
            raw: "",
            message: e?.message || String(e),
        };
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
        if (signal && abortHandler) {
            signal.removeEventListener("abort", abortHandler);
        }
    }
}

function applyTrackingResult(result, carrier, stats, onCodeResult, code) {
    const runTime = new Date().toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
    });

    if (!result?.ok) {
        if (result?.kind === "not_found") {
            stats.ton++;
            if (onCodeResult) onCodeResult({ code, status: "ton", carrier });
            return {
                status: "Tồn",
                time: "",
                kind: "ton",
                reason: result.kind,
                runTime,
            };
        }

        stats.khongDuLieu++;
        if (onCodeResult) onCodeResult({ code, status: "loi", carrier });
        return {
            status: "Lỗi",
            time: "",
            kind: "error",
            reason: result?.kind || "lookup_failed",
            message: result?.message || "",
            runTime,
        };
    }

    const { status, time } = translateStatus(result.raw, carrier);
    if (status === "Thành công" || status === "Đã nhận") {
        stats.thanhCong++;
        if (onCodeResult) onCodeResult({ code, status: "thanhCong", carrier });
    } else if (status === "Hoàn") {
        stats.hoan++;
        if (onCodeResult) onCodeResult({ code, status: "hoan", carrier });
    } else if (status === "Tồn" || status === "tồn") {
        stats.ton++;
        if (onCodeResult) onCodeResult({ code, status: "ton", carrier });
    } else {
        stats.khac++;
        if (onCodeResult) onCodeResult({ code, status: "khac", carrier });
    }

    return { status, time, kind: "ok", reason: "ok", runTime };
}

async function runByCarrierBatches({ items, maxParallel, signal, emit, processOne }) {
    const groups = groupByCarrier(items);
    if (!groups.length) return 0;

    const total = items.length;
    let flatIndex = 0;
    let globalDone = 0;
    const indexedGroups = groups.map((g) => ({
        carrier: g.carrier,
        items: g.items.map((item) => ({ item, globalIndex: ++flatIndex })),
    }));

    emit(
        `📦 Lọc theo hãng (xong hãng mới sang hãng khác): ` +
            groups.map((g) => `${g.carrier}=${g.items.length}`).join(" · ")
    );

    for (const group of indexedGroups) {
        if (signal?.aborted) break;
        const n = group.items.length;
        const par = parallelismForCarrier(group.carrier, maxParallel);
        emit(`\n━━━ Bắt đầu batch ${group.carrier}: ${n} mã${par === 1 ? " (tuần tự / session captcha)" : ` (${par} luồng)`} ━━━`);

        let next = 0;
        async function worker() {
            while (!signal?.aborted) {
                const i = next++;
                if (i >= group.items.length) return;
                const { item, globalIndex } = group.items[i];
                await processOne(item, globalIndex, total);
                globalDone++;
            }
        }

        await Promise.all(
            Array.from({ length: Math.min(par, n) }, () => worker())
        );
        emit(`━━━ Xong batch ${group.carrier} (${n} mã) ━━━`);
        await cleanupAfterCarrier(group.carrier, emit);
    }
    return globalDone;
}

function createStats(total = 0, invalid = 0) {
    return {
        thanhCong: 0,
        hoan: 0,
        khac: 0,
        ton: 0,
        khongDuLieu: invalid,
        total: total + invalid,
    };
}

async function runSheet({
    spreadsheetId,
    sheetName,
    credentialsPath,
    log,
    signal,
    onProgress,
    onCodeResult,
    maxParallel: mp,
}) {
    const emit = log || console.log;
    const maxParallel = mp || config.concurrency.maxParallel || 3;
    const auth = new google.auth.GoogleAuth({
        keyFile: credentialsPath || config.sheets.credentialsFile,
        scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const client = await auth.getClient();
    const sheets = google.sheets({ version: "v4", auth: client });

    const res = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: `${sheetName}!${config.sheets.rangeRead}`,
    });
    const rows = res.data.values || [];
    if (!rows.length) return createStats();

    const pendingItems = [];
    let skipped = 0;
    emit(`📊 [${sheetName}] Tổng hàng đọc được: ${rows.length} (từ dòng 2 đến dòng ${rows.length + 1})`);

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const code = row[0] ? String(row[0]).trim() : "";
        const oldStatus = row[7] ? String(row[7]).trim() : "";
        const rowNumber = i + 2;

        if (!code || code === "#N/A" || code === "HUỶ" || code === "0") continue;
        if (FINAL_STATUSES.has(oldStatus)) {
            skipped++;
            continue;
        }
        const carrier = detectCarrier(code);
        if (!carrier) continue;
        pendingItems.push({ code, carrier, rowNumber });
    }

    emit(`📋 [${sheetName}] Quét được ${pendingItems.length} mã cần tra cứu${skipped ? ` (bỏ qua ${skipped} mã đã xong)` : ""}`);
    if (!pendingItems.length) return createStats();

    const stats = createStats(pendingItems.length);
    let processed = 0;

    async function processOne(item, globalIndex, grandTotal) {
        const idx = String(globalIndex).padStart(String(grandTotal).length, "0");
        emit(`🚀 [${sheetName}] [${idx}/${grandTotal}] (dòng ${item.rowNumber}): ${item.code} => ${item.carrier}`);

        if (signal?.aborted) throw new Error("ABORTED");
        const result = await runTrackingModule(item.carrier, item.code, signal);
        if (signal?.aborted) throw new Error("ABORTED");

        const applied = applyTrackingResult(result, item.carrier, stats, onCodeResult, item.code);
        if (applied.kind === "ok") {
            emit(`   ${applied.status === "Hoàn" ? "↩️" : applied.status === "Thành công" || applied.status === "Đã nhận" ? "✅" : "📦"} ${applied.status}${applied.time ? ` | ${applied.time}` : ""} (dòng ${item.rowNumber})`);
        } else if (applied.kind === "ton") {
            emit(`   📥 Tồn — website xác nhận không có dữ liệu (dòng ${item.rowNumber})`);
        } else {
            emit(`   ❌ Lỗi [${applied.reason}]${applied.message ? `: ${applied.message}` : ""} (dòng ${item.rowNumber})`);
        }

        await sheets.spreadsheets.values.update({
            spreadsheetId,
            range: `${sheetName}!${config.sheets.colWrite}${item.rowNumber}`,
            valueInputOption: "RAW",
            resource: { values: [formatSheetValues(applied.status, applied.time, applied.runTime)] },
        });

        processed++;
        if (onProgress) onProgress({ current: processed, total: grandTotal, stats: { ...stats } });
    }

    try {
        await runByCarrierBatches({ items: pendingItems, maxParallel, signal, emit, processOne });
    } catch (e) {
        if (e.message !== "ABORTED" && e?.code !== "TRACKING_ABORTED") throw e;
    }

    emit(`🏁 [${sheetName}] Xong: ✅ ${stats.thanhCong} thành công  ↩️ ${stats.hoan} hoàn  📦 ${stats.khac} khác  📥 ${stats.ton} tồn  ❌ ${stats.khongDuLieu} lỗi`);
    return stats;
}

async function lookupCode({ spreadsheetId, sheetName, code, credentialsPath, log }) {
    const emit = log || console.log;
    code = String(code).trim();
    const carrier = detectCarrier(code);
    if (!carrier) {
        emit(`⚠️ Mã "${code}" không đúng định dạng của bất kỳ hãng nào`);
        return null;
    }

    emit(`📡 Đang tra cứu ${carrier}: ${code}...`);
    const result = await runTrackingModule(carrier, code);

    try {
        if (carrier === "HCT" && trackingHtc.resetHctSession) await trackingHtc.resetHctSession();
    } catch {
        /* ignore */
    }

    let status;
    let time = "";
    if (!result.ok) {
        if (result.kind === "not_found") {
            status = "Tồn";
            emit(`📥 Kết quả: Tồn (website xác nhận không có dữ liệu)`);
        } else {
            emit(`❌ Không tra cứu được mã ${code} — ${result.kind}${result.message ? `: ${result.message}` : ""}`);
            return null;
        }
    } else {
        ({ status, time } = translateStatus(result.raw, carrier));
        emit(`📦 Kết quả: ${status}${time ? ` | ${time}` : ""}`);
    }

    const runTime = new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

    try {
        const auth = new google.auth.GoogleAuth({
            keyFile: credentialsPath || config.sheets.credentialsFile,
            scopes: ["https://www.googleapis.com/auth/spreadsheets"],
        });
        const client = await auth.getClient();
        const sheets = google.sheets({ version: "v4", auth: client });
        const res = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: `${sheetName}!${config.sheets.rangeRead}`,
        });
        const rows = res.data.values || [];

        for (let i = 0; i < rows.length; i++) {
            const rowCode = rows[i][0] ? String(rows[i][0]).trim() : "";
            if (rowCode !== code) continue;
            const rowNumber = i + 2;
            await sheets.spreadsheets.values.update({
                spreadsheetId,
                range: `${sheetName}!${config.sheets.colWrite}${rowNumber}`,
                valueInputOption: "RAW",
                resource: { values: [formatSheetValues(status, time, runTime)] },
            });
            emit(`📝 Đã cập nhật trạng thái "${status}" vào dòng ${rowNumber}`);
            break;
        }
    } catch (e) {
        emit(`❌ Lỗi khi truy cập sheet: ${e.message}`);
    }

    return { status, time };
}

async function lookupCodes({ codes, sheets: sheetList, credentialsPath, log, maxParallel: mp }) {
    const emit = log || console.log;
    const maxParallel = mp || config.concurrency.maxParallel || 3;
    const auth = new google.auth.GoogleAuth({
        keyFile: credentialsPath || config.sheets.credentialsFile,
        scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const client = await auth.getClient();
    const sheetsApi = google.sheets({ version: "v4", auth: client });

    const sheetDataMap = [];
    for (const s of sheetList) {
        try {
            const res = await sheetsApi.spreadsheets.values.get({
                spreadsheetId: s.spreadsheetId,
                range: `${s.sheetName}!${config.sheets.rangeRead}`,
            });
            sheetDataMap.push({ ...s, rows: res.data.values || [] });
        } catch (e) {
            emit(`❌ Không đọc được sheet [${s.label || s.sheetName}]: ${e.message}`);
            sheetDataMap.push({ ...s, rows: [] });
        }
    }

    const pendingItems = [];
    let invalid = 0;
    for (const raw of codes) {
        const code = String(raw || "").trim();
        if (!code) continue;
        const carrier = detectCarrier(code);
        if (!carrier) {
            invalid++;
            emit(`⚠️ Mã "${code}" không đúng định dạng — bỏ qua`);
            continue;
        }
        pendingItems.push({ code, carrier });
    }

    const stats = createStats(pendingItems.length, invalid);
    if (!pendingItems.length) return stats;

    async function writeToSheets(code, status, time, runTime) {
        for (const sd of sheetDataMap) {
            for (let i = 0; i < sd.rows.length; i++) {
                const rowCode = sd.rows[i][0] ? String(sd.rows[i][0]).trim() : "";
                if (rowCode !== code) continue;
                const rowNumber = i + 2;
                await sheetsApi.spreadsheets.values.update({
                    spreadsheetId: sd.spreadsheetId,
                    range: `${sd.sheetName}!${config.sheets.colWrite}${rowNumber}`,
                    valueInputOption: "RAW",
                    resource: { values: [formatSheetValues(status, time, runTime)] },
                });
                emit(`   📍 [${sd.label || sd.sheetName}] dòng ${rowNumber} — đã cập nhật "${status}"`);
                return true;
            }
        }
        return false;
    }

    async function processOne(item, globalIndex, grandTotal) {
        const idx = String(globalIndex).padStart(String(grandTotal).length, "0");
        emit(`🚀 [${idx}/${grandTotal}] Tra cứu ${item.carrier}: ${item.code}...`);
        const result = await runTrackingModule(item.carrier, item.code);
        const applied = applyTrackingResult(result, item.carrier, stats, null, item.code);

        if (applied.kind === "error") {
            emit(`   ❌ [${idx}/${grandTotal}] Lỗi [${applied.reason}]${applied.message ? `: ${applied.message}` : ""}`);
        } else if (applied.kind === "ton") {
            emit(`   📥 [${idx}/${grandTotal}] Tồn — website xác nhận không có dữ liệu`);
        } else {
            emit(`   📦 [${idx}/${grandTotal}] ${applied.status}${applied.time ? ` | ${applied.time}` : ""}`);
        }

        await writeToSheets(item.code, applied.status, applied.time, applied.runTime);
    }

    await runByCarrierBatches({
        items: pendingItems,
        maxParallel,
        signal: null,
        emit,
        processOne,
    });

    emit(`\n🏁 Hoàn tất tra cứu ${pendingItems.length} mã: ✅ ${stats.thanhCong} thành công  ↩️ ${stats.hoan} hoàn  📦 ${stats.khac} khác  📥 ${stats.ton} tồn  ❌ ${stats.khongDuLieu} lỗi`);
    return stats;
}

export {
    runSheet,
    lookupCode,
    lookupCodes,
    detectCarrier,
    translateStatus,
    killAllBrowsers,
    groupByCarrier,
    CARRIER_ORDER,
};
