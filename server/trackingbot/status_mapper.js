// TrackingBot status mapping based on the approved carrier status table.
// Keep this module deterministic: only known carrier phrases are translated.
// Unknown statuses are returned unchanged so a new carrier phrase cannot be
// silently written into the wrong Vietnamese bucket.

const REGION = "(?:北|中|南)區";

const STATUS_RULES = {
    HCT: [
        { status: "Hoàn", exact: ["退回處理中"] },
        { status: "Tồn", exact: ["查無狀態"] },
        { status: "tới cửa hàng", exact: ["送達超商"] },
        { status: "Thành công", exact: ["順利送達"] },
        { status: "gom hàng", exact: ["已集貨"] },
        {
            status: "Đang giao",
            exact: ["配送中", "暫置營業所", "攜回營業所", "查無此人", "客戶不在"],
            contains: ["暫置營業所保管中"],
        },
        { status: "vận chuyển", exact: ["轉運中"] },
    ],

    TCAT: [
        { status: "Hoàn", exact: ["退貨完成", "客樂得貨物退回中"] },
        { status: "Thành công", exact: ["順利送達"] },
        { status: "gom hàng", exact: ["已集貨"] },
        { status: "Đang giao", exact: ["配送中", "不在家", "暫置營業所保管中"] },
        { status: "vận chuyển", exact: ["轉運中", "空運中"] },
    ],

    FAMILY: [
        { status: "Hoàn", exact: ["未取退回物流中心", "貨件已退回物流中心", "即將退回寄件店"] },
        { status: "Tồn", exact: ["訂單成立未寄件"] },
        { status: "Thành công", exact: ["已完成取件"] },
        { status: "Đang giao", exact: ["貨件等待配送中", "貨件進行配送中"] },
        {
            status: "vận chuyển",
            exact: [
                "貨件前往物流中心",
                "已完成寄件",
                "貨件抵達物流中心",
                "物流中心理貨中",
                "貨件已完成理貨",
                "貨件跨區轉運中",
            ],
        },
    ],

    "7-11": [
        {
            status: "Hoàn sau 23:59",
            regex: [new RegExp("^包裹今日23[:：]59後將退回物流中心$")],
        },
        { status: "Thành công", exact: ["已完成包裹成功取件"] },
        { status: "tới cửa hàng", exact: ["包裹配達取件門市"] },
        { status: "Hoàn", exact: ["包裹退往物流中心"] },
        {
            status: "Tồn",
            exact: ["包裹配達指定退貨門市", "交貨便訂單已成立，尚未至門市寄件"],
            regex: [
                new RegExp(`^包裹已於【${REGION}】物流中心理貨完成，即將前往退貨門市$`),
                new RegExp(`^包裹已送達【${REGION}】物流中心，將配至指定退貨門市$`),
                new RegExp(`^包裹離開【${REGION}】物流中心，前往指定退貨門市$`),
            ],
        },
        { status: "gom hàng", exact: ["貨運已取件，包裹將送往物流中心"] },
        {
            status: "vận chuyển",
            exact: [
                "寄件門市已收件",
                "包裹異常處理中，待與平台確認",
                "包裹配送異常，將與平台確認",
            ],
            regex: [
                new RegExp(`^包裹已送達【${REGION}】物流中心，進行理貨轉運中$`),
                new RegExp(`^包裹已於【${REGION}】物流中心理貨完成，即將前往取件門市$`),
                new RegExp(`^包裹離開【${REGION}】物流中心，前往取件門市$`),
            ],
        },
    ],
};

function splitRawStatus(rawStatus) {
    const raw = String(rawStatus ?? "").trim();
    if (!raw) return { statusZH: raw, time: "" };

    const separatorIndex = raw.indexOf("|");
    if (separatorIndex === -1) {
        return { statusZH: raw, time: "" };
    }

    return {
        statusZH: raw.slice(0, separatorIndex).trim(),
        time: raw.slice(separatorIndex + 1).trim(),
    };
}

function matchesRule(statusZH, rule) {
    if (rule.exact?.includes(statusZH)) return true;
    if (rule.contains?.some((text) => statusZH.includes(text))) return true;
    if (rule.regex?.some((pattern) => pattern.test(statusZH))) return true;
    return false;
}

function translateStatus(rawStatus, carrier) {
    const { statusZH, time } = splitRawStatus(rawStatus);
    if (!statusZH) return { status: statusZH, time };

    const rules = STATUS_RULES[carrier] || [];
    const matched = rules.find((rule) => matchesRule(statusZH, rule));

    return {
        status: matched ? matched.status : statusZH,
        time,
    };
}

export { STATUS_RULES, translateStatus };
export default translateStatus;
