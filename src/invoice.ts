import type { ReceiptQueueItem } from "./App";

export type InvoiceLine = {
  id: string;
  name: string;
  lot: string;
  count: number;
  code?: string;
  deferred?: boolean;
};

type ReadLine = Omit<InvoiceLine, "id">;
const productCode = /^(?:\d{9}|\d{13,14})$/;
const lotToken = /^[A-Za-z0-9][A-Za-z0-9./_-]*$/;
const numberToken = /^([1-9]\d{0,3})(?:개|통|병|박스|EA|BOX)?$/i;
const lotHeader = /^(?:제조번호|제조로트|로트번호|LOT(?:NO\.?)?|BATCH)$/i;
const quantityHeader = /^(?:수량|입고수량|거래수량|QTY)$/i;

export function parseInvoice(text: string) {
  const rows: ReadLine[] = [];
  let lotIndex = -1,
    qtyIndex = -1,
    nameIndex = -1,
    columns = 0;
  for (const raw of text.normalize("NFKC").split(/\r?\n/)) {
    const cells = raw.split("\t").map((value) => value.trim());
    if (cells.length === 4 && productCode.test(cells[0])) {
      const [code, name, lot, qty] = cells;
      rows.push({
        code,
        name,
        lot: lot === "-" ? "" : lot,
        count: Number(qty.match(numberToken)?.[1] || 0),
      });
      continue;
    }
    if (
      cells.length === 3 &&
      /[가-힣a-z]/i.test(cells[0]) &&
      numberToken.test(cells[2])
    ) {
      rows.push({
        name: cells[0],
        lot: cells[1] === "-" ? "" : cells[1],
        count: Number(cells[2].match(numberToken)?.[1]),
      });
      continue;
    }
    const line = raw
      .trim()
      .replace(/제\s*조\s*번\s*호/g, "제조번호")
      .replace(/수\s*량/g, "수량")
      .replace(/(약품|제품|상품|품목|품)\s*명/g, "$1명")
      .replace(/lot\s*no\.?/gi, "LOT")
      .replace(/[,，](?=\d{3}(?:\D|$))/g, "");
    const tokens = line.split(/[\s|,;]+/).filter(Boolean);
    if (
      tokens.some((t) => lotHeader.test(t)) &&
      tokens.some((t) => quantityHeader.test(t))
    ) {
      columns = tokens.length;
      lotIndex = tokens.findIndex((t) => lotHeader.test(t));
      qtyIndex = tokens.findIndex((t) => quantityHeader.test(t));
      nameIndex = tokens.findIndex((t) =>
        /^(?:약품명|제품명|상품명|품명|품목명|의약품명)$/.test(t),
      );
      continue;
    }
    if (
      tokens.length < 2 ||
      /^(?:합계|소계|공급자|거래명세|사업자|부가세|총액|거래처|전화|주소)/.test(
        line,
      )
    )
      continue;
    // Right alignment lets product names span several words in a printed table.
    const offset = tokens.length - columns;
    const indexOf = (i: number) => (i > nameIndex ? i + offset : i);
    const table = columns > 0 && offset >= 0 && nameIndex >= 0;
    const labeled = tokens.findIndex((t) =>
      lotHeader.test(t.replace(/:$/, "")),
    );
    let lotAt = table
      ? indexOf(lotIndex)
      : labeled >= 0
        ? labeled + 1
        : tokens.findIndex(
            (token, i) =>
              i > 0 &&
              lotToken.test(token) &&
              /\d/.test(token) &&
              /[a-z]/i.test(token) &&
              !/^\d+(?:mg|ml|g|mcg|IU|EA|T|C|cap|tab|kg)$/i.test(token),
          );
    if (lotAt < 0 && tokens.length === 3 && /^\d{3,}$/.test(tokens[1]))
      lotAt = 1;
    const lot = tokens[lotAt];
    if (
      !lot ||
      (lot !== "-" && !lotToken.test(lot)) ||
      /^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/.test(lot)
    )
      continue;
    const qtyAt = table
      ? indexOf(qtyIndex)
      : tokens.findIndex((t) => quantityHeader.test(t.replace(/:$/, ""))) + 1 ||
        lotAt + 1;
    const count = Number(tokens[qtyAt]?.match(numberToken)?.[1] ?? 0);
    const code = tokens.find((t, i) => i !== lotAt && productCode.test(t));
    const words = table
      ? tokens.slice(nameIndex, nameIndex + offset + 1)
      : tokens.slice(0, labeled >= 0 ? labeled : lotAt);
    const name = words
      .filter((t) => t !== code)
      .join(" ")
      .replace(/^\d+[.)]?\s+/, "")
      .trim();
    if (/[가-힣a-z]/i.test(name))
      rows.push({
        name,
        lot: lot === "-" ? "" : lot,
        count,
        ...(code ? { code } : {}),
      });
  }
  return rows;
}

export function validInvoiceLine(row: InvoiceLine) {
  return (
    typeof row?.id === "string" &&
    !!row.id &&
    typeof row.name === "string" &&
    !!row.name.trim() &&
    typeof row.lot === "string" &&
    Number.isInteger(row.count) &&
    row.count > 0 &&
    row.count <= 9999 &&
    (!row.code || (typeof row.code === "string" && productCode.test(row.code)))
  );
}

