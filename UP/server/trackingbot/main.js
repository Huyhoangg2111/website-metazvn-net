/**
 * ============================================================
 * MAIN.JS - Module tra cứu tracking (dùng bởi server.js)
 * ============================================================
 */

import { google } from 'googleapis';
import config from './config.js';
import { killAllBrowsers } from './browser_utils.js';

import * as tracking711 from './tracking_711.js';
import * as trackingFamily from './tracking_family.js';
import * as trackingHtc from './tracking_htc.js';
import * as trackingTcat from './tracking_tcat.js';

// ============================================================
// DỊCH THUẬT STATUS
// ============================================================
function translateStatus(rawStatus, carrier) {
    if (!rawStatus || !rawStatus.includes("|")) return { status: rawStatus, time: "" };

    const [statusZH, time] = rawStatus.split("|").map(s => s.trim());
    let statusVN = statusZH;

    const rules = {
        HCT: [
            [["退回處理中", "退回"], "Hoàn"],
            [["順利送達", "客戶不在"], "Thành công"],
            [["送達超商"], "Tới cửa hàng"],
            [["轉運中"], "Đang di chuyển"],
            [["已集貨"], "Đang gom hàng"],
            [["貨件拒收"], "Khách từ chối"],
            [["暫置營業所", "配送中"], "Đang giao"],
        ],
        "7-11": [
            [["退貨門市", "包裹退往物流中心", "未取退回物流中心"], "Hoàn"],
            [["已完成包裹成功取件", "依據寄件者提供資料，完成宅配"], "Thành công"],
            [["交貨便訂單已成立，尚未至門市寄件", "包裹疑似空袋無內容物，待 với platform xác nhận"], "Tồn"],
            [["包裹配達取件門市", "取件門市"], "Tới cửa hàng"],
            [[{ and: ["包裹已於【", "】物流中心理貨完成"] }, "貨運已取件"], "Đang di chuyển"],
            [[{ and: ["包裹離開【", "】物流中心，前往取件門市"] }], "Đang giao"],
        ],
        TCAT: [
            [["退貨完成"], "Hoàn"],
            [["順利送達"], "Thành công"],
            [["送達超商"], "Tới cửa hàng"],
            [["轉運中"], "Đang di chuyển"],
            [["已集貨"], "Đang gom hàng"],
            [["暫置營業所保管中", "配送中"], "Đang giao"],
        ],
        FAMILY: [
            [["未取退回物流中心"], "Hoàn"],
            [["已完成取件", "已完成寄件"], "Thành công"],
            [["訂單成立未寄件", "訂單失效"], "Tồn"],
            [["貨件配達取件店舖"], "Tới cửa hàng"],
            [["貨件抵達物流中心", "貨件跨區轉運中", "貨件跨倉轉運中", "貨件前往物流中心"], "Đang di chuyển"],
            [["貨件進行配送中", "貨件等待配送中"], "Đang giao"],
        ],
    };

    const carrierRules = rules[carrier];
    if (carrierRules) {
        for (const [keywords, translation] of carrierRules) {
            if (keywords.some(kw => {
                if (typeof kw === 'object' && kw.and) {
                    return kw.and.every(part => statusZH.includes(part));
                }
                return statusZH.includes(kw);
            })) {
                statusVN = translation;
                break;
            }
        }
    }

    if (carrier === "7-11" && statusVN === statusZH) {
        if (statusZH.includes("退回物流中心") && !statusZH.includes("將")) {
            statusVN = "Hoàn";
        } else if (statusZH.includes("包裹已於【") && statusZH.includes("】物流中心理貨完成")) {
            statusVN = "Đang di chuyển";
        } else if (statusZH.includes("貨運已取件")) {
            statusVN = "Đang di chuyển";
        } else if (statusZH.includes("包裹離開【") && statusZH.includes("】物流中心，前往取件門市")) {
            statusVN = "Đang giao";
        } else if (statusZH.includes("包裹已送達")) {
            statusVN = "Đang giao";
        }
    }

    return { status: statusVN, time };
}

// ============================================================
// FORMAT SHEET VALUES (SPLIT DATE & TIME)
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
                case "HCT": return await trackingHtc.track(code);
                case "7-11": return await tracking711.track(code);
                case "TCAT": return await trackingTcat.track(code);
                case "FAMILY": return await trackingFamily.track(code);
            }
        })();

        const result = await Promise.race([trackPromise, timeoutPromise]);
        return result || null;
    } catch (e) {
        return null;
    }
}

