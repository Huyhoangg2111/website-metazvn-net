/**
 * ============================================================
 * MAIN.JS - Module tra cứu tracking (dùng bởi server.js)
 * ============================================================
 * Vận hành mới:
 *   1. Đọc sheet / list mã cần tra
 *   2. Lọc & gom theo hãng: HCT → FAMILY → 7-11 → TCAT
 *   3. Tra hết cả batch 1 hãng rồi mới sang hãng tiếp
 *      (HCT sequential để reuse captcha session)
 * ============================================================
 */

import { google } from "googleapis";
import config from "./config.js";
import { killAllBrowsers as killBrowsersRaw } from "./browser_utils.js";

import * as tracking711 from "./tracking_711.js";
import * as trackingFamily from "./tracking_family.js";
import * as trackingHtc from "./tracking_htc.js";
import * as trackingTcat from "./tracking_tcat.js";

/** Thứ tự tra cứu theo loại mã (xong hãng này mới sang hãng khác) */
const CARRIER_ORDER = ["HCT", "FAMILY", "7-11", "TCAT"];

/** Dừng bot: kill Chrome + reset session HCT (captcha reuse) */
async function killAllBrowsers() {
    try {
        if (trackingHtc.resetHctSession) await trackingHct.resetHctSession();
    } catch {
        /* ignore */
    }
    return killBrowsersRaw();
}

/** Kết thúc 1 hãng: dọn browser/session trước khi sang hãng khác */
async function cleanupAfterCarrier(carrier, emit) {
    try {
        if (carrier === "HCT" && trackingHtc.resetHctSession) {
            await trackingHct.resetHctSession();
        }
        // Dọn Chrome còn sót (711/Family tự mở browser từng mã)
        await killBrowsersRaw();
        if (emit) emit(`   🧹 Đã dọn session/browser sau batch ${carrier}`);
    } catch (e) {
        if (emit) emit(`   ⚠️ Cleanup ${carrier}: ${e.message}`);
    }
}

// ============================================================
// DỊCH THUẬT STATUS
// ============================================================
function translateStatus(rawStatus, carrier) {
    if (!rawStatus || !rawStatus.includes("|"))
        return { status: rawStatus, time: "" };

    const [statusZH, time] = rawStatus.split("|").map((s) => s.trim());
    let statusVN = statusZH;

    const rules = {
        // HCT — map theo bảng sheet
        // vận chuyển | gom hàng | Đang giao | Đã nhận | Hoàn | tồn | tới cửa hàng
        HCT: [
            // Hoàn
            [["退回處理中"], "Hoàn"],
            // tồn
            [["查無狀態"], "tồn"],
            // tới cửa hàng
            [["送達超商"], "tới cửa hàng"],
            // Đã nhận
            [["順利送達"], "Đã nhận"],
            // gom hàng
            [["已集貨"], "gom hàng"],
            // Đang giao
            [
                [
                    "配送中",
                    "暫置營業所保管中",
                    "暫置營業所",
                    "攜回營業所",
                    "查無此人",
                    "客戶不在",
                ],
                "Đang giao",
            ],
            // vận chuyển
            [["轉運中", "空運中"], "vận chuyển"],
        ],
        // 7-11
        "7-11": [
            [["23:59", "23：59", "後將退回物流中心"], "Hoàn sau 23:59"],
            [["已完成包裹成功取件"], "Đã nhận"],
            [["包裹配達取件門市"], "tới cửa hàng"],
            [["包裹退往物流中心"], "Hoàn"],
            [
                [
                    "即將前往退貨門市",
                    "將配至指定退貨門市",
                    "配達指定退貨門市",
                    "前往指定退貨門市",
                    "指定退貨門市",
                    "退貨門市",
                    "交貨便訂單已成立，尚未至門市寄件",
                    "尚未至門市寄件",
                ],
                "tồn",
            ],
            [["貨運已取件", "包裹將送往物流中心"], "gom hàng"],
            [
                [
                    "進行理貨轉運中",
                    "即將前往取件門市",
                    "前往取件門市",
                    "寄件門市已收件",
                    "異常處理中",
                    "配送異常",
                    "待與平台確認",
                    "將與平台確認",
                    "物流中心理貨完成",
                    "包裹已送達",
                    "包裹已於",
                    "包裹離開",
                ],
                "vận chuyển",
            ],
        ],
        // TCAT
        TCAT: [
            [["退貨完成", "客樂得貨物退回中"], "Hoàn"],
            [["順利送達"], "Đã nhận"],
            [["已集貨"], "gom hàng"],
            [["暫置營業所保管中", "配送中", "不在家"], "Đang giao"],
            [["轉運中", "空運中"], "vận chuyển"],
        ],
        // FAMILY
        FAMILY: [
            [
                ["未取退回物流中心", "貨件已退回物流中心", "即將退回寄件店"],
                "Hoàn",
            ],
            [["已完成取件"], "Đã nhận"],
            [["貨件配達取件店舖", "貨件配送取件店舖"], "tới cửa hàng"],
            // tồn — không có đơn / chưa gửi (ảnh: 查無訂單資料)
            [
                [
                    "查無訂單資料",
                    "查無訂單",
                    "查無資料",
                    "訂單成立未寄件",
                    "訂單失效",
                ],
                "tồn",
            ],
            [["貨件等待配送中", "貨件進行配送中"], "Đang giao"],
            [
                [
                    "貨件前往物流中心",
                    "已完成寄件",
                    "貨件抵達物流中心",
                    "物流中心理貨中",
                    "貨件已完成理貨",
                    "貨件跨區轉運中",
                ],
                "vận chuyển",
            ],
        ],
    };

    const carrierRules = rules[carrier];
    if (carrierRules) {
        for (const [keywords, translation] of carrierRules) {
            if (
                keywords.some((kw) => {
                    if (typeof kw === "object" && kw.and) {
                        return kw.and.every((part) => statusZH.includes(part));
                    }
                    return statusZH.includes(kw);
                })
            ) {
                statusVN = translation;
                break;
            }
        }
    }

    return { status: statusVN, time };
}

