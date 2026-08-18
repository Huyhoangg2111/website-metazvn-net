import test from "node:test";
import assert from "node:assert/strict";
import { resolve711LatestWithHistory } from "./tracking_711_logic.js";

const SUCCESS = "\u5df2\u5b8c\u6210\u5305\u88f9\u6210\u529f\u53d6\u4ef6";
const RETURN_CANONICAL = "\u5305\u88f9\u9000\u5f80\u7269\u6d41\u4e2d\u5fc3";
const AT_PICKUP_SHOP = "\u5305\u88f9\u914d\u9054\u53d6\u4ef6\u9580\u5e02";
const AT_RETURN_SHOP = "\u5305\u88f9\u914d\u9054\u6307\u5b9a\u9000\u8ca8\u9580\u5e02";
const RETURN_AFTER_2359 = "\u5305\u88f9\u4eca\u65e523\uff1a59\u5f8c\u5c07\u9000\u56de\u7269\u6d41\u4e2d\u5fc3";
const RETURN_CENTER_SORTED = "\u5305\u88f9\u5df2\u65bc\u3010\u5317\u5340\u3011\u7269\u6d41\u4e2d\u5fc3\u7406\u8ca8\u5b8c\u6210\uff0c\u5373\u5c07\u524d\u5f80\u9000\u8ca8\u9580\u5e02";

test("normal buyer pickup remains success", () => {
    const result = resolve711LatestWithHistory([
        { status: SUCCESS, time: "2026/08/15 17:11" },
        { status: AT_PICKUP_SHOP, time: "2026/08/15 17:01" },
    ]);

    assert.equal(result.status, SUCCESS);
    assert.equal(result.inferredFromHistory, false);
});

test("23:59 warning followed by pickup-success remains buyer success", () => {
    const result = resolve711LatestWithHistory([
        { status: SUCCESS, time: "2026/08/13 00:05" },
        { status: RETURN_AFTER_2359, time: "2026/08/12 08:30" },
        { status: AT_PICKUP_SHOP, time: "2026/08/05 00:38" },
    ]);

    assert.equal(result.status, SUCCESS);
    assert.equal(result.inferredFromHistory, false);
});

test("actual return events after 23:59 warning make final pickup Hoan", () => {
    const result = resolve711LatestWithHistory([
        { status: SUCCESS, time: "2026/08/15 17:11" },
        { status: AT_RETURN_SHOP, time: "2026/08/15 17:01" },
        { status: RETURN_CENTER_SORTED, time: "2026/08/15 09:12" },
        { status: RETURN_CANONICAL, time: "2026/08/14 00:12" },
        { status: RETURN_AFTER_2359, time: "2026/08/12 08:30" },
        { status: AT_PICKUP_SHOP, time: "2026/08/05 00:38" },
    ]);

    assert.equal(result.status, RETURN_CANONICAL);
    assert.equal(result.time, "2026/08/15 17:11");
    assert.equal(result.inferredFromHistory, true);
});

test("old return-like events before the warning do not override buyer success", () => {
    const result = resolve711LatestWithHistory([
        { status: SUCCESS, time: "2026/08/15 17:11" },
        { status: RETURN_AFTER_2359, time: "2026/08/15 08:30" },
        { status: AT_RETURN_SHOP, time: "2026/08/14 17:01" },
        { status: AT_PICKUP_SHOP, time: "2026/08/13 00:38" },
    ]);

    assert.equal(result.status, SUCCESS);
    assert.equal(result.inferredFromHistory, false);
});

test("non-success latest event is left unchanged", () => {
    const result = resolve711LatestWithHistory([
        { status: AT_RETURN_SHOP, time: "2026/08/15 17:01" },
        { status: RETURN_CANONICAL, time: "2026/08/14 00:12" },
    ]);

    assert.equal(result.status, AT_RETURN_SHOP);
    assert.equal(result.inferredFromHistory, false);
});