// ============================================================
// TRA CỨU 1 SHEET
// ============================================================
async function runSheet({ spreadsheetId, sheetName, credentialsPath, log, signal, onProgress, onCodeResult, maxParallel: mp }) {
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
        return { thanhCong: 0, hoan: 0, khac: 0, ton: 0, khongDuLieu: 0, total: 0 };
    }

    const pendingItems = [];
    let skipped = 0;
    emit(`📊 [${sheetName}] Tổng hàng đọc được: ${rows.length} (từ dòng 2 đến dòng ${rows.length + 1})`);
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const code = row[0] ? String(row[0]).trim() : "";
        const oldStatus = row[7] ? String(row[7]).trim() : "";
        const rowNumber = i + 2;

        if (!code || code === "#N/A" || code === "HUỶ" || code === "0") continue;
        if (oldStatus.includes("Thành công") || oldStatus.includes("Hoàn")) {
            skipped++;
            continue;
        }

        const carrier = detectCarrier(code);
        if (!carrier) continue;

        pendingItems.push({ code, carrier, rowNumber });
    }

    const total = pendingItems.length;
    emit(`📋 [${sheetName}] Quét được ${total} mã cần tra cứu${skipped > 0 ? ` (bỏ qua ${skipped} mã đã xong)` : ""} — ${maxParallel} luồng`);

    if (total === 0) return { thanhCong: 0, hoan: 0, khac: 0, ton: 0, khongDuLieu: 0, total: 0 };

    const stats = { thanhCong: 0, hoan: 0, khac: 0, ton: 0, khongDuLieu: 0, total };
    let nextIndex = 0;
    let processed = 0;

    async function worker() {
        while (true) {
            if (signal && signal.aborted) break;

            const i = nextIndex++;
            if (i >= total) break;

            const item = pendingItems[i];
            const idx = String(i + 1).padStart(String(total).length, "0");

            emit(`🚀 [${sheetName}] [${idx}/${total}] (dòng ${item.rowNumber}): ${item.code} => ${item.carrier}`);

            let rawResult;
            if (signal) {
                const abortPromise = new Promise((_, reject) => {
                    if (signal.aborted) return reject(new Error("ABORTED"));
                    signal.addEventListener("abort", () => reject(new Error("ABORTED")), { once: true });
                });
                try {
                    rawResult = await Promise.race([runTrackingModule(item.carrier, item.code), abortPromise]);
                } catch (e) {
                    if (e.message === "ABORTED") {
                        emit(`⏹ [${sheetName}] Đã dừng tại ${processed}/${total}`);
                        return;
                    }
                    rawResult = null;
                }
            } else {
                rawResult = await runTrackingModule(item.carrier, item.code);
            }

            const runTime = new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
            const targetRange = `${sheetName}!${config.sheets.colWrite}${item.rowNumber}`;

            emit(`   ... [DEBUG] Ghi vào range: ${targetRange} | mã: ${item.code}`);

            if (rawResult === "TỒN") {
                stats.ton++;
                emit(`   📥 Tồn (dòng ${item.rowNumber})`);
                if (onCodeResult) onCodeResult({ code: item.code, status: 'ton', carrier: item.carrier });
                await sheets.spreadsheets.values.update({
                    spreadsheetId, range: targetRange, valueInputOption: "RAW",
                    resource: { values: [formatSheetValues("Tồn", "", runTime)] },
                });
            } else {
                const isSuccess = rawResult && !rawResult.includes("Timeout") && !rawResult.includes("Error");
                if (isSuccess) {
                    const { status, time } = translateStatus(rawResult, item.carrier);
                    if (status === "Thành công") {
                        stats.thanhCong++; emit(`   ✅ ${status} | ${time} (dòng ${item.rowNumber})`);
                        if (onCodeResult) onCodeResult({ code: item.code, status: 'thanhCong', carrier: item.carrier });
                    } else if (status === "Hoàn") {
                        stats.hoan++; emit(`   ... ${status} | ${time} (dòng ${item.rowNumber})`);
                        if (onCodeResult) onCodeResult({ code: item.code, status: 'hoan', carrier: item.carrier });
                    } else if (status === "Tồn") {
                        stats.ton++; emit(`   📥 ${status} | ${time} (dòng ${item.rowNumber})`);
                        if (onCodeResult) onCodeResult({ code: item.code, status: 'ton', carrier: item.carrier });
                    } else {
                        stats.khac++; emit(`   📦 ${status} | ${time} (dòng ${item.rowNumber})`);
                        if (onCodeResult) onCodeResult({ code: item.code, status: 'khac', carrier: item.carrier });
                    }
                    await sheets.spreadsheets.values.update({
                        spreadsheetId, range: targetRange, valueInputOption: "RAW",
                        resource: { values: [formatSheetValues(status, time, runTime)] },
                    });
                } else {
                    if (item.carrier === "HCT" || item.carrier === "TCAT") {
                        stats.ton++;
                        emit(`   📥 Tồn — web không có dữ liệu (dòng ${item.rowNumber})`);
                        if (onCodeResult) onCodeResult({ code: item.code, status: 'ton', carrier: item.carrier });
                        await sheets.spreadsheets.values.update({
                            spreadsheetId, range: targetRange, valueInputOption: "RAW",
                            resource: { values: [formatSheetValues("Tồn", "", runTime)] },
                        });
                    } else {
                        stats.khongDuLieu++;
                        emit(`   ❌ Lỗi (dòng ${item.rowNumber})`);
                        if (onCodeResult) onCodeResult({ code: item.code, status: 'loi', carrier: item.carrier });
                        await sheets.spreadsheets.values.update({
                            spreadsheetId, range: targetRange, valueInputOption: "RAW",
                            resource: { values: [formatSheetValues("Lỗi", "", runTime)] },
                        });
                    }
                }
            }

            processed++;
            if (onProgress) {
                onProgress({ current: processed, total, stats: { ...stats } });
            }
        }
    }

    const workers = [];
    for (let w = 0; w < Math.min(maxParallel, total); w++) {
        workers.push(worker());
    }
    await Promise.all(workers);

    emit(`🏁 [${sheetName}] Xong: ✅ ${stats.thanhCong} thành công  ... ${stats.hoan} hoàn  📦 ${stats.khac} khác  📥 ${stats.ton} tồn  ❌ ${stats.khongDuLieu} lỗi`);
    return stats;
}

