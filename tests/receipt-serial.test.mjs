import assert from "node:assert/strict";
import { test } from "node:test";
import { findPriorReceipt, receiptSerialKey } from "../src/receiptSerial.ts";

const qr = {
  pc: "8806416019610",
  sn: "Pf000001",
  lot: "LOT123",
  exp: "2029-12-30",
};

test("physical serial lookup uses exactly the receipt key even for a fully returned package", async () => {
  const prior = await findPriorReceipt(qr, async (body) => {
    assert.deepEqual(body, { pc: qr.pc, sn: qr.sn });
    return {
      ...body,
      matchType: "CONFIRMED",
      stockItemId: 42,
      returnableQuantity: 0,
      receiptCandidates: [
        { stockItemId: 41, wholesalerName: "다른 도매상" },
        {
          stockItemId: 42,
          wholesalerName: "기존 도매상",
          receivedAt: "2026-12-23T12:00:00",
        },
      ],
    };
  });
  assert.deepEqual(prior, {
    wholesaler: "기존 도매상",
    receivedAt: "2026-12-23T12:00:00",
  });
  assert.equal(
    receiptSerialKey(qr),
    receiptSerialKey({ ...qr, sn: " Pf000001 ", lot: "" }),
  );
  assert.notEqual(
    receiptSerialKey(qr),
    receiptSerialKey({ ...qr, pc: "8806400017004" }),
  );
  assert.notEqual(
    receiptSerialKey(qr),
    receiptSerialKey({ ...qr, sn: "Pf000002" }),
  );
});

test("a product-only barcode never queries a different package's history", async () => {
  for (const sn of ["", "   ", "PC_ONLY:1"]) {
    const item = { ...qr, sn };
    assert.equal(receiptSerialKey(item), null);
    assert.equal(await findPriorReceipt(item, assert.fail), null);
  }
});

test("seller suggestions alone do not indicate a previous receipt", async () => {
  for (const matchType of ["ESTIMATED", "NO_SELLER_CANDIDATE"]) {
    const result = await findPriorReceipt(qr, async () => ({
      matchType,
      sellerCandidates: [{ sellerName: "서울 도매상" }],
    }));
    assert.equal(result, null);
  }
});

test("errors, unrecognized and mismatched results cannot clear a package", async () => {
  for (const result of [
    {},
    { matchType: "NONE" },
    { matchType: "CONFIRMED", pc: qr.pc, sn: "" },
    { ...qr, matchType: "CONFIRMED", pc: "8806400017004" },
    { ...qr, matchType: "CONFIRMED", sn: "Pf000002" },
  ]) {
    await assert.rejects(findPriorReceipt(qr, async () => result));
  }
  await assert.rejects(
    findPriorReceipt(qr, async () => {
      throw new Error("offline");
    }),
    /offline/,
  );
});
