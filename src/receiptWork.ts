import type { InvoiceLine } from "./invoice";
import type {
  ManualReceiptCartItem,
  ReceiptQueueItem,
  Wholesaler,
} from "./App";

export type ReceiptContent =
  | { kind: "scan"; items: ReceiptQueueItem[]; invoice?: InvoiceLine[] }
  | { kind: "manual"; items: ManualReceiptCartItem[] };

export type ReceiptDraft = ReceiptContent & {
  id: string;
  updatedAt: number;
  wholesaler: Wholesaler;
};

export function receiptDraftScope(
  api: string,
  account?: string,
  pharmacy?: string,
) {
  if (!account) return null;
  return `pharmfarm.receiptDraft.v1:${JSON.stringify([api, account, pharmacy ?? null])}:`;
}

function validDraft(draft: ReceiptDraft) {
  if (
    !draft ||
    typeof draft.id !== "string" ||
    !Number.isFinite(draft.updatedAt) ||
    !Number.isFinite(new Date(draft.updatedAt).getTime()) ||
    typeof draft.wholesaler?.id !== "string" ||
    !draft.wholesaler.id ||
    typeof draft.wholesaler.name !== "string" ||
    !Array.isArray(draft.items) ||
    (!draft.items.length && !(draft.kind === "scan" && draft.invoice?.length))
  )
    return false;
  if (draft.kind === "manual") {
    return draft.items.every(
      ({ candidate, packageCount }) =>
        typeof candidate?.id === "string" &&
        typeof candidate.name === "string" &&
        typeof candidate.pc === "string" &&
        candidate.receivable &&
        Number.isFinite(candidate.productTotalQuantity) &&
        candidate.productTotalQuantity > 0 &&
        Number.isInteger(packageCount) &&
        packageCount > 0,
    );
  }
  return (
    draft.kind === "scan" &&
    (!draft.invoice ||
      (Array.isArray(draft.invoice) &&
        draft.invoice.every(
          (r) =>
            typeof r?.id === "string" &&
            typeof r.name === "string" &&
            typeof r.lot === "string" &&
            (!r.code || typeof r.code === "string") &&
            Number.isInteger(r.count) &&
            r.count > 0,
        ))) &&
    draft.items.every(
      ({ id, qr, drug }) =>
        typeof id === "string" &&
        typeof qr?.pc === "string" &&
        typeof qr.sn === "string" &&
        Array.isArray(qr.errors) &&
        typeof drug?.name === "string" &&
        typeof drug.insuranceCode === "string" &&
        Number.isFinite(drug.productTotalQuantity) &&
        ["NORMAL", "NAME_MATCH", "VIRTUAL", "MISSING"].includes(
          drug.matchStatus,
        ) &&
        (!drug.priceMasters || Array.isArray(drug.priceMasters)) &&
        (!drug.stockCandidates || Array.isArray(drug.stockCandidates)),
    )
  );
}

// Independent keys keep a save or a completed receipt from replacing other work.
export function loadReceiptDrafts(storage: Storage, scope: string) {
  const drafts: ReceiptDraft[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(scope)) continue;
    const raw = storage.getItem(key);
    if (!raw) continue;
    try {
      const draft = JSON.parse(raw);
      if (validDraft(draft) && key === scope + draft.id) drafts.push(draft);
    } catch {
      // A corrupt entry must not hide other recoverable receipts.
    }
  }
  return drafts.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function saveReceiptDraft(
  storage: Storage,
  scope: string,
  draft: ReceiptDraft,
) {
  const key = scope + draft.id;
  if (
    !draft.items.length &&
    !(draft.kind === "scan" && draft.invoice?.length)
  ) {
    storage.removeItem(key);
    return;
  }
  if (!validDraft(draft)) throw new Error("Invalid receipt draft");
  storage.setItem(key, JSON.stringify(draft));
}

// Group only for display. Serial, lot and expiry stay on the individual scans.
export function groupReceiptScans(
  items: ReceiptQueueItem[],
  issueReason?: (item: ReceiptQueueItem) => string,
) {
  const groups = new Map<string, ReceiptQueueItem[]>();
  for (const item of items) {
    const { qr, drug } = item;
    const key = issueReason?.(item)
      ? item.id
      : JSON.stringify([
          qr.pc,
          drug.drugMasterId,
          drug.priceMasterId,
          drug.selectedStockId,
          drug.virtualInsuranceCode || drug.insuranceCode,
          drug.name,
          drug.productTotalQuantity,
          !!drug.boxPackage,
          drug.boxPackageCount,
        ]);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

export function statementLines(content: ReceiptContent) {
  if (content.kind === "manual") {
    return content.items.map(({ candidate, packageCount }) => ({
      id: candidate.id,
      name: candidate.name,
      pc: candidate.pc,
      quantity: candidate.productTotalQuantity,
      count: packageCount,
      unit: "통",
      scans: [] as ReceiptQueueItem[],
    }));
  }
  return groupReceiptScans(content.items).map((scans) => {
    const { id, qr, drug } = scans[0];
    return {
      id,
      name: drug.name,
      pc: qr.pc,
      quantity: drug.productTotalQuantity,
      count: scans.length,
      unit: drug.boxPackage ? "박스" : "포장",
      scans,
    };
  });
}