// ============================================================
// TRA CỨU 1 MÃ CHỈ ĐỊNH
// ============================================================
async function lookupCode({ spreadsheetId, sheetName, code, credentialsPath, log }) {
    const emit = log || console.log;
    code = String(code).trim();

    const carrier = detectCarrier(code);
    if (!carrier) {
        emit(`⚠️ Mã "${code}" không đúng định dạng của bất kỳ hãng nào`);
        return null;
    }

    emit(`📡 Đang tra cứu ${carrier}: ${code}...`);
    const rawResult = await runTrackingModule(carrier, code);

    if (rawResult === "TỒN") {
        emit(`📥 Kết quả: Tồn (chưa có dữ liệu quét)`);
        return { status: "Tồn", time: "" };
    }

    if (!rawResult || rawResult.includes("Timeout") || rawResult.includes("Error")) {
        emit(`❌ Không tra cứu được mã ${code} — lỗi tra cứu`);
        return null;
    }

    const { status, time } = translateStatus(rawResult, carrier);
    const runTime = new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

    if (status === "Thành công") {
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
        const res = await sheets.spreadsheets.values.get({ spreadsheetId, range: rangeRead });
        const rows = res.data.values || [];

        let found = false;
        for (let i = 0; i < rows.length; i++) {
            const rowCode = rows[i][0] ? String(rows[i][0]).trim() : "";
            if (rowCode === code) {
                const rowNumber = i + 2;
                found = true;
                emit(`📍 Tìm thấy mã ${code} tại dòng ${rowNumber} trong bảng [${sheetName}]`);

                const targetRange = `${sheetName}!${config.sheets.colWrite}${rowNumber}`;
                await sheets.spreadsheets.values.update({
                    spreadsheetId,
                    range: targetRange,
                    valueInputOption: "RAW",
                    resource: { values: [formatSheetValues(status, time, runTime)] },
                });
                emit(`📝 Đã cập nhật trạng thái "${status}" vào dòng ${rowNumber} (cột W,X,Y,Z)`);
                break;
            }
        }

        if (!found) {
            emit(`⚠️ Không tìm thấy mã ${code} trong bảng [${sheetName}] — chỉ tra cứu, không ghi vào sheet`);
        }
    } catch (e) {
        emit(`❌ Lỗi khi truy cập sheet: ${e.message}`);
    }

    return { status, time };
}