// ============================================================
// FORMAT SHEET VALUES
// ============================================================
function formatSheetValues(status, timeRaw, runTime) {
    let datePart = "";
    let timePart = "";
    if (timeRaw) {
        const parts = timeRaw.trim().split(/\s+/);
        if (parts.length >= 2) {
            datePart = parts[0];
            timePart = parts.slice(1).join(" ");
        } else {
            datePart = timeRaw;
        }
    }
    return [status, datePart, timePart, runTime];
}

// ============================================================
// PHÁT HIỆN HÃNG
// ============================================================
function detectCarrier(code) {
    code = String(code).trim();
    if (/^\d{10}$/.test(code)) return "HCT";
    if (/^[A-Z]\d{11}$/.test(code)) return "7-11";
    if (/^\d{12}$/.test(code)) return "TCAT";
    if (/^\d{11}$/.test(code)) return "FAMILY";
    return null;
}

/**
 * Gom list item {code, carrier, ...} theo thứ tự CARRIER_ORDER.
 * @returns {{ carrier: string, items: object[] }[]}
 */
function groupByCarrier(items) {
    const map = new Map();
    for (const c of CARRIER_ORDER) map.set(c, []);
    for (const item of items) {
        if (!item?.carrier || !map.has(item.carrier)) continue;
        map.get(item.carrier).push(item);
    }
    const groups = [];
    for (const carrier of CARRIER_ORDER) {
        const list = map.get(carrier);
        if (list.length) groups.push({ carrier, items: list });
    }
    return groups;
}

/** Parallelism trong 1 batch hãng: HCT = 1 (reuse captcha), còn lại theo config */
function parallelismForCarrier(carrier, maxParallel) {
    if (carrier === "HCT") return 1;
    return Math.max(1, maxParallel || 1);
}

// ============================================================
// GỌI TRACKING MODULE
// ============================================================
async function runTrackingModule(carrier, code) {
    try {
        const TIMEOUT_MS = 3 * 60 * 1000;
        const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Timeout")), TIMEOUT_MS)
        );

        const trackPromise = (async () => {
            switch (carrier) {
                case "HCT":
                    return await trackingHtc.track(code);
                case "7-11":
                    return await tracking711.track(code);
                case "TCAT":
                    return await trackingTcat.track(code);
                case "FAMILY":
                    return await trackingFamily.track(code);
                default:
                    return null;
            }
        })();

        const result = await Promise.race([trackPromise, timeoutPromise]);
        return result || null;
    } catch (e) {
        return null;
    }
}

