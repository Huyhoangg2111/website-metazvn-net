/**
 * ============================================================
 * LOGGER.JS - Module logging thống nhất
 * ============================================================
 */

const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const currentLevel = LOG_LEVELS[process.env.LOG_LEVEL || "info"] ?? 1;

function timestamp() {
    return new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
}

function formatMsg(level, prefix, msg, ...args) {
    const ts = timestamp();
    const parts = [ts, level, prefix, msg, ...args.map(a =>
        typeof a === "object" ? JSON.stringify(a) : String(a)
    )];
    return parts.filter(Boolean).join(" ");
}

/**
 * Tạo logger cho một module cụ thể
 * @param {string} prefix - Tên module (vd: "MAIN", "711", "FAMILY")
 */
export function createLogger(prefix) {
    prefix = `[${prefix}]`;
    return {
        debug(msg, ...args) {
            if (currentLevel <= LOG_LEVELS.debug) {
                console.log(formatMsg("🔍", prefix, msg, ...args));
            }
        },
        info(msg, ...args) {
            if (currentLevel <= LOG_LEVELS.info) {
                console.log(formatMsg("ℹ️", prefix, msg, ...args));
            }
        },
        success(msg, ...args) {
            if (currentLevel <= LOG_LEVELS.info) {
                console.log(formatMsg("✅", prefix, msg, ...args));
            }
        },
        warn(msg, ...args) {
            if (currentLevel <= LOG_LEVELS.warn) {
                console.warn(formatMsg("⚠️", prefix, msg, ...args));
            }
        },
        error(msg, ...args) {
            if (currentLevel <= LOG_LEVELS.error) {
                console.error(formatMsg("❌", prefix, msg, ...args));
            }
        },
        divider(msg = "") {
            if (currentLevel <= LOG_LEVELS.info) {
                console.log(`${"─".repeat(50)}${msg ? ` ${msg}` : ""}`);
            }
        },
    };
}