// ============================================================
// TRA CỨU NHIỀU MÃ TRÊN TẤT CẢ SHEETS
// ============================================================
async function lookupCodes({ codes, sheets: sheetList, credentialsPath, log, maxParallel: mp }) {
    const emit = log || console.log;
    const total = codes.length;
    const maxParallel = mp || config.concurrency.maxParallel || 3;

    emit(`⚡ Chạy đa luồng (${maxParallel} luồng)...`);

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
            emit(`❌ Không đọc được sheet [${s.label || s.sheetName}]: ${e.message}`);
            sheetDataMap.push({ ...s, rows: [] });
        }
    }

    const stats = { thanhCong: 0, hoan: 0, khac: 0, ton: 0, khongDuLieu: 0, total };
    let nextIndex = 0;

    async function worker() {
        while (true) {
            const ci = nextIndex++;
            if (ci >= codes.length) break;

            const code = codes[ci];
            const idx = String(ci + 1).padStart(String(total).length, "0");

            const carrier = detectCarrier(code);
            if (!carrier) {
                emit(`⚠️ [${idx}/${total}] Mã "${code}" không đúng định dạng`);
                stats.khongDuLieu++;
                continue;
            }

            emit(`🚀 [${idx}/${total}] Tra cứu ${carrier}: ${code}...`);
            const rawResult = await runTrackingModule(carrier, code);
            const runTime = new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

            if (rawResult === "TỒN") {
                stats.ton++;
                emit(`   📥 [${idx}/${total}] Tồn — chưa có dữ liệu quét`);
                let found = false;
                for (const sd of sheetDataMap) {
                    for (let i = 0; i < sd.rows.length; i++) {
                        const rowCode = sd.rows[i][0] ? String(sd.rows[i][0]).trim() : "";
                        if (rowCode === code) {
                            const rowNumber = i + 2;
                            const displayName = sd.label || sd.sheetName;
                            const targetRange = `${sd.sheetName}!${config.sheets.colWrite}${rowNumber}`;
                            await sheetsApi.spreadsheets.values.update({
                                spreadsheetId: sd.spreadsheetId,
                                range: targetRange,
                                valueInputOption: "RAW",
                                resource: { values: [formatSheetValues("Tồn", "", runTime)] },
                            });
                            emit(`   📍 [${idx}/${total}] Tìm thấy tại [${displayName}] dòng ${rowNumber} — đã cập nhật "Tồn"`);
                            found = true;
                            break;
                        }
                    }
                    if (found) break;
                }
                if (!found) {
                    emit(`   ℹ️ [${idx}/${total}] Mã ${code} không có trên bảng nào — chỉ tra cứu, không ghi`);
                }
                continue;
            }

            const isSuccess = rawResult && !rawResult.includes("Timeout") && !rawResult.includes("Error");

            if (isSuccess) {
                const { status, time } = translateStatus(rawResult, carrier);

                if (status === "Thành công") {
                    stats.thanhCong++;
                    emit(`   ✅ [${idx}/${total}] ${status} | ${time}`);
                } else if (status === "Hoàn") {
                    stats.hoan++;
                    emit(`   ... [${idx}/${total}] ${status} | ${time}`);
                } else {
                    stats.khac++;
                    emit(`   📦 [${idx}/${total}] ${status} | ${time}`);
                }

                let found = false;
                for (const sd of sheetDataMap) {
                    for (let i = 0; i < sd.rows.length; i++) {
                        const rowCode = sd.rows[i][0] ? String(sd.rows[i][0]).trim() : "";
                        if (rowCode === code) {
                            const rowNumber = i + 2;
                            const displayName = sd.label || sd.sheetName;
                            const targetRange = `${sd.sheetName}!${config.sheets.colWrite}${rowNumber}`;
                            await sheetsApi.spreadsheets.values.update({
                                spreadsheetId: sd.spreadsheetId,
                                range: targetRange,
                                valueInputOption: "RAW",
                                resource: { values: [formatSheetValues(status, time, runTime)] },
                            });
                            emit(`   📍 [${idx}/${total}] Tìm thấy tại [${displayName}] dòng ${rowNumber} — đã cập nhật "${status}"`);
                            found = true;
                            break;
                        }
                    }
                    if (found) break;
                }
                if (!found) {
                    emit(`   ℹ️ [${idx}/${total}] Mã ${code} không có trên bảng nào — chỉ tra cứu, không ghi`);
                }
            } else {
                if (carrier === "HCT" || carrier === "TCAT") {
                    stats.ton++;
                    emit(`   📥 [${idx}/${total}] Tồn — web không có dữ liệu`);
                } else {
                    stats.khongDuLieu++;
                    emit(`   ❌ [${idx}/${total}] Lỗi`);
                }
            }
        }
    }

    const workers = [];
    for (let w = 0; w < Math.min(maxParallel, codes.length); w++) {
        workers.push(worker());
    }
    await Promise.all(workers);

    emit(`\n🏁 Hoàn tất tra cứu ${total} mã: ✅ ${stats.thanhCong} thành công  ... ${stats.hoan} hoàn  📦 ${stats.khac} khác  📥 ${stats.ton} tồn  ❌ ${stats.khongDuLieu} lỗi`);
    return stats;
}

export { runSheet, lookupCode, lookupCodes, detectCarrier, translateStatus, killAllBrowsers };