/**
 * Áp rawResult → status/time + cập nhật stats + optional onCodeResult
 * @returns {{ status: string, time: string, kind: string }}
 */
function applyRawResult(rawResult, carrier, stats, onCodeResult, code) {
    const runTime = new Date().toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
    });

    if (rawResult === "TỒN") {
        stats.ton++;
        if (onCodeResult)
            onCodeResult({ code, status: "ton", carrier });
        return { status: "Tồn", time: "", kind: "ton", runTime };
    }

    const isSuccess =
        rawResult &&
        !String(rawResult).includes("Timeout") &&
        !String(rawResult).includes("Error");

    if (isSuccess) {
        const { status, time } = translateStatus(rawResult, carrier);
        if (status === "Thành công" || status === "Đã nhận") {
            stats.thanhCong++;
            if (onCodeResult)
                onCodeResult({ code, status: "thanhCong", carrier });
        } else if (status === "Hoàn") {
            stats.hoan++;
            if (onCodeResult)
                onCodeResult({ code, status: "hoan", carrier });
        } else if (status === "Tồn" || status === "tồn") {
            stats.ton++;
            if (onCodeResult)
                onCodeResult({ code, status: "ton", carrier });
        } else {
            stats.khac++;
            if (onCodeResult)
                onCodeResult({ code, status: "khac", carrier });
        }
        return { status, time, kind: "ok", runTime };
    }

    // Fail
    if (carrier === "HCT" || carrier === "TCAT") {
        stats.ton++;
        if (onCodeResult)
            onCodeResult({ code, status: "ton", carrier });
        return { status: "Tồn", time: "", kind: "ton-fail", runTime };
    }
    stats.khongDuLieu++;
    if (onCodeResult)
        onCodeResult({ code, status: "loi", carrier });
    return { status: "Lỗi", time: "", kind: "error", runTime };
}

/**
 * Chạy tuần tự các batch hãng; trong batch dùng N worker.
 * processOne(item, globalIndex) → Promise
 */
async function runByCarrierBatches({
    items,
    maxParallel,
    signal,
    emit,
    processOne,
}) {
    const groups = groupByCarrier(items);
    if (!groups.length) return;

    const total = items.length;
    let globalDone = 0;

    // Map item → global index 1-based (thứ tự sau khi group)
    let flatIndex = 0;
    const indexedGroups = groups.map((g) => ({
        carrier: g.carrier,
        items: g.items.map((item) => {
            flatIndex++;
            return { item, globalIndex: flatIndex };
        }),
    }));

    emit(
        `📦 Lọc theo hãng (xong hãng mới sang hãng khác): ` +
            groups
                .map((g) => `${g.carrier}=${g.items.length}`)
                .join(" · ")
    );

    for (const group of indexedGroups) {
        if (signal?.aborted) {
            emit("⏹ Đã dừng (abort) trước batch " + group.carrier);
            break;
        }

        const n = group.items.length;
        const par = parallelismForCarrier(group.carrier, maxParallel);
        emit(
            `\n━━━ Bắt đầu batch ${group.carrier}: ${n} mã` +
                (par === 1 ? " (tuần tự / session captcha)" : ` (${par} luồng)`) +
                " ━━━"
        );

        let next = 0;
        async function worker() {
            while (true) {
                if (signal?.aborted) return;
                const i = next++;
                if (i >= group.items.length) return;
                const { item, globalIndex } = group.items[i];
                await processOne(item, globalIndex, total);
                globalDone++;
            }
        }

        const workers = [];
        for (let w = 0; w < Math.min(par, n); w++) {
            workers.push(worker());
        }
        await Promise.all(workers);

        emit(`━━━ Xong batch ${group.carrier} (${n} mã) ━━━`);
        await cleanupAfterCarrier(group.carrier, emit);
    }

    return globalDone;
}

