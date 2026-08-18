// Pure 7-Eleven business logic. ASCII-only source to avoid deployment encoding issues.

const PICKUP_SUCCESS = "\u5df2\u5b8c\u6210\u5305\u88f9\u6210\u529f\u53d6\u4ef6";
const RETURN_CANONICAL = "\u5305\u88f9\u9000\u5f80\u7269\u6d41\u4e2d\u5fc3";
const RETURN_WARNING_ASCII = "23:59\u5f8c\u5c07\u9000\u56de\u7269\u6d41\u4e2d\u5fc3";
const RETURN_WARNING_FULLWIDTH = "23\uff1a59\u5f8c\u5c07\u9000\u56de\u7269\u6d41\u4e2d\u5fc3";

// These markers mean the parcel has actually entered the return route.
// The 23:59 warning is intentionally NOT included: it is only a warning.
const ACTUAL_RETURN_FLOW_MARKERS = [
    "\u9000\u8ca8\u9580\u5e02", // return shop
    "\u6307\u5b9a\u9000\u8ca8\u9580\u5e02", // designated return shop
    "\u5305\u88f9\u9000\u5f80\u7269\u6d41\u4e2d\u5fc3", // parcel returning to logistics center
];

function isReturnWarningStatus(status) {
    const value = String(status || "").trim();
    return value.includes(RETURN_WARNING_ASCII) || value.includes(RETURN_WARNING_FULLWIDTH);
}

function isActualReturnFlowStatus(status) {
    const value = String(status || "").trim();
    return ACTUAL_RETURN_FLOW_MARKERS.some((marker) => value.includes(marker));
}

function resolve711LatestWithHistory(entries) {
    const normalized = Array.isArray(entries)
        ? entries
            .map((entry) => ({
                status: String(entry?.status || "").trim(),
                time: String(entry?.time || "").trim(),
            }))
            .filter((entry) => entry.status)
        : [];

    if (!normalized.length) return null;

    const sorted = [...normalized].sort((a, b) => b.time.localeCompare(a.time));
    const latest = sorted[0];

    // The pickup-success text is reused for both buyer pickup and sender pickup
    // of a returned parcel. If a 23:59 warning exists, only events AFTER the
    // most recent warning are allowed to decide whether return really started:
    //
    // warning -> pickup-success                                => buyer success
    // warning -> actual return events -> pickup-success       => return
    //
    // If no warning exists, any actual return event before the final pickup is
    // still enough to classify the final pickup as return completion.
    if (latest.status === PICKUP_SUCCESS) {
        const older = sorted.slice(1);
        const warningIndex = older.findIndex((entry) =>
            isReturnWarningStatus(entry.status)
        );

        const eventsToInspect = warningIndex >= 0
            ? older.slice(0, warningIndex)
            : older;

        const hadActualReturnFlow = eventsToInspect.some((entry) =>
            isActualReturnFlowStatus(entry.status)
        );

        if (hadActualReturnFlow) {
            return {
                status: RETURN_CANONICAL,
                time: latest.time,
                originalLatestStatus: latest.status,
                inferredFromHistory: true,
            };
        }
    }

    return {
        status: latest.status,
        time: latest.time,
        originalLatestStatus: latest.status,
        inferredFromHistory: false,
    };
}

export {
    PICKUP_SUCCESS,
    RETURN_CANONICAL,
    isReturnWarningStatus,
    isActualReturnFlowStatus,
    resolve711LatestWithHistory,
};
