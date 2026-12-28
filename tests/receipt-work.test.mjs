import assert from "node:assert/strict";
import { test } from "node:test";
import {
  groupReceiptScans,
  loadReceiptDrafts,
  receiptDraftScope,
  saveReceiptDraft,
  statementLines,
} from "../src/receiptWork.ts";

function store() {
  const rows = new Map();
  return {
    get length() {
      return rows.size;
    },
    key: (index) => [...rows.keys()][index],
    getItem: (key) => rows.get(key),
    setItem: (key, value) => rows.set(key, value),
    removeItem: (key) => rows.delete(key),
  };
}
const scope = receiptDraftScope("local", "1", "27");
const wholesaler = { id: "7", name: "서울 도매상", meta: "" };
const scan = (id, patch = {}) => ({
  id,
  qr: {
    pc: "8806416019610",
    sn: id,
    lot: "LOT-" + id,
    exp: "2029-10-01",
    errors: [],
  },
  drug: {
    drugMasterId: "2",
    name: "검증 약품",
    insuranceCode: "641601960",
    productTotalQuantity: 30,
    matchStatus: "NORMAL",
    ...patch,
  },
});
const draft = {
  id: "a",
  kind: "scan",
  wholesaler,
  updatedAt: 1,
  items: [scan("1"), scan("2")],
};

test("receipt statements group package scans, retain trace data and distinguish selections", () => {
  const lines = statementLines({
    ...draft,
    items: [
      ...draft.items,
      scan("3", { productTotalQuantity: 10 }),
      scan("4", { boxPackage: true }),
      scan("5", { selectedStockId: "4" }),
      scan("6", { insuranceCode: "different" }),
      { ...scan("7"), qr: { ...scan("7").qr, pc: "other" } },
    ],
  });
  assert.equal(lines.length, 6);
  assert.equal(lines[0].count * lines[0].quantity, 60);
  assert.deepEqual(lines[0].scans, draft.items);
  assert.equal(lines[2].unit, "박스");
  assert.equal(
    groupReceiptScans(draft.items, (i) => (i.id === "1" ? "확인 필요" : ""))
      .length,
    2,
  );
});

test("drafts are separated by API, account and pharmacy and partial commit retains edits", () => {
  const storage = store();
  const pending = scan("box", {
    boxPackage: true,
    boxQuantityConfirmed: false,
    boxPackageCount: 5,
    boxMappingRevision: 2,
  });
  saveReceiptDraft(storage, scope, {
    ...draft,
    items: [...draft.items, pending],
  });
  saveReceiptDraft(storage, scope, { ...draft, id: "b", updatedAt: 2 });
  for (const other of [
    receiptDraftScope("prod", "1", "27"),
    receiptDraftScope("local", "2", "27"),
    receiptDraftScope("local", "1", "28"),
  ]) {
    assert.deepEqual(loadReceiptDrafts(storage, other), []);
  }
  assert.equal(receiptDraftScope("local", undefined, "27"), null);
  assert.deepEqual(
    loadReceiptDrafts(storage, scope).map((d) => d.id),
    ["b", "a"],
  );
  saveReceiptDraft(storage, scope, {
    ...draft,
    updatedAt: 3,
    items: [pending],
  });
  assert.deepEqual(loadReceiptDrafts(storage, scope)[0].items, [pending]);
  saveReceiptDraft(storage, scope, { ...draft, items: [] });
  assert.deepEqual(
    loadReceiptDrafts(storage, scope).map((d) => d.id),
    ["b"],
  );
});

test("corrupt entries do not hide manual carts, and failed saves preserve the prior version", () => {
  const storage = store();
  const cart = {
    ...draft,
    kind: "manual",
    items: [
      {
        candidate: {
          id: "c",
          pc: "880",
          name: "검증",
          productTotalQuantity: 20,
          receivable: true,
        },
        packageCount: 3,
      },
    ],
  };
  saveReceiptDraft(storage, scope, cart);
  storage.setItem(scope + "bad", "{");
  storage.setItem(
    scope + "bad2",
    JSON.stringify({ ...draft, id: "bad2", items: [null] }),
  );
  storage.setItem(
    scope + "bad3",
    JSON.stringify({ ...draft, id: "bad3", updatedAt: 1e20 }),
  );
  storage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  assert.throws(() => saveReceiptDraft(storage, scope, draft), /Quota/);
  assert.deepEqual(loadReceiptDrafts(storage, scope), [cart]);
  const [line] = statementLines(cart);
  assert.equal(line.count * line.quantity, 60);
});
