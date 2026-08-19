// TrackingBot status mapping.
// ASCII-only source on purpose: carrier texts and Vietnamese outputs are encoded
// with Unicode escapes so deployment encoding cannot corrupt JavaScript syntax.

const REGIONS = ["\u5317\u5340", "\u4e2d\u5340", "\u5357\u5340"];

function forRegions(prefix, suffix) {
    return REGIONS.map((region) => `${prefix}\u3010${region}\u3011${suffix}`);
}

const STATUS_RULES = {
    HCT: [
        { status: "Ho\u00e0n", exact: ["\u9000\u56de\u8655\u7406\u4e2d"] },
        { status: "T\u1ed3n", exact: ["\u67e5\u7121\u72c0\u614b"] },
        { status: "t\u1edbi c\u1eeda h\u00e0ng", exact: ["\u9001\u9054\u8d85\u5546"] },
        { status: "Th\u00e0nh c\u00f4ng", exact: ["\u9806\u5229\u9001\u9054"] },
        { status: "gom h\u00e0ng", exact: ["\u5df2\u96c6\u8ca8"] },
        {
            status: "\u0110ang giao",
            exact: ["\u914d\u9001\u4e2d", "\u66ab\u7f6e\u71df\u696d\u6240", "\u651c\u56de\u71df\u696d\u6240", "\u67e5\u7121\u6b64\u4eba", "\u5ba2\u6236\u4e0d\u5728"],
            contains: ["\u66ab\u7f6e\u71df\u696d\u6240\u4fdd\u7ba1\u4e2d"],
        },
        { status: "v\u1eadn chuy\u1ec3n", exact: ["\u8f49\u904b\u4e2d"] },
    ],

    TCAT: [
        { status: "Ho\u00e0n", exact: ["\u9000\u8ca8\u5b8c\u6210", "\u5ba2\u6a02\u5f97\u8ca8\u7269\u9000\u56de\u4e2d"] },
        { status: "Th\u00e0nh c\u00f4ng", exact: ["\u9806\u5229\u9001\u9054"] },
        { status: "gom h\u00e0ng", exact: ["\u5df2\u96c6\u8ca8"] },
        { status: "\u0110ang giao", exact: ["\u914d\u9001\u4e2d", "\u4e0d\u5728\u5bb6", "\u66ab\u7f6e\u71df\u696d\u6240\u4fdd\u7ba1\u4e2d"] },
        { status: "v\u1eadn chuy\u1ec3n", exact: ["\u8f49\u904b\u4e2d", "\u7a7a\u904b\u4e2d"] },
    ],

    FAMILY: [
        { status: "Ho\u00e0n", exact: ["\u672a\u53d6\u9000\u56de\u7269\u6d41\u4e2d\u5fc3", "\u8ca8\u4ef6\u5df2\u9000\u56de\u7269\u6d41\u4e2d\u5fc3", "\u5373\u5c07\u9000\u56de\u5bc4\u4ef6\u5e97"] },
        { status: "T\u1ed3n", exact: ["\u8a02\u55ae\u6210\u7acb\u672a\u5bc4\u4ef6"] },
        { status: "t\u1edbi c\u1eeda h\u00e0ng", exact: ["\u8ca8\u4ef6\u914d\u9054\u53d6\u4ef6\u5e97\u8216", "\u8ca8\u4ef6\u914d\u9001\u53d6\u4ef6\u5e97\u8216"] },
        { status: "Th\u00e0nh c\u00f4ng", exact: ["\u5df2\u5b8c\u6210\u53d6\u4ef6"] },
        { status: "\u0110ang giao", exact: ["\u8ca8\u4ef6\u7b49\u5f85\u914d\u9001\u4e2d", "\u8ca8\u4ef6\u9032\u884c\u914d\u9001\u4e2d"] },
        {
            status: "v\u1eadn chuy\u1ec3n",
            exact: ["\u8ca8\u4ef6\u524d\u5f80\u7269\u6d41\u4e2d\u5fc3", "\u5df2\u5b8c\u6210\u5bc4\u4ef6", "\u8ca8\u4ef6\u62b5\u9054\u7269\u6d41\u4e2d\u5fc3", "\u7269\u6d41\u4e2d\u5fc3\u7406\u8ca8\u4e2d", "\u8ca8\u4ef6\u5df2\u5b8c\u6210\u7406\u8ca8", "\u8ca8\u4ef6\u8de8\u5340\u8f49\u904b\u4e2d"],
        },
    ],

    "7-11": [
        {
            status: "Ho\u00e0n sau 23:59",
            exact: ["\u5305\u88f9\u4eca\u65e523:59\u5f8c\u5c07\u9000\u56de\u7269\u6d41\u4e2d\u5fc3", "\u5305\u88f9\u4eca\u65e523\uff1a59\u5f8c\u5c07\u9000\u56de\u7269\u6d41\u4e2d\u5fc3"],
        },
        { status: "Th\u00e0nh c\u00f4ng", exact: ["\u5df2\u5b8c\u6210\u5305\u88f9\u6210\u529f\u53d6\u4ef6"] },
        { status: "t\u1edbi c\u1eeda h\u00e0ng", exact: ["\u5305\u88f9\u914d\u9054\u53d6\u4ef6\u9580\u5e02"] },
        { status: "Ho\u00e0n", exact: ["\u5305\u88f9\u9000\u5f80\u7269\u6d41\u4e2d\u5fc3"] },
        {
            status: "T\u1ed3n",
            exact: [
                ...["\u5305\u88f9\u914d\u9054\u6307\u5b9a\u9000\u8ca8\u9580\u5e02", "\u4ea4\u8ca8\u4fbf\u8a02\u55ae\u5df2\u6210\u7acb\uff0c\u5c1a\u672a\u81f3\u9580\u5e02\u5bc4\u4ef6"],
                ...forRegions("\u5305\u88f9\u5df2\u65bc", "\u7269\u6d41\u4e2d\u5fc3\u7406\u8ca8\u5b8c\u6210\uff0c\u5373\u5c07\u524d\u5f80\u9000\u8ca8\u9580\u5e02"),
                ...forRegions("\u5305\u88f9\u5df2\u9001\u9054", "\u7269\u6d41\u4e2d\u5fc3\uff0c\u5c07\u914d\u81f3\u6307\u5b9a\u9000\u8ca8\u9580\u5e02"),
                ...forRegions("\u5305\u88f9\u96e2\u958b", "\u7269\u6d41\u4e2d\u5fc3\uff0c\u524d\u5f80\u6307\u5b9a\u9000\u8ca8\u9580\u5e02"),
            ],
        },
        { status: "gom h\u00e0ng", exact: ["\u8ca8\u904b\u5df2\u53d6\u4ef6\uff0c\u5305\u88f9\u5c07\u9001\u5f80\u7269\u6d41\u4e2d\u5fc3"] },
        {
            status: "v\u1eadn chuy\u1ec3n",
            exact: [
                ...["\u5bc4\u4ef6\u9580\u5e02\u5df2\u6536\u4ef6", "\u5305\u88f9\u7570\u5e38\u8655\u7406\u4e2d\uff0c\u5f85\u8207\u5e73\u53f0\u78ba\u8a8d", "\u5305\u88f9\u914d\u9001\u7570\u5e38\uff0c\u5c07\u8207\u5e73\u53f0\u78ba\u8a8d"],
                ...forRegions("\u5305\u88f9\u5df2\u9001\u9054", "\u7269\u6d41\u4e2d\u5fc3\uff0c\u9032\u884c\u7406\u8ca8\u8f49\u904b\u4e2d"),
                ...forRegions("\u5305\u88f9\u5df2\u65bc", "\u7269\u6d41\u4e2d\u5fc3\u7406\u8ca8\u5b8c\u6210\uff0c\u5373\u5c07\u524d\u5f80\u53d6\u4ef6\u9580\u5e02"),
                ...forRegions("\u5305\u88f9\u96e2\u958b", "\u7269\u6d41\u4e2d\u5fc3\uff0c\u524d\u5f80\u53d6\u4ef6\u9580\u5e02"),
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
