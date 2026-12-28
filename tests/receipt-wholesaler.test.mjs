import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changeReceiptBatch,
  wholesalerChangeBody,
} from "../src/receiptWholesaler.ts";

const rows = ["1", "2", "3"].map((id) => ({
  id,
  pharmacyId: "12",
  wholesalerId: "4",
}));
test("사유는 선택이며 약국을 지정할 권한이 있는 경우에만 약국 ID를 보낸다", () => {
  assert.deepEqual(wholesalerChangeBody(rows[0], "5", "  ", false), {
    wholesalerId: 5,
    reason: "사유 미입력",
  });
  assert.deepEqual(wholesalerChangeBody(rows[0], "5", "  정정  ", true), {
    pharmacyId: 12,
    wholesalerId: 5,
    reason: "정정",
  });
});
test("간편 입고와 현재 도매처는 제외하고 실패한 건만 재시도한다", async () => {
  const called = [],
    progress = [];
  const list = [
    ...rows,
    { id: "manual:3", receiptType: "MANUAL" },
    { id: "4", wholesalerId: "5" },
  ];
  const result = await changeReceiptBatch(
    list,
    "5",
    async (row) => {
      called.push(row.id);
      if (row.id === "2") throw new Error("거부");
    },
    (n) => progress.push(n),
  );
  assert.deepEqual(result, { pending: [rows[1]], changed: 2, error: "거부" });
  assert.deepEqual(progress, [1, 2, 3]);
  await changeReceiptBatch(
    result.pending,
    "5",
    async (row) => called.push(row.id),
    () => {},
  );
  assert.deepEqual(called, ["1", "2", "3", "2"]);
});
test("실행 중 권한이 사라지면 남은 요청을 중단한다", async () => {
  const called = [];
  const result = await changeReceiptBatch(
    rows,
    "5",
    async (row) => {
      called.push(row.id);
      if (row.id === "2") throw new Error("FORBIDDEN");
    },
    () => {},
  );
  assert.deepEqual(called, ["1", "2"]);
  assert.deepEqual(result.pending, rows.slice(1));
});
