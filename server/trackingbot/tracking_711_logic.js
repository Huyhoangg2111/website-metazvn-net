// Pure 7-Eleven business logic. ASCII-only source to avoid deployment encoding issues.

const PICKUP_SUCCESS = "\u5df2\u5b8c\u6210\u5305\u88f9\u6210\u529f\u53d6\u4ef6";
const RETURN_CANONICAL = "\u5305\u88f9\u9000\u5f80\u7269\u6d41\u4e2d\u5fc3";

const RETURN_FLOW_MARKERS = [
    "\u9000\u8ca8\u9580\u5e02", // return shop
    "\u6307\u5b9a\u9000\u8ca8\u9580\u5e02", // designated return shop
    "\u5305\u88f9\u9000\u5f80\u7269\u6d41\u4e2d\u5fc3", // parcel returning to logistics center
    "23:59\u5f8c\u5c07\u9000\u56de\u7269\u6d41\u4e2d\u5fc3",
    "23\uff1a59\u5f8c\u5c07\u9000\u56de\u7269\u6d41\u4e2d\u5fc3",
];

function isReturnFlowStatus(status) {
    const value = String(status || "").trim();
    return RETURN_FLOW_MARKERS.some((marker) => value.includes(marker));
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

    // The carrier reuses the same pickup-success text in two different flows:
    // 1) buyer picked up the order => sale success
    // 2) sender picked up a returned parcel at the designated return shop => return
    // If the latest event is pickup-success, inspect older events to determine the flow.
    if (latest.status === PICKUP_SUCCESS) {
        const hadReturnFlowBeforeLatest = sorted
            .slice(1)
            .some((entry) => isReturnFlowStatus(entry.status));

        if (hadReturnFlowBeforeLatest) {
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
    isReturnFlowStatus,
    resolve711LatestWithHistory,
};
