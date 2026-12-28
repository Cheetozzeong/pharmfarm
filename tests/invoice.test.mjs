import { test } from "node:test";
import assert from "node:assert/strict";
import {
  invoiceGuide,
  matchInvoice,
  parseInvoice,
  remainingInvoice,
  sortInvoice,
  validInvoiceLine,
} from "../src/invoice.ts";
import { loadReceiptDrafts, saveReceiptDraft } from "../src/receiptWork.ts";
const a = {
  id: "a",
  name: "가정10mg",
  lot: "0007",
  code: "012345678",
  count: 2,
};
const b = { id: "b", name: "나캡슐", lot: "LOT123", count: 1 };
const c = { id: "c", name: "다시럽", lot: "", count: 1 };
const scan = (line, manual = false) => ({
  id: line.id + "-item",
  invoiceId: line.id,
  invoiceManual: manual,
  qr: {
    lot: line.lot,
    pc: "8801234567890",
    sn: manual ? "" : "TEST001",
    errors: [],
  },
  drug: {
    name: line.name,
    insuranceCode: line.code || "890001230",
    drugMasterId: "50",
    matchStatus: "NORMAL",
    productTotalQuantity: 30,
  },
});
test("leading zeros and a blank LOT survive tabular OCR output", () => {
  const rows = parseInvoice(
    "012345678\t가정10mg\t0007\t2\n890001230\t다시럽\t\t1",
  );
  assert.equal(rows[0].code, "012345678");
  assert.equal(rows[0].lot, "0007");
  assert.equal(rows[1].lot, "");
  assert.equal(rows[1].count, 1);
  assert.equal(validInvoiceLine({ ...rows[1], id: "c" }), true);
  assert.equal(validInvoiceLine({ ...c, count: 0 }), false);
  assert.equal(validInvoiceLine({ ...c, count: 1.5 }), false);
});
test("different quantity and lot column orders are recognized", () => {
  for (const raw of [
    "품명 수량 제조번호\n가정10mg 2 0007",
    "품명 제조번호 수량\n가정10mg 0007 2",
    "가정10mg 0007 2",
  ]) {
    assert.deepEqual(parseInvoice(raw), [
      { name: "가정10mg", lot: "0007", count: 2 },
    ]);
  }
  assert.deepEqual(
    parseInvoice("품명 제조번호 수량\n나캡슐 LOT123 1\n합계 3000"),
    [{ name: "나캡슐", lot: "LOT123", count: 1 }],
  );
});
test("only the current alphabetical item can receive a scan, even if a later lot matches", () => {
  const rows = [c, b, a];
  assert.deepEqual(
    sortInvoice(rows).map((r) => r.id),
    ["a", "b", "c"],
  );
  assert.equal(rows[0].id, "c");
  assert.ok(matchInvoice(rows, [], scan(b)).error);
  assert.ok(matchInvoice(rows, [], scan({ ...b, lot: a.lot })).error);
  assert.ok(matchInvoice(rows, [], scan({ ...a, lot: "O007" })).error);
  assert.equal(matchInvoice(rows, [], scan(a)).auto.id, "a");
  assert.equal(invoiceGuide(rows, [scan(a)]).target.id, "a");
  assert.equal(invoiceGuide(rows, [scan(a), scan(a)]).target.id, "b");
  assert.ok(matchInvoice(rows, [scan(a), scan(a)], scan(a)).error);
});
test("a row without a lot needs direct confirmation for the intended product", () => {
  const result = matchInvoice([c], [], scan({ ...c, lot: "ANY" }));
  assert.equal(result.auto, undefined);
  assert.equal(result.confirm.id, c.id);
  assert.ok(matchInvoice([c], [], scan(b)).error);
});
test("only unfilled quantities move to the separate manual phase after QR submission", () => {
  const lines = [{ ...a, deferred: true }, b];
  const queue = [scan(a), scan(b)];
  assert.equal(invoiceGuide(lines, [scan(a)]).target.id, "b");
  const before = invoiceGuide(lines, queue);
  assert.equal(before.deferred, 1);
  assert.equal(before.manual, false);
  assert.equal(before.nextManual, undefined);
  const remaining = remainingInvoice(lines, queue);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].count, 1);
  assert.equal(invoiceGuide(remaining, []).nextManual.id, "a");
  assert.ok(matchInvoice(remaining, [], scan(a)).error);
  assert.equal(invoiceGuide(remaining, [scan(a, true)]).nextManual, undefined);
  assert.deepEqual(remainingInvoice(remaining, [scan(a, true)]), []);
});
test("a receipt draft with only deferred rows is restored and cleared on completion", () => {
  const data = new Map();
  const storage = {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i],
    getItem: (key) => data.get(key),
    setItem: (key, val) => data.set(key, val),
    removeItem: (key) => data.delete(key),
  };
  const invoice = [
    { ...a, deferred: true },
    { ...b, deferred: true },
  ];
  const draft = {
    id: "1",
    kind: "scan",
    items: [],
    invoice,
    updatedAt: Date.now(),
    wholesaler: { id: "1", name: "거래처" },
  };
  saveReceiptDraft(storage, "member1", draft);
  assert.deepEqual(loadReceiptDrafts(storage, "member2"), []);
  assert.deepEqual(loadReceiptDrafts(storage, "member1")[0].invoice, invoice);
  assert.equal(invoiceGuide(invoice, []).nextManual.id, "a");
  saveReceiptDraft(storage, "member1", { ...draft, invoice: [] });
  assert.equal(storage.length, 0);
});
