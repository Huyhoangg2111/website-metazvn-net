import test from "node:test";
import assert from "node:assert/strict";
import { translateStatus } from "./status_mapper.js";

function expectStatus(carrier, raw, expected) {
    assert.equal(translateStatus(`${raw} | 2026/08/18 08:00`, carrier).status, expected);
}

test("FamilyMart mapping follows approved table", () => {
    for (const s of [
        "貨件前往物流中心",
        "已完成寄件",
        "貨件抵達物流中心",
        "物流中心理貨中",
        "貨件已完成理貨",
        "貨件跨區轉運中",
    ]) expectStatus("FAMILY", s, "vận chuyển");

    for (const s of ["貨件等待配送中", "貨件進行配送中"])
        expectStatus("FAMILY", s, "Đang giao");

    for (const s of ["貨件配達取件店舖", "貨件配送取件店舖"])
        expectStatus("FAMILY", s, "tới cửa hàng");

    expectStatus("FAMILY", "已完成取件", "Thành công");

    for (const s of ["未取退回物流中心", "貨件已退回物流中心", "即將退回寄件店"])
        expectStatus("FAMILY", s, "Hoàn");

    expectStatus("FAMILY", "訂單成立未寄件", "Tồn");
});

test("TCAT mapping follows approved table", () => {
    for (const s of ["轉運中", "空運中"]) expectStatus("TCAT", s, "vận chuyển");
    expectStatus("TCAT", "已集貨", "gom hàng");
    for (const s of ["配送中", "不在家", "暫置營業所保管中"])
        expectStatus("TCAT", s, "Đang giao");
    expectStatus("TCAT", "順利送達", "Thành công");
    for (const s of ["退貨完成", "客樂得貨物退回中"]) expectStatus("TCAT", s, "Hoàn");
});

test("HCT mapping follows approved table", () => {
    expectStatus("HCT", "轉運中", "vận chuyển");
    expectStatus("HCT", "已集貨", "gom hàng");
    for (const s of ["配送中", "暫置營業所", "攜回營業所", "查無此人", "客戶不在"])
        expectStatus("HCT", s, "Đang giao");
    expectStatus("HCT", "順利送達", "Thành công");
    expectStatus("HCT", "退回處理中", "Hoàn");
    expectStatus("HCT", "查無狀態", "Tồn");
    expectStatus("HCT", "送達超商", "tới cửa hàng");
});

test("7-Eleven mapping distinguishes return-flow Tồn from completed Hoàn", () => {
    for (const s of [
        "包裹已送達【北區】物流中心，進行理貨轉運中",
        "包裹已於【北區】物流中心理貨完成，即將前往取件門市",
        "寄件門市已收件",
        "包裹已於【中區】物流中心理貨完成，即將前往取件門市",
        "包裹離開【中區】物流中心，前往取件門市",
        "包裹離開【北區】物流中心，前往取件門市",
        "包裹已於【南區】物流中心理貨完成，即將前往取件門市",
        "包裹離開【南區】物流中心，前往取件門市",
        "包裹異常處理中，待與平台確認",
        "包裹配送異常，將與平台確認",
    ]) expectStatus("7-11", s, "vận chuyển");

    expectStatus("7-11", "貨運已取件，包裹將送往物流中心", "gom hàng");
    expectStatus("7-11", "已完成包裹成功取件", "Thành công");
    expectStatus("7-11", "包裹退往物流中心", "Hoàn");

    for (const s of [
        "包裹已於【北區】物流中心理貨完成，即將前往退貨門市",
        "包裹已送達【北區】物流中心，將配至指定退貨門市",
        "包裹配達指定退貨門市",
        "包裹離開【北區】物流中心，前往指定退貨門市",
        "包裹已送達【中區】物流中心，將配至指定退貨門市",
        "交貨便訂單已成立，尚未至門市寄件",
    ]) expectStatus("7-11", s, "Tồn");

    expectStatus("7-11", "包裹配達取件門市", "tới cửa hàng");
    expectStatus("7-11", "包裹今日23：59後將退回物流中心", "Hoàn sau 23:59");
    expectStatus("7-11", "包裹今日23:59後將退回物流中心", "Hoàn sau 23:59");
});

test("unknown status is not silently assigned to a wrong bucket", () => {
    assert.equal(translateStatus("未知新狀態 | 2026/08/18 08:00", "7-11").status, "未知新狀態");
});