export function invoiceProgress(
  lines: InvoiceLine[],
  queue: ReceiptQueueItem[],
) {
  const counts = new Map<string, number>();
  for (const { invoiceId } of queue) {
    if (invoiceId) counts.set(invoiceId, (counts.get(invoiceId) || 0) + 1);
  }
  return lines.map((line) => ({ ...line, found: counts.get(line.id) || 0 }));
}

export function remainingInvoice(
  lines: InvoiceLine[],
  committed: ReceiptQueueItem[],
) {
  return invoiceProgress(lines, committed)
    .map(({ found, ...line }) => ({ ...line, count: line.count - found }))
    .filter((line) => line.count > 0);
}

const korean = new Intl.Collator("ko-KR", {
  numeric: true,
  sensitivity: "base",
});
export function sortInvoice(lines: InvoiceLine[]) {
  return [...lines].sort((a, b) =>
    korean.compare(a.name.trim(), b.name.trim()),
  );
}

export function invoiceGuide(lines: InvoiceLine[], queue: ReceiptQueueItem[]) {
  const rows = invoiceProgress(sortInvoice(lines), queue);
  const missing = rows.filter((r) => r.found < r.count);
  const target = missing.find((r) => !r.deferred);
  const deferred = missing.filter((r) => r.deferred);
  const manual =
    !target &&
    rows.length > 0 &&
    !queue.some((item) => !item.invoiceManual) &&
    rows.some((r) => r.deferred);
  return {
    rows,
    target,
    manual,
    nextManual: manual ? deferred[0] : undefined,
    total: rows.reduce((n, row) => n + row.count, 0),
    found: rows.reduce((n, row) => n + row.found, 0),
    deferred: deferred.reduce((n, row) => n + row.count - row.found, 0),
  };
}

export function matchInvoice(
  lines: InvoiceLine[],
  queue: ReceiptQueueItem[],
  item: ReceiptQueueItem,
) {
  const { target } = invoiceGuide(lines, queue);
  if (!target) return { error: "모든 품목을 확인했어요" };
  const lot = item.qr.lot.trim();
  if (target.lot && !lot) return { error: "제조번호를 읽지 못했어요" };
  if (target.lot && target.lot !== lot) return { error: "제조번호가 달라요" };
  const code =
    target.code?.length === 14 ? target.code.replace(/^0/, "") : target.code;
  const name = (v: string) =>
    v.normalize("NFKC").replace(/\s/g, "").toLowerCase();
  const codeMatch = code === item.qr.pc || code === item.drug.insuranceCode;
  if (code && !codeMatch) return { error: "지금 찾는 약품이 아니에요" };
  if (!code && name(target.name) !== name(item.drug.name))
    return { error: "약품명이 달라요. 명세서를 확인해 주세요" };
  if (!item.drug.drugMasterId) return { error: "제품 정보를 확인할 수 없어요" };
  if (!target.lot || item.drug.boxPackage) return { confirm: target };
  return { auto: target };
}

export function invoiceColumns(labels: string[]) {
  const headings = labels.map((label) =>
    label
      .normalize("NFKC")
      .replace(/[^가-힣a-z]/gi, "")
      .toUpperCase(),
  );
  const name = headings.findIndex((t) =>
    /^(?:품명|품목명|약품명|상품명|제품명|의약품명)/.test(t),
  );
  const qty = headings.findIndex(
    (t, i) =>
      quantityHeader.test(t) ||
      (t === "수람" &&
        headings[i - 1] === "금액" &&
        headings[i + 1]?.includes("기한")),
  );
  const lot = headings.findIndex(
    (t) => lotHeader.test(t) || /(?:제소|조)번호$/.test(t),
  );
  let code = headings.findIndex((t) =>
    /(?:보험|험|급여|제품|약품|표준)코드$/.test(t),
  );
  if (code < 0) code = headings.indexOf("비고");
  // On forms with the insurance code in the remarks column, the first
  // printed code can obscure the heading itself. Verify its contents later.
  if (
    code < 0 &&
    lot === labels.length - 2 &&
    qty >= 0 &&
    qty < lot &&
    headings.includes("금액")
  )
    code = lot + 1;
  if (name < 0 || qty < 0 || code < 0) return;
  return { name, qty, lot, code };
}

export function invoiceTotals(rows: InvoiceLine[]) {
  return {
    products: new Set(rows.map((row) => row.code || row.name.trim() || row.id))
      .size,
    total: rows.every((row) => row.count > 0)
      ? rows.reduce((sum, row) => sum + row.count, 0)
      : undefined,
  };
}

type InvoiceCandidate = { insuranceCode: string; pc: string; name: string };
export async function invoiceNames(
  codes: string[],
  search: (keyword: string, signal: AbortSignal) => Promise<InvoiceCandidate[]>,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  const unique = [...new Set(codes.filter((c) => productCode.test(c)))];
  const results = new Map<string, string[]>();
  let cursor = 0;
  async function next() {
    while (cursor < unique.length && !signal.aborted) {
      const code = unique[cursor++];
      let matches: InvoiceCandidate[] = [];
      try {
        matches = await search(code, signal);
      } catch {
        // A failed lookup should leave only this product for review.
      }
      if (signal.aborted) return;
      const exact = matches.filter(
        (c) =>
          (code.length === 9 ? c.insuranceCode : c.pc)?.replace(
            /[\s-]/g,
            "",
          ) === code,
      );
      results.set(code, [
        ...new Set(
          exact
            .map((c) => c.name.trim())
            .filter((n) => n && n !== "미확인 약품"),
        ),
      ]);
      progress(results.size / unique.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(unique.length, 3) }, next));
  return results;
}