// ============================================================
// TRA CỨU 1 SHEET
// ============================================================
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

    const rangeRead = `${sheetName}!${config.sheets.rangeRead}`;
    const res = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: rangeRead,
    });

    const rows = res.data.values || [];
    if (rows.length === 0) {
        emit(`⚠️ [${sheetName}] Sheet trống!`);
        return {
            thanhCong: 0,
            hoan: 0,
            khac: 0,
            ton: 0,
            khongDuLieu: 0,
            total: 0,
        };
    }

    const pendingItems = [];
    let skipped = 0;
    emit(
        `📊 [${sheetName}] Tổng hàng đọc được: ${rows.length} (từ dòng 2 đến dòng ${rows.length + 1})`
    );
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const code = row[0] ? String(row[0]).trim() : "";
        const oldStatus = row[7] ? String(row[7]).trim() : "";
        const rowNumber = i + 2;

        if (!code || code === "#N/A" || code === "HUỶ" || code === "0")
            continue;
        if (
            oldStatus.includes("Thành công") ||
            oldStatus.includes("Đã nhận") ||
            oldStatus.includes("Hoàn")
        ) {
            skipped++;
            continue;
        }

        const carrier = detectCarrier(code);
        if (!carrier) continue;

        pendingItems.push({ code, carrier, rowNumber });
    }

    const total = pendingItems.length;
    emit(
        `📋 [${sheetName}] Quét được ${total} mã cần tra cứu` +
            (skipped > 0 ? ` (bỏ qua ${skipped} mã đã xong)` : "")
    );

    if (total === 0)
        return {
            thanhCong: 0,
            hoan: 0,
            khac: 0,
            ton: 0,
            khongDuLieu: 0,
            total: 0,
        };

    const stats = {
        thanhCong: 0,
        hoan: 0,
        khac: 0,
        ton: 0,
        khongDuLieu: 0,
        total,
    };
    let processed = 0;

    async function processOne(item, globalIndex, grandTotal) {
        const idx = String(globalIndex).padStart(
            String(grandTotal).length,
            "0"
        );
        emit(
            `🚀 [${sheetName}] [${idx}/${grandTotal}] (dòng ${item.rowNumber}): ${item.code} => ${item.carrier}`
        );

        let rawResult;
        if (signal) {
            const abortPromise = new Promise((_, reject) => {
                if (signal.aborted) return reject(new Error("ABORTED"));
                signal.addEventListener(
                    "abort",
                    () => reject(new Error("ABORTED")),
                    { once: true }
                );
            });
            try {
                rawResult = await Promise.race([
                    runTrackingModule(item.carrier, item.code),
                    abortPromise,
                ]);
            } catch (e) {
                if (e.message === "ABORTED") {
                    emit(
                        `⏹ [${sheetName}] Đã dừng tại ${processed}/${grandTotal}`
                    );
                    throw e;
                }
                rawResult = null;
            }
        } else {
            rawResult = await runTrackingModule(item.carrier, item.code);
        }

        const applied = applyRawResult(
            rawResult,
            item.carrier,
            stats,
            onCodeResult,
            item.code
        );
        const targetRange = `${sheetName}!${config.sheets.colWrite}${item.rowNumber}`;

        if (applied.kind === "ok") {
            emit(
                `   ${applied.status === "Hoàn" ? "..." : applied.status === "Đã nhận" || applied.status === "Thành công" ? "✅" : "📦"} ${applied.status}` +
                    (applied.time ? ` | ${applied.time}` : "") +
                    ` (dòng ${item.rowNumber})`
            );
        } else if (applied.kind === "ton" || applied.kind === "ton-fail") {
            emit(
                `   📥 ${applied.status}${applied.kind === "ton-fail" ? " — web không có dữ liệu" : ""} (dòng ${item.rowNumber})`
            );
        } else {
            emit(`   ❌ Lỗi (dòng ${item.rowNumber})`);
        }

        await sheets.spreadsheets.values.update({
            spreadsheetId,
            range: targetRange,
            valueInputOption: "RAW",
            resource: {
                values: [
                    formatSheetValues(
                        applied.status,
                        applied.time,
                        applied.runTime
                    ),
                ],
            },
        });

        processed++;
        if (onProgress) {
            onProgress({
                current: processed,
                total: grandTotal,
                stats: { ...stats },
            });
        }
    }

    try {
        await runByCarrierBatches({
            items: pendingItems,
            maxParallel,
            signal,
            emit: (m) => emit(m),
            processOne,
        });
    } catch (e) {
        if (e.message !== "ABORTED") throw e;
    }

    emit(
        `🏁 [${sheetName}] Xong: ✅ ${stats.thanhCong} thành công  ... ${stats.hoan} hoàn  📦 ${stats.khac} khác  📥 ${stats.ton} tồn  ❌ ${stats.khongDuLieu} lỗi`
    );
    return stats;
}

