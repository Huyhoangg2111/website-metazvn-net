// Pure FamilyMart business logic. ASCII-only source to avoid deployment encoding issues.

const PICKUP_COMPLETE = "\u5df2\u5b8c\u6210\u53d6\u4ef6";
const RETURN_CANONICAL = "\u8ca8\u4ef6\u5df2\u9000\u56de\u7269\u6d41\u4e2d\u5fc3";

const RETURN_FLOW_STATUSES = [
    "\u672a\u53d6\u9000\u56de\u7269\u6d41\u4e2d\u5fc3", // not picked up, return to logistics center
    "\u8ca8\u4ef6\u5df2\u9000\u56de\u7269\u6d41\u4e2d\u5fc3", // parcel returned to logistics center
    "\u5373\u5c07\u9000\u56de\u5bc4\u4ef6\u5e97", // about to return to sender store
];

function normalizeEntry(entry) {
    return {
        status: String(entry?.status || "").trim(),
        time: String(entry?.time || "").trim(),
    };
}

function isReturnFlowStatus(status) {
    const value = String(status || "").trim();
    return RETURN_FLOW_STATUSES.some((marker) => value.includes(marker));
}

function resolveFamilyLatestWithHistory(entries) {
    const normalized = Array.isArray(entries)
        ? entries.map(normalizeEntry).filter((entry) => entry.status && entry.time)
        : [];

    if (!normalized.length) return null;

    const sorted = [...normalized].sort((a, b) => b.time.localeCompare(a.time));
    const latest = sorted[0];

    // FamilyMart reuses the same pickup-complete text for a normal customer
    // pickup and the final pickup of a returned parcel. If any real return-flow
    // event occurred before the final pickup, classify the business result as
    // return while keeping the final pickup timestamp.
    if (latest.status === PICKUP_COMPLETE) {
        const hadReturnFlow = sorted.slice(1).some((entry) =>
            isReturnFlowStatus(entry.status)
        );

        if (hadReturnFlow) {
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
    PICKUP_COMPLETE,
    RETURN_CANONICAL,
    RETURN_FLOW_STATUSES,
    isReturnFlowStatus,
    resolveFamilyLatestWithHistory,
};
