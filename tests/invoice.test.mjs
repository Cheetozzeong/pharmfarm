import { test } from "node:test";
import assert from "node:assert/strict";
import {
  invoiceGuide,
  inferInvoiceColumns,
  invoiceColumns,
  invoiceNames,
  invoiceTotals,
  matchInvoice,
  parseInvoice,
  remainingInvoice,
  invoiceErrors,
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
test("guidance follows the printed order and keeps that order for deferred rows", () => {
  const rows = [c, b, a];
  const current = invoiceGuide(rows, []);
  assert.deepEqual(
    current.rows.map((r) => r.id),
    ["c", "b", "a"],
  );
  assert.equal(current.target.id, "c");
  assert.equal(invoiceGuide(rows, [scan(c)]).target.id, "b");
  assert.equal(
    invoiceGuide(
      rows.map((r) => ({ ...r, deferred: true })),
      [],
    ).nextManual.id,
    "c",
  );
  assert.deepEqual(
    remainingInvoice(rows, [scan(b)]).map((r) => r.id),
    ["c", "a"],
  );
  assert.ok(matchInvoice(rows, [], scan(a)).error);
});
test("only the current product can receive a scan", () => {
  const rows = [a, b, c];
  assert.ok(matchInvoice(rows, [], scan(b)).error);
  assert.ok(matchInvoice(rows, [], scan({ ...b, lot: a.lot })).error);
  assert.equal(
    matchInvoice(rows, [], scan({ ...a, lot: "O007" })).review,
    "lot",
  );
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

test("invoice headers anchor the quantity per lot and handle different product labels", () => {
  for (const label of [
    "품 명",
    "품 목 명",
    "상품명",
    "제품 명",
    "약품명",
    "의약품명",
  ]) {
    assert.deepEqual(
      invoiceColumns([
        label,
        "총수량",
        "단가",
        "금액",
        "수 량",
        "유효기한",
        "제조 번호",
        "비고",
      ]),
      { name: 0, qty: 4, lot: 6, code: 7 },
    );
    assert.deepEqual(
      invoiceColumns(["보험 코드", "제조사", label, "규격", "수량", "단가"]),
      { name: 2, qty: 4, lot: -1, code: 0 },
    );
  }
  assert.deepEqual(
    invoiceColumns(["상품명", "금액", "수람", "유효기한", "제조번호", "비고"]),
    { name: 0, qty: 2, lot: 4, code: 5 },
  );
  assert.equal(
    invoiceColumns(["공급받는자", "수량", "제조번호", "비고"]),
    undefined,
  );
  assert.equal(invoiceColumns(["품명", "총수량", "수람", "비고"]), undefined);
  assert.equal(invoiceColumns(["품명", "수량", "금액"]), undefined);
});

test("invoice totals separate products, lots and package counts", () => {
  const split = [a, { ...a, id: "split", lot: "0008", count: 1 }, b];
  assert.deepEqual(invoiceTotals(split), { products: 2, total: 4 });
  assert.equal(invoiceTotals([...split, { ...c, count: 0 }]).total, undefined);
});

test("master lookup uses each code once, preserves leading zeros and separates uncertain matches", async () => {
  const seen = [],
    progress = [];
  const codes = [
    "012345678",
    "012345678",
    "112345678",
    "212345678",
    "312345678",
    "8801234567890",
    "",
  ];
  const lookup = async (code) => {
    seen.push(code);
    if (code === "212345678") throw new Error("network");
    const item = { insuranceCode: code, pc: "", name: "가정" };
    if (code === "112345678") return [item, { ...item, name: "나정" }];
    if (code === "312345678")
      return [{ ...item, insuranceCode: "312345679", pc: code }];
    if (code.length === 13) return [{ ...item, insuranceCode: "", pc: code }];
    return [
      item,
      { ...item, insuranceCode: "012-345-678" },
      { ...item, insuranceCode: "12345678", name: "다정" },
    ];
  };
  const names = await invoiceNames(
    codes,
    lookup,
    new AbortController().signal,
    (f) => progress.push(f),
  );
  assert.equal(seen.length, 5);
  assert.deepEqual(names.get("012345678"), ["가정"]);
  assert.deepEqual(names.get("112345678"), ["가정", "나정"]);
  assert.deepEqual(names.get("212345678"), []);
  assert.deepEqual(names.get("312345678"), []);
  assert.deepEqual(names.get("8801234567890"), ["가정"]);
  assert.deepEqual(progress, [0.2, 0.4, 0.6, 0.8, 1]);
});

test("cancelling a photo stops outstanding name results", async () => {
  const job = new AbortController();
  const result = await invoiceNames(
    ["012345678"],
    async (code) => {
      job.abort();
      return [{ insuranceCode: code, name: "가정", pc: "" }];
    },
    job.signal,
    () => assert.fail("progress after cancel"),
  );
  assert.equal(result.size, 0);
});

test("a damaged quantity heading requires matching neighboring labels and widths", () => {
  const labels = [
    "공급",
    "품 명",
    "규격",
    "총수랑",
    "단가",
    "금액",
    "",
    "유효기한",
    "제조번호",
    "비고",
  ];
  const widths = [200, 650, 252, 150, 216, 282, 122, 191, 341, 199];
  assert.deepEqual(inferInvoiceColumns(labels, widths), {
    name: 1,
    code: 9,
    qty: 6,
    lot: 8,
  });
  assert.equal(
    inferInvoiceColumns(
      labels,
      widths.map(() => 100),
    ),
    undefined,
  );
  assert.equal(
    inferInvoiceColumns(
      labels.map(() => ""),
      widths,
    ),
    undefined,
  );
  const left = [
    "보험코드",
    "제조사",
    "상품명",
    "규격",
    "수랑",
    "단가",
    "금액",
    "제조번호",
    "유효기한",
  ];
  assert.deepEqual(
    inferInvoiceColumns(left, [204, 236, 735, 293, 156, 233, 259, 266, 244]),
    { name: 2, qty: 4, lot: 7, code: 0 },
  );
});
test("similar lots require confirmation and preserve the scanned lot", () => {
  for (const [ocr, qr] of [
    ["LEO24FMO", "LE024FM0"],
    ["255V20018", "25SV2001B"],
    ["AB-010", "AB010"],
    ["L0O7", "L007"],
  ]) {
    const item = scan({ ...a, lot: qr });
    const result = matchInvoice([{ ...a, lot: ocr }], [], item);
    assert.equal(result.review, "lot");
    assert.equal(result.confirm.id, a.id);
    assert.equal(result.auto, undefined);
    assert.equal(item.qr.lot, qr);
  }
  for (const [ocr, qr] of [
    ["26016", "26019"],
    ["ABC123", "ABC124"],
    ["LOT100", "XYZ100"],
    ["LOT100", ""],
  ]) {
    assert.ok(
      matchInvoice([{ ...a, lot: ocr }], [], scan({ ...a, lot: qr })).error,
    );
  }
  const near = scan({ ...a, lot: "O007" });
  assert.ok(
    matchInvoice([a, b, { ...a, id: "later", lot: "O007" }], [], near).error,
  );
  near.drug.insuranceCode = "112345678";
  assert.ok(matchInvoice([a], [], near).error);
});
test("name suggestions tolerate spelling only, and cannot combine two uncertain matches", () => {
  const row = { ...b, name: "테스트론정10mg" };
  for (const name of ["테스드론정10mg", "테스트론정10밀리그램"]) {
    const result = matchInvoice([row], [], scan({ ...row, name }));
    assert.equal(result.review, "name");
    assert.equal(result.auto, undefined);
  }
  for (const name of [
    "테스트론정20mg",
    "테스트론캡슐10mg",
    "테스트론서방정10mg",
    "완전히다른정10mg",
  ]) {
    assert.ok(matchInvoice([row], [], scan({ ...row, name })).error);
  }
  assert.ok(
    matchInvoice(
      [row],
      [],
      scan({ ...row, name: "테스드론정10mg", lot: "L0T123" }),
    ).error,
  );
});

test("adjacent split batches accept either lot, honoring per-lot counts", () => {
  const first = { ...a, id: "first", count: 1, lot: "26016" };
  const second = { ...first, id: "second", lot: "26019A" };
  const rows = [first, second, b];
  assert.equal(invoiceGuide(rows, []).openLots.length, 2);
  assert.equal(matchInvoice(rows, [], scan(second)).auto.id, "second");
  const queue = [scan(second)];
  assert.equal(invoiceGuide(rows, queue).openLots.length, 1);
  assert.ok(matchInvoice(rows, queue, scan(second)).error);
  assert.equal(matchInvoice(rows, queue, scan(first)).auto.id, "first");
  assert.equal(invoiceGuide(rows, [...queue, scan(first)]).target.id, b.id);
  assert.ok(
    matchInvoice([first, { ...second, code: "912345678" }], [], scan(second))
      .error,
  );
  assert.ok(
    matchInvoice([first, { ...second, deferred: true }], [], scan(second))
      .error,
  );
  assert.ok(matchInvoice([first, b, second], [], scan(second)).error);
});

test("명세서 시작 전 각 입력란의 오류와 이미 담은 수량을 구분한다", () => {
  assert.deepEqual(invoiceErrors(c), {});
  assert.deepEqual(
    Object.keys(invoiceErrors({ ...a, name: "  ", count: 0, code: "123" })),
    ["name", "count", "code"],
  );
  assert.match(invoiceErrors(a, 3).count, /3개 이상/);
  assert.deepEqual(invoiceErrors(a, 2), {});
  assert.deepEqual(
    invoiceErrors({ ...c, code: "8806416019610", count: 9999 }),
    {},
  );
  assert.match(invoiceErrors({ ...c, count: 10000 }).count, /9,999/);
});