// ============================================================
// TRA CỨU 1 MÃ CHỈ ĐỊNH
// ============================================================
async function lookupCode({
    spreadsheetId,
    sheetName,
    code,
    credentialsPath,
    log,
}) {
    const emit = log || console.log;
    code = String(code).trim();

    const carrier = detectCarrier(code);
    if (!carrier) {
        emit(`⚠️ Mã "${code}" không đúng định dạng của bất kỳ hãng nào`);
        return null;
    }

    emit(`📡 Đang tra cứu ${carrier}: ${code}...`);
    const rawResult = await runTrackingModule(carrier, code);

    // Dọn session HCT nếu có
    try {
        if (carrier === "HCT" && trackingHtc.resetHctSession)
            await trackingHtc.resetHctSession();
    } catch {
        /* ignore */
    }

    if (rawResult === "TỒN") {
        emit(`📥 Kết quả: Tồn (chưa có dữ liệu quét)`);
        return { status: "Tồn", time: "" };
    }

    if (
        !rawResult ||
        String(rawResult).includes("Timeout") ||
        String(rawResult).includes("Error")
    ) {
        emit(`❌ Không tra cứu được mã ${code} — lỗi tra cứu`);
        return null;
    }

    const { status, time } = translateStatus(rawResult, carrier);
    const runTime = new Date().toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
    });

    if (status === "Thành công" || status === "Đã nhận") {
        emit(`✅ Kết quả: ${status} | ${time}`);
    } else if (status === "Hoàn") {
        emit(`... Kết quả: ${status} | ${time}`);
    } else {
        emit(`📦 Kết quả: ${status} | ${time}`);
    }

    emit(`🔎 Đang tìm mã ${code} trong bảng [${sheetName}]...`);
    try {
        const auth = new google.auth.GoogleAuth({
            keyFile: credentialsPath || config.sheets.credentialsFile,
            scopes: ["https://www.googleapis.com/auth/spreadsheets"],
        });
        const client = await auth.getClient();
        const sheets = google.sheets({ version: "v4", auth: client });

        const rangeRead = `${sheetName}!${config.sheets.rangeRead}`;
        const res = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: rangeRead,
        });
        const rows = res.data.values || [];

        let found = false;
        for (let i = 0; i < rows.length; i++) {
            const rowCode = rows[i][0] ? String(rows[i][0]).trim() : "";
            if (rowCode === code) {
                const rowNumber = i + 2;
                found = true;
                emit(
                    `📍 Tìm thấy mã ${code} tại dòng ${rowNumber} trong bảng [${sheetName}]`
                );

                const targetRange = `${sheetName}!${config.sheets.colWrite}${rowNumber}`;
                await sheets.spreadsheets.values.update({
                    spreadsheetId,
                    range: targetRange,
                    valueInputOption: "RAW",
                    resource: {
                        values: [formatSheetValues(status, time, runTime)],
                    },
                });
                emit(
                    `📝 Đã cập nhật trạng thái "${status}" vào dòng ${rowNumber} (cột W,X,Y,Z)`
                );
                break;
            }
        }

        if (!found) {
            emit(
                `⚠️ Không tìm thấy mã ${code} trong bảng [${sheetName}] — chỉ tra cứu, không ghi vào sheet`
            );
        }
    } catch (e) {
        emit(`❌ Lỗi khi truy cập sheet: ${e.message}`);
    }

    return { status, time };
}

