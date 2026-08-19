import test from "node:test";
import assert from "node:assert/strict";
import {
    PICKUP_COMPLETE,
    RETURN_CANONICAL,
    resolveFamilyLatestWithHistory,
} from "./tracking_family_logic.js";

const RETURN_NOT_PICKED = "\u672a\u53d6\u9000\u56de\u7269\u6d41\u4e2d\u5fc3";
const RETURNED_CENTER = "\u8ca8\u4ef6\u5df2\u9000\u56de\u7269\u6d41\u4e2d\u5fc3";
const RETURN_TO_STORE = "\u5373\u5c07\u9000\u56de\u5bc4\u4ef6\u5e97";
const DELIVERING = "\u8ca8\u4ef6\u9032\u884c\u914d\u9001\u4e2d";

test("normal final pickup remains success", () => {
    const result = resolveFamilyLatestWithHistory([
        { status: PICKUP_COMPLETE, time: "2026/08/19 02:53" },
        { status: DELIVERING, time: "2026/08/18 23:23" },
    ]);

    assert.equal(result.status, PICKUP_COMPLETE);
    assert.equal(result.time, "2026/08/19 02:53");
    assert.equal(result.inferredFromHistory, false);
});

test("final pickup after return flow becomes Hoan and keeps final pickup time", () => {
    const result = resolveFamilyLatestWithHistory([
        { status: PICKUP_COMPLETE, time: "2026/08/19 02:53" },
        { status: DELIVERING, time: "2026/08/18 23:23" },
        { status: RETURN_TO_STORE, time: "2026/08/18 10:23" },
        { status: RETURNED_CENTER, time: "2026/08/18 02:50" },
        { status: RETURN_NOT_PICKED, time: "2026/08/17 23:37" },
    ]);

    assert.equal(result.status, RETURN_CANONICAL);
    assert.equal(result.time, "2026/08/19 02:53");
    assert.equal(result.inferredFromHistory, true);
});

test("latest non-pickup event is preserved", () => {
    const result = resolveFamilyLatestWithHistory([
        { status: RETURN_TO_STORE, time: "2026/08/18 10:23" },
        { status: RETURNED_CENTER, time: "2026/08/18 02:50" },
    ]);

    assert.equal(result.status, RETURN_TO_STORE);
    assert.equal(result.inferredFromHistory, false);
});

test("entries are sorted by timestamp instead of DOM order", () => {
    const result = resolveFamilyLatestWithHistory([
        { status: DELIVERING, time: "2026/08/15 20:01" },
        { status: PICKUP_COMPLETE, time: "2026/08/19 02:53" },
    ]);

    assert.equal(result.status, PICKUP_COMPLETE);
    assert.equal(result.time, "2026/08/19 02:53");
});
