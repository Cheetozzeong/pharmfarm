import { test } from "node:test";
import assert from "node:assert/strict";
import {
  certificateNames,
  changeInvoiceDeferral,
  correctInvoiceRow,
  manualCodeStatus,
  invoiceGuide,
  invoiceProductChoice,
  rankInvoiceCandidates,
  invoiceSearchKeyword,
  invoiceFormLayout,
  invoiceMatchDetail,
  inferInvoiceColumns,
  resolveInvoiceColumns,
  columnLots,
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
test("코드가 다르면 제조번호가 일치해도 자동으로 담지 않고 해당 행을 비교한다", () => {
  const later = { ...a, id: "later", lot: "9999" };
  const item = scan({ ...later, code: "012345679" });
  const result = matchInvoice([a, later], [], item);
  assert.equal(result.auto, undefined);
  assert.equal(result.confirm, undefined);
  assert.equal(result.codeMismatch.row.id, later.id);
  assert.equal(result.codeMismatch.label, "보험코드");
  assert.equal(result.codeMismatch.scannedCode, item.drug.insuranceCode);
  assert.equal(result.codeMismatch.blocked, "");
  assert.match(invoiceMatchDetail(later, item), /보험코드 직접 확인/);
  const standard = matchInvoice(
    [{ ...later, code: "8801234567891" }],
    [],
    item,
  );
  assert.equal(standard.codeMismatch.label, "표준코드");
  assert.equal(standard.codeMismatch.scannedCode, item.qr.pc);
});
test("다른 행의 QR, 제조번호 불일치, 미확인 보험코드는 바로 담을 수 없다", () => {
  const other = { ...a, id: "other", code: "012345679" };
  const item = scan(other);
  assert.match(
    matchInvoice([a, other], [], item).codeMismatch.blocked,
    /다른 행/,
  );
  assert.match(
    matchInvoice([{ ...a, lot: "9999" }], [], item).codeMismatch.blocked,
    /제조번호/,
  );
  item.drug.insuranceCode = "3PF001234";
  assert.equal(matchInvoice([a], [], item).codeMismatch.scannedCode, "");
  assert.match(
    matchInvoice([a], [], item).codeMismatch.blocked,
    /확인할 수 없어요/,
  );
});
test("코드 수정 시 기존 QR과 임의 처리 수량을 유지하고 남은 수량만 정정한다", () => {
  const lines = [{ ...a, count: 4, deferred: 1 }, b];
  const edit = { name: "수정약", code: "012345679", lot: "ABC01" };
  const queue = [scan(a)];
  const updated = correctInvoiceRow(lines, queue, a.id, edit);
  const guide = invoiceGuide(updated, queue);
  assert.equal(guide.total, 5);
  assert.equal(guide.found, 1);
  assert.equal(guide.deferred, 1);
  assert.equal(guide.rows[0].code, a.code);
  assert.equal(guide.rows[0].found, 1);
  assert.notEqual(guide.target.id, a.id);
  assert.equal(guide.target.code, edit.code);
  assert.equal(guide.target.available, 2);
  assert.equal(
    matchInvoice(updated, queue, scan(edit)).auto.id,
    guide.target.id,
  );
  assert.equal(updated[2], b);
  assert.equal(correctInvoiceRow(lines, queue, b.id, edit), lines);
  assert.equal(correctInvoiceRow(lines, [], a.id, edit)[0].id, a.id);
});
test("임의 입고에서 보험코드와 포장별 PC를 구분하고 코드가 없는 행은 따로 안내한다", () => {
  const product = { insuranceCode: "641601960", pc: "8806416019610" };
  assert.equal(manualCodeStatus(undefined, product), "missing");
  assert.equal(manualCodeStatus("641601960", product), "insurance");
  assert.equal(manualCodeStatus("641601961", product), "mismatch");
  assert.equal(
    manualCodeStatus("641601960", { ...product, insuranceCode: "" }),
    "mismatch",
  );
  assert.equal(manualCodeStatus("08806416019610", product), "pc");
  assert.equal(
    manualCodeStatus("8806416019610", { ...product, pc: "08806416019610" }),
    "pc",
  );
  assert.equal(manualCodeStatus("8806416019634", product), "mismatch");
});
test("임의 입고 중 명세서 수정은 남은 포장에만 적용하고 기존 포장은 해제 후에도 임의 처리로 남긴다", () => {
  const lines = [
    { ...a, count: 3, deferred: 3 },
    { ...b, deferred: true },
  ];
  const edit = { name: "수정약", code: "012345679", lot: "ABC01" };
  const queue = [scan(a, true)];
  assert.equal(correctInvoiceRow(lines, queue, b.id, edit), lines);
  const updated = correctInvoiceRow(lines, queue, a.id, edit);
  const guide = invoiceGuide(updated, queue);
  assert.equal(guide.manual, true);
  assert.equal(guide.total, 4);
  assert.equal(guide.found, 1);
  assert.equal(guide.deferred, 3);
  assert.deepEqual(updated[0], { ...a, count: 1, deferred: 1 });
  assert.equal(guide.nextManual.count, 2);
  assert.notEqual(guide.nextManual.id, a.id);
  assert.equal(guide.nextManual.code, edit.code);
  assert.equal(guide.nextManual.lot, edit.lot);
  assert.equal(guide.nextManual.name, edit.name);
  assert.equal(invoiceGuide(updated, []).nextManual.id, a.id);
  assert.equal(
    invoiceGuide(updated, [
      ...queue,
      scan(updated[1], true),
      scan(updated[1], true),
    ]).nextManual.id,
    b.id,
  );
});
test("제조번호가 비어 있어도 약품명이 일치하면 비교 생략을 알리고 바로 담는다", () => {
  const item = scan({ ...c, lot: "ANY" });
  const result = matchInvoice([c], [], item);
  assert.equal(result.auto.id, c.id);
  assert.equal(result.confirm, undefined);
  assert.equal(invoiceMatchDetail(c, item), "약품명 일치 · 제조번호 비교 생략");
  assert.ok(matchInvoice([c], [], scan(b)).error);
  assert.ok(matchInvoice([c], [item], item).error);
});
test("보험코드가 일치하면 제품명 표기가 달라도 제조번호 없이 연속으로 담고 QR 제조번호를 유지한다", () => {
  const row = {
    ...a,
    name: "딜라트렌에스알정16밀리그램(카르베딜롤)",
    code: "643308540",
    lot: "",
  };
  const item = scan({ ...row, name: row.name + "_(16mg/1정)", lot: "AB123" });
  const next = scan({ ...row, lot: "CD123" });
  assert.equal(matchInvoice([row], [], item).auto.id, row.id);
  assert.equal(matchInvoice([row], [item], next).auto.id, row.id);
  assert.equal(
    invoiceMatchDetail(row, item),
    "보험코드 일치 · 제조번호 비교 생략",
  );
  assert.equal(item.qr.lot, "AB123");
  assert.equal(row.lot, "");
  assert.ok(matchInvoice([row], [], scan({ ...row, code: "643308541" })).error);
  assert.ok(
    matchInvoice([row], [], {
      ...item,
      drug: { ...item.drug, drugMasterId: "" },
    }).error,
  );
});
test("실제로 같은 제조번호만 일치로 표시하고, 비슷한 번호는 직접 확인 전까지 담지 않는다", () => {
  const item = scan(a);
  assert.equal(invoiceMatchDetail(a, item), "제조번호 일치 · 0007");
  const near = scan({ ...a, lot: "O007" });
  assert.equal(matchInvoice([a], [], near).auto, undefined);
  assert.equal(invoiceMatchDetail(a, near), "직접 확인 · QR 제조번호 O007");
  assert.equal(matchInvoice([a], [], scan({ ...a, lot: "" })).auto, undefined);
  assert.equal(
    matchInvoice([a], [], scan({ ...a, lot: "0008" })).auto,
    undefined,
  );
});
test("박스는 목록에 바로 담되 박스당 수량 확인 상태를 변경하지 않는다", () => {
  const item = scan(a);
  item.drug.boxPackage = true;
  item.drug.boxQuantityConfirmed = false;
  assert.equal(matchInvoice([a], [], item).auto.id, a.id);
  assert.equal(item.drug.boxQuantityConfirmed, false);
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

test("코드가 없는 명세서는 명시적으로 선택한 DB 코드로 QR을 대조하고 제조번호도 검사한다", () => {
  const printed = { ...b, name: "엘도쓰" };
  const product = {
    name: "엘도스캡슐",
    insuranceCode: "641-601-960",
    pc: "8806416019610",
  };
  const scanned = scan({
    ...b,
    name: "엘도스캡슐(에르도스테인)_(300mg/1캡슐)",
    code: "641601960",
  });
  const before = matchInvoice([printed], [], scanned);
  assert.equal(before.nameMismatch.id, printed.id);
  assert.equal(before.auto, undefined);
  const choice = invoiceProductChoice(printed, product);
  assert.deepEqual(choice, { name: "엘도스캡슐", code: "641601960" });
  const updated = { ...printed, ...choice };
  assert.equal(matchInvoice([updated], [], scanned).auto.id, b.id);
  assert.ok(matchInvoice([{ ...updated, lot: "OTHER" }], [], scanned).error);
  assert.ok(
    matchInvoice([{ ...updated, code: "123456789" }], [], scanned).codeMismatch,
  );
});
test("약품 검색은 기존 포장별 PC를 보험코드로 바꾸지 않고 비급여 품목도 PC로 연결한다", () => {
  const item = {
    name: "테스트약",
    insuranceCode: "641601960",
    pc: "8806416019610",
  };
  assert.equal(
    invoiceProductChoice({ ...b, code: "08806416019610" }, item).code,
    "08806416019610",
  );
  assert.equal(
    invoiceProductChoice({ ...b, code: "8806416019634" }, item).code,
    item.pc,
  );
  assert.equal(
    invoiceProductChoice(b, { ...item, insuranceCode: "임시" }).code,
    item.pc,
  );
  assert.equal(
    invoiceProductChoice(b, { ...item, insuranceCode: "", pc: "" }),
    undefined,
  );
  assert.equal(
    invoiceProductChoice(b, { ...item, name: "미확인 약품" }),
    undefined,
  );
});
test("보험코드 검색은 입고한 포장만 최근 순서로 올리고 다른 포장은 기존 순서를 유지한다", async () => {
  const insuranceCode = "641601960";
  const packs = [
    "8806416019634",
    "8806416019610",
    "8806416019627",
    "8806416019641",
  ].map((pc, i) => ({ pc, insuranceCode, name: "엘도스" + i }));
  const qr = (i, date) => ({
    ...packs[i],
    receiptType: "QR",
    receivedAt: date,
  });
  const history = [
    qr(1, "2026-12-01"),
    { ...qr(2, "2026-12-20"), pc: "0" + packs[2].pc },
    qr(1, "2026-12-02"),
    { ...qr(0, "2026-12-28"), receiptType: "MANUAL" },
    { ...qr(3, "2026-12-25"), insuranceCode: "641601961" },
  ];
  const results = rankInvoiceCandidates(packs, history, "641-601-960");
  assert.deepEqual(
    results.map((c) => c.pc),
    [2, 1, 0, 3].map((i) => packs[i].pc),
  );
  assert.deepEqual(
    results.map((c) => !!c.recentlyReceived),
    [true, true, false, false],
  );
  assert.equal(packs[1].recentlyReceived, undefined);
  const names = await invoiceNames(
    [insuranceCode],
    async () => results,
    new AbortController().signal,
  );
  assert.deepEqual(
    names.get(insuranceCode),
    results.map((r) => r.name),
  );
  assert.equal(invoiceSearchKeyword("641-601-960"), insuranceCode);
  assert.equal(invoiceSearchKeyword(" 약품-10mg "), "약품-10mg");
});
test("보험코드를 정확히 검색하면 다른 코드의 입고 이력이 앞서지 않으며 이력이 없어도 검색할 수 있다", () => {
  const pack = {
    pc: "8806416019610",
    insuranceCode: "641601960",
    name: "엘도스",
  };
  const other = { ...pack, pc: "8806416019634", insuranceCode: "641601961" };
  const history = [{ ...other, receiptType: "QR", receivedAt: "2026-12-28" }];
  assert.deepEqual(
    rankInvoiceCandidates([other, pack], history, pack.insuranceCode),
    [pack, other],
  );
  assert.deepEqual(rankInvoiceCandidates([other, pack], [], "엘도스"), [
    other,
    pack,
  ]);
  assert.deepEqual(rankInvoiceCandidates([], history, "엘도스"), []);
  assert.equal(
    rankInvoiceCandidates([pack, other], history, "엘도스")[0].pc,
    other.pc,
  );
});
test("출하증명서는 코드 없이 읽은 약품명과 가까운 이름만 선택지로 남긴다", async () => {
  const calls = [];
  const options = await certificateNames(
    "가짐픽프리필드펜",
    async (q) => {
      calls.push(q);
      return calls.length === 1
        ? []
        : [
            { name: "가젬픽프리필드펜 3mL", insuranceCode: "012345678" },
            { name: "가젬픽프리필드펜 3mL", insuranceCode: "012345678" },
            { name: "가젬픽프리필드펜 1mL", insuranceCode: "987654321" },
            { name: "다른픽프리필드펜" },
          ];
    },
    new AbortController().signal,
  );
  assert.deepEqual(calls, ["가짐픽프리필드펜", "픽프리필드펜"]);
  assert.deepEqual(options, ["가젬픽프리필드펜 3mL", "가젬픽프리필드펜 1mL"]);
});
test("출하증명서 약품명 조회 실패 및 취소 시 임의로 약품을 결정하지 않는다", async () => {
  const controller = new AbortController();
  const options = await certificateNames(
    "테스트약품",
    async () => {
      throw new Error("offline");
    },
    controller.signal,
  );
  assert.deepEqual(options, []);
  controller.abort();
  let calls = 0;
  assert.deepEqual(
    await certificateNames(
      "테스트약품",
      async () => {
        calls++;
        return [];
      },
      controller.signal,
    ),
    [],
  );
  assert.equal(calls, 0);
});
test("재촬영에서 글자 두 개가 혼동된 제조번호는 QR을 확인한 후에만 담는다", () => {
  const row = { ...a, lot: "155V20018" };
  const result = matchInvoice([row], [], scan({ ...row, lot: "15SV2001B" }));
  assert.equal(result.auto, undefined);
  assert.equal(result.review, "lot");
  assert.equal(result.confirm.id, row.id);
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
  assert.equal(
    matchInvoice([a, b, { ...a, id: "later", lot: "O007" }], [], near).auto.id,
    "later",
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
  assert.equal(
    matchInvoice([first, b, second], [], scan(second)).auto.id,
    second.id,
  );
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

test("제조번호 제목만 빠져도 나머지 열과 규격이 맞으면 위치를 복원한다", () => {
  const labels = [
    "빈사68",
    "품명",
    "규격",
    "총수량",
    "단가",
    "금액",
    "수람",
    "유효기한",
    "2",
    "비고",
  ];
  const widths = [201, 648, 253, 150, 217, 280, 122, 191, 341, 199];
  assert.equal(invoiceColumns(labels).lot, -1);
  assert.deepEqual(resolveInvoiceColumns(labels, widths), {
    name: 1,
    qty: 6,
    code: 9,
    lot: 8,
    inferred: false,
    inferredLot: true,
  });
  assert.equal(
    resolveInvoiceColumns(
      labels.slice(4).map((v, i) => (i === 0 ? "품명" : v)),
      widths.slice(4),
    ).lot,
    4,
  );
  labels[8] = "세액";
  assert.equal(resolveInvoiceColumns(labels, widths).lot, -1);
  assert.equal(
    resolveInvoiceColumns(
      [
        "보험코드",
        "제조사",
        "상품명",
        "규격",
        "수량",
        "단가",
        "금액",
        "",
        "유효기한",
      ],
      [204, 236, 735, 293, 156, 233, 259, 266, 244],
    ).lot,
    7,
  );
  assert.equal(
    resolveInvoiceColumns(
      ["상품명", "수량", "유효기한", "비고"],
      [600, 100, 200, 210],
    ).lot,
    -1,
  );
});
test("제조번호 열 재인식에서 건너뛴 줄을 유지하고 날짜와 두 행에 걸친 값은 제외한다", () => {
  const word = (top, text) =>
    [5, 1, 1, 1, 1, 1, 20, top, 80, 26, 76, text].join("\t");
  const tsv = [
    word(14, "26016"),
    word(143, "26019"),
    word(143, "A"),
    word(205, "2027-02-10"),
    word(278, "20271231"),
    word(310, "ZZZ111"),
  ].join("\n");
  assert.deepEqual(columnLots(tsv, 6, 64), ["26016", "", "26019A", "", "", ""]);
});

test("0과 O만 다른 제조번호는 확인 전까지 담지 않고 정확히 일치한 다른 행이 우선한다", () => {
  for (const [ocr, qr] of [
    ["A0B", "AOB"],
    ["LEO24FMO", "LE024FM0"],
    ["O007", "0007"],
  ]) {
    const row = { ...a, lot: ocr };
    const item = scan({ ...a, lot: qr });
    const result = matchInvoice([row], [], item);
    assert.equal(result.review, "lot");
    assert.equal(result.confirm.id, row.id);
    assert.equal(result.auto, undefined);
    assert.equal(item.qr.lot, qr);
    const exact = { ...row, id: "exact", lot: qr };
    assert.equal(matchInvoice([row, exact], [], item).auto.id, exact.id);
    assert.ok(matchInvoice([row], [], scan({ ...b, lot: qr })).error);
  }
});

test("같은 상품이 다른 줄에 있어도 어느 제조번호든 먼저 담고 첫 상품을 마친 뒤 다음 상품을 안내한다", () => {
  const first = { ...a, count: 1 },
    last = { ...first, id: "last", lot: "ZA002", name: "가정 10mg (병)" };
  const lines = [first, b, last];
  assert.deepEqual(
    invoiceGuide(lines, []).rows.map((r) => r.id),
    ["a", "b", "last"],
  );
  for (const [x, y] of [
    [first, last],
    [last, first],
  ]) {
    assert.equal(matchInvoice(lines, [], scan(x)).auto.id, x.id);
    const queue = [scan(x)];
    assert.equal(invoiceGuide(lines, queue).target.id, y.id);
    assert.equal(matchInvoice(lines, queue, scan(y)).auto.id, y.id);
    assert.ok(matchInvoice(lines, queue, scan(x)).error);
    assert.ok(matchInvoice(lines, queue, scan(b)).error);
    assert.equal(invoiceGuide(lines, [...queue, scan(y)]).target.id, b.id);
  }
  const nameOnly = [
    { ...first, code: undefined },
    b,
    { ...last, code: undefined, name: "가정 10mg" },
  ];
  assert.equal(matchInvoice(nameOnly, [], scan(nameOnly[2])).auto.id, last.id);
  assert.ok(
    matchInvoice(nameOnly, [], scan({ ...nameOnly[2], name: "가정20mg" }))
      .error,
  );
});
test("같은 제조번호가 여러 줄이면 남은 수량을 합치고 빈 제조번호보다 정확한 일치를 우선한다", () => {
  const last = { ...a, id: "last", count: 1 };
  const lines = [{ ...last, id: "blank", lot: "" }, last, a];
  assert.deepEqual(
    invoiceGuide(lines, []).lotOptions.map((r) => r.remaining),
    [1, 3],
  );
  assert.equal(matchInvoice(lines, [], scan(a)).auto.id, "last");
  assert.equal(matchInvoice(lines, [scan(last)], scan(a)).auto.id, "a");
  assert.equal(
    matchInvoice(lines, [], scan({ ...a, lot: "O007" })).confirm.id,
    "last",
  );
  assert.ok(matchInvoice(lines, [scan(last), scan(a), scan(a)], scan(a)).error);
});
test("임의 처리 예정은 1개씩 표시·해제하고 남은 수량만 QR로 담는다", () => {
  const line = { ...a, count: 4 },
    queue = [scan(a)];
  let lines = [line, b];
  lines = changeInvoiceDeferral(lines, queue, a.id, 1);
  assert.equal(invoiceGuide(lines, queue).target.available, 2);
  lines = changeInvoiceDeferral(lines, queue, a.id, 1);
  assert.equal(invoiceGuide(lines, queue).deferred, 2);
  assert.equal(matchInvoice(lines, queue, scan(a)).auto.id, a.id);
  const qr = [...queue, scan(a)];
  assert.equal(invoiceGuide(lines, qr).target.id, b.id);
  assert.ok(matchInvoice(lines, qr, scan(a)).error);
  assert.equal(changeInvoiceDeferral(lines, qr, a.id, 1), lines);
  lines = changeInvoiceDeferral(lines, qr, a.id, -1);
  assert.equal(invoiceGuide(lines, qr).deferred, 1);
  assert.equal(invoiceGuide(lines, qr).target.available, 1);
  const finished = [...qr, scan(a), scan(b)];
  const remaining = remainingInvoice(lines, finished);
  assert.deepEqual(remaining, [{ ...a, count: 1, deferred: 1 }]);
  assert.equal(invoiceGuide(remaining, []).nextManual.id, a.id);
  assert.equal(invoiceGuide(remaining, [scan(a, true)]).deferred, 0);
  assert.deepEqual(remainingInvoice(remaining, [scan(a, true)]), []);
});
test("기존 임시 저장의 전체 임의 표시도 1개씩 되돌리고 부분 입고 후 예약을 유지한다", () => {
  const line = { ...a, count: 5, deferred: true };
  const qr = [scan(a)];
  const lines = changeInvoiceDeferral([line], qr, a.id, -1);
  assert.equal(lines[0].deferred, 3);
  assert.equal(invoiceGuide(lines, qr).target.available, 1);
  const rest = remainingInvoice(lines, [...qr, scan(a)]);
  assert.equal(invoiceGuide(rest, []).deferred, 3);
  assert.equal(invoiceGuide(rest, [scan(a, true)]).deferred, 2);
  assert.equal(
    invoiceGuide(remainingInvoice(rest, [scan(a, true)]), []).deferred,
    2,
  );
  assert.equal(changeInvoiceDeferral(rest, [scan(a, true)], a.id, -1), rest);
});

test("표 폭과 좌우 여백이 달라도 열 구성을 구분하고 무관한 표를 거른다", () => {
  const layout = (edges) =>
    invoiceFormLayout(
      edges.map((pos) => ({ pos: pos * 2 + 20 })),
      2180,
    );
  assert.equal(
    layout([33, 49, 120, 205, 487, 605, 667, 756, 851, 944, 1024]).form.kind,
    "left",
  );
  assert.equal(
    layout([61, 91, 176, 435, 502, 585, 679, 764, 875, 1019]).form.kind,
    "stacked",
  );
  const cert = layout([59, 96, 356, 567, 649, 711, 826, 930, 1018]);
  assert.equal(cert.form.kind, "certificate");
  assert.equal(cert.form.code, -1);
  const block = layout([53, 88, 183, 297, 506, 598, 740, 832, 1003]);
  assert.equal(block.form.kind, "blocks");
  assert.equal(block.columns[block.form.name + 1].pos, 506 * 2 + 20);
  assert.equal(
    layout([
      20, 80, 150, 210, 270, 340, 420, 480, 540, 610, 680, 740, 800, 880, 940,
    ]).form,
    undefined,
  );
});