// ============================================================
// TRA CỨU NHIỀU MÃ TRÊN TẤT CẢ SHEETS
// ============================================================
async function lookupCodes({
    codes,
    sheets: sheetList,
    credentialsPath,
    log,
    maxParallel: mp,
}) {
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
            const rangeRead = `${s.sheetName}!${config.sheets.rangeRead}`;
            const res = await sheetsApi.spreadsheets.values.get({
                spreadsheetId: s.spreadsheetId,
                range: rangeRead,
            });
            sheetDataMap.push({ ...s, rows: res.data.values || [] });
        } catch (e) {
            emit(
                `❌ Không đọc được sheet [${s.label || s.sheetName}]: ${e.message}`
            );
            sheetDataMap.push({ ...s, rows: [] });
        }
    }

    // Lọc mã hợp lệ + gán carrier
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

    const total = pendingItems.length;
    const stats = {
        thanhCong: 0,
        hoan: 0,
        khac: 0,
        ton: 0,
        khongDuLieu: invalid,
        total: total + invalid,
    };

    if (!total) {
        emit("⚠️ Không còn mã hợp lệ để tra");
        return stats;
    }

    emit(
        `⚡ Tra theo hãng (HCT → FAMILY → 7-11 → TCAT), xong hãng mới sang hãng khác`
    );

    async function writeToSheets(code, status, time, runTime) {
        let found = false;
        for (const sd of sheetDataMap) {
            for (let i = 0; i < sd.rows.length; i++) {
                const rowCode = sd.rows[i][0]
                    ? String(sd.rows[i][0]).trim()
                    : "";
                if (rowCode === code) {
                    const rowNumber = i + 2;
                    const displayName = sd.label || sd.sheetName;
                    const targetRange = `${sd.sheetName}!${config.sheets.colWrite}${rowNumber}`;
                    await sheetsApi.spreadsheets.values.update({
                        spreadsheetId: sd.spreadsheetId,
                        range: targetRange,
                        valueInputOption: "RAW",
                        resource: {
                            values: [
                                formatSheetValues(status, time, runTime),
                            ],
                        },
                    });
                    emit(
                        `   📍 Tìm thấy tại [${displayName}] dòng ${rowNumber} — đã cập nhật "${status}"`
                    );
                    found = true;
                    break;
                }
            }
            if (found) break;
        }
        if (!found) {
            emit(
                `   ℹ️ Mã ${code} không có trên bảng nào — chỉ tra cứu, không ghi`
            );
        }
    }

    async function processOne(item, globalIndex, grandTotal) {
        const idx = String(globalIndex).padStart(
            String(grandTotal).length,
            "0"
        );
        emit(
            `🚀 [${idx}/${grandTotal}] Tra cứu ${item.carrier}: ${item.code}...`
        );

        const rawResult = await runTrackingModule(item.carrier, item.code);
        const applied = applyRawResult(
            rawResult,
            item.carrier,
            stats,
            null,
            item.code
        );

        if (applied.kind === "ok") {
            const icon =
                applied.status === "Đã nhận" || applied.status === "Thành công"
                    ? "✅"
                    : applied.status === "Hoàn"
                      ? "..."
                      : "📦";
            emit(
                `   ${icon} [${idx}/${grandTotal}] ${applied.status}` +
                    (applied.time ? ` | ${applied.time}` : "")
            );
        } else if (applied.kind === "ton" || applied.kind === "ton-fail") {
            emit(
                `   📥 [${idx}/${grandTotal}] ${applied.status}` +
                    (applied.kind === "ton-fail"
                        ? " — web không có dữ liệu"
                        : " — chưa có dữ liệu quét")
            );
        } else {
            emit(`   ❌ [${idx}/${grandTotal}] Lỗi`);
        }

        await writeToSheets(
            item.code,
            applied.status,
            applied.time,
            applied.runTime
        );
    }

    await runByCarrierBatches({
        items: pendingItems,
        maxParallel,
        signal: null,
        emit,
        processOne,
    });

    emit(
        `\n🏁 Hoàn tất tra cứu ${total} mã: ✅ ${stats.thanhCong} thành công  ... ${stats.hoan} hoàn  📦 ${stats.khac} khác  📥 ${stats.ton} tồn  ❌ ${stats.khongDuLieu} lỗi`
    );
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
