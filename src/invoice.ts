import type { ReceiptQueueItem } from "./App";

export type InvoiceLine = {
  id: string;
  name: string;
  lot: string;
  count: number;
  code?: string;
  // Older drafts used true for all remaining units on the line.
  deferred?: number | boolean;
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

export function invoiceErrors(row: InvoiceLine, found = 0) {
  const errors: Partial<Record<"name" | "count" | "code", string>> = {};
  if (typeof row.name !== "string" || !row.name.trim())
    errors.name = "약품명을 입력해 주세요.";
  if (row.count < found)
    errors.count = `이미 ${found}개를 담았어요. 수량을 ${found}개 이상 입력해 주세요.`;
  else if (!Number.isInteger(row.count) || row.count < 1 || row.count > 9999)
    errors.count = "수량을 1~9,999개로 입력해 주세요.";
  if (row.code && (typeof row.code !== "string" || !productCode.test(row.code)))
    errors.code =
      "보험코드 9자리 또는 표준코드 13~14자리를 숫자로 입력하거나 비워 주세요.";
  return errors;
}

export function validInvoiceLine(row: InvoiceLine) {
  return (
    typeof row?.id === "string" &&
    !!row.id &&
    typeof row.lot === "string" &&
    Object.keys(invoiceErrors(row)).length === 0
  );
}

export function invoiceProgress(
  lines: InvoiceLine[],
  queue: ReceiptQueueItem[],
) {
  const counts = new Map<string, { found: number; manual: number }>();
  for (const { invoiceId, invoiceManual } of queue) {
    if (!invoiceId) continue;
    const count = counts.get(invoiceId) ?? { found: 0, manual: 0 };
    count.found++;
    if (invoiceManual) count.manual++;
    counts.set(invoiceId, count);
  }
  return lines.map((line) => {
    const { found, manual } = counts.get(line.id) ?? { found: 0, manual: 0 };
    const reserved =
      line.deferred === true
        ? line.count
        : typeof line.deferred === "number" && Number.isInteger(line.deferred)
          ? line.deferred
          : 0;
    const pending = Math.max(
      0,
      Math.min(line.count - found, reserved - manual),
    );
    return {
      ...line,
      found,
      pending,
      available: Math.max(0, line.count - found - pending),
    };
  });
}

export function changeInvoiceDeferral(
  lines: InvoiceLine[],
  queue: ReceiptQueueItem[],
  id: string,
  delta: 1 | -1,
) {
  if (queue.some((item) => item.invoiceManual)) return lines;
  const current = invoiceProgress(lines, queue).find((r) => r.id === id);
  if (!current || (delta === 1 ? !current.available : !current.pending))
    return lines;
  return lines.map((line) => {
    if (line.id !== id) return line;
    const { deferred, ...rest } = line;
    const count = current.pending + delta;
    return count ? { ...rest, deferred: count } : rest;
  });
}

export function remainingInvoice(
  lines: InvoiceLine[],
  committed: ReceiptQueueItem[],
) {
  return invoiceProgress(lines, committed)
    .map(({ found, pending, available, deferred, ...line }) => ({
      ...line,
      count: line.count - found,
      ...(pending ? { deferred: pending } : {}),
    }))
    .filter((line) => line.count > 0);
}

export type InvoiceCorrection = Pick<InvoiceLine, "code" | "name" | "lot">;

export function correctInvoiceRow(
  lines: InvoiceLine[],
  queue: ReceiptQueueItem[],
  id: string,
  correction: InvoiceCorrection,
) {
  const guide = invoiceGuide(lines, queue);
  const row = guide.manual
    ? guide.nextManual
    : guide.openLots.find((r) => r.id === id);
  if (!row || row.id !== id) return lines;
  const { name, code, lot } = correction;
  if (name === row.name && code === row.code && lot === row.lot) return lines;
  return lines.flatMap((line) => {
    if (line.id !== id) return [line];
    const updated = { ...line, name, code, lot };
    if (!row.found) return [updated];
    // Keep packs in the queue attached to their original product and entry mode.
    return [
      {
        ...line,
        count: row.found,
        deferred: guide.manual ? row.found : undefined,
      },
      {
        ...updated,
        id: crypto.randomUUID(),
        count: line.count - row.found,
        deferred: row.pending || undefined,
      },
    ];
  });
}

// A code identifies the product even when the printed names differ. Without
// codes, group only identical names (including strength and dosage form).
const productKey = (row: InvoiceLine) =>
  row.code
    ? "code:" + normalizedCode(row.code)
    : row.name.trim()
      ? "name:" + compactName(row.name)
      : "row:" + row.id;

export function invoiceBatch<T extends InvoiceLine>(rows: T[], index: number) {
  if (!rows[index]) return [];
  const key = productKey(rows[index]);
  return rows.filter((r) => productKey(r) === key);
}

export function invoiceGuide(lines: InvoiceLine[], queue: ReceiptQueueItem[]) {
  const rows = invoiceProgress(lines, queue);
  // Keep the printed order for review, guiding products by first appearance.
  const openProducts = new Set(rows.filter((r) => r.available).map(productKey));
  const first = rows.findIndex((r) => openProducts.has(productKey(r)));
  const group = invoiceBatch(rows, first);
  const openLots = group.filter((r) => r.available > 0);
  const target = openLots[0];
  const lotOptions = new Map<
    string,
    { id: string; lot: string; remaining: number }
  >();
  for (const row of openLots) {
    const existing = lotOptions.get(row.lot);
    if (existing) existing.remaining += row.available;
    else
      lotOptions.set(row.lot, {
        id: row.id,
        lot: row.lot,
        remaining: row.available,
      });
  }
  const manual =
    !target &&
    rows.length > 0 &&
    !queue.some((item) => !item.invoiceManual) &&
    rows.some((r) => r.deferred);
  return {
    rows,
    target,
    group,
    openLots,
    lotOptions: [...lotOptions.values()],
    groupCount: group.reduce((n, r) => n + r.count, 0),
    groupFound: group.reduce((n, r) => n + r.found, 0),
    groupDeferred: group.reduce((n, r) => n + r.pending, 0),
    manual,
    nextManual: manual ? rows.find((r) => r.pending > 0) : undefined,
    total: rows.reduce((n, row) => n + row.count, 0),
    found: rows.reduce((n, row) => n + row.found, 0),
    deferred: rows.reduce((n, row) => n + row.pending, 0),
  };
}

const compactName = (v: string) =>
  v.normalize("NFKC").replace(/\s/g, "").toLowerCase();
const compactLot = (v: string) =>
  v
    .normalize("NFKC")
    .replace(/[\s._/-]/g, "")
    .toUpperCase();
const normalizedCode = (code?: string) =>
  code?.length === 14 ? code.replace(/^0/, "") : code;

export function manualCodeStatus(
  code: string | undefined,
  candidate: { insuranceCode: string; pc: string },
) {
  if (!code) return "missing";
  if (code.length === 9)
    return code === candidate.insuranceCode ? "insurance" : "mismatch";
  return normalizedCode(code) === normalizedCode(candidate.pc)
    ? "pc"
    : "mismatch";
}

function oneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length < b.length) return oneEdit(b, a);
  let i = 0;
  while (i < b.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + Number(a.length === b.length));
}

// These are review suggestions only. Do not write a guessed name or lot
// into the QR data. In particular, two different numeric batches stay distinct.
function similarLot(a: string, b: string) {
  a = compactLot(a);
  b = compactLot(b);
  if (!a || !b) return false;
  if (a === b) return true;
  // Even short lots can have a single OCR zero/letter-O substitution.
  if (a.length >= 3 && a.replace(/O/g, "0") === b.replace(/O/g, "0"))
    return true;
  if (Math.min(a.length, b.length) < 4 || (/^\d+$/.test(a) && /^\d+$/.test(b)))
    return false;
  const fold = (s: string) =>
    s
      .replace(/[OQD]/g, "0")
      .replace(/[IL]/g, "1")
      .replace(/Z/g, "2")
      .replace(/S/g, "5")
      .replace(/G/g, "6")
      .replace(/B/g, "8");
  if (a.length !== b.length) {
    return (
      Math.min(a.length, b.length) >= 7 &&
      oneEdit(a, b) &&
      a.replace(/\D/g, "") === b.replace(/\D/g, "")
    );
  }
  let changed = 0,
    other = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    changed++;
    if (fold(a[i]) !== fold(b[i])) {
      if (/\d/.test(a[i] + b[i])) return false;
      other++;
    }
  }
  return (
    changed <= Math.floor(a.length / 3) + Number(a.length >= 8) &&
    other <= Number(a.length >= 6)
  );
}

function similarName(a: string, b: string) {
  const clean = (s: string) =>
    compactName(s)
      .replace(/밀리그램/g, "mg")
      .replace(/마이크로그램/g, "mcg")
      .replace(/캅셀|캡셀/g, "캡슐")
      .replace(/[()[\]·]/g, "");
  a = clean(a);
  b = clean(b);
  if (!a || !b) return false;
  if (a === b) return true;
  // Strength, units, release characteristics and dosage form must agree.
  const details = (s: string) =>
    s
      .match(
        /\d+(?:[.,/]\d+)*|[a-z]+|서방|장용|캡슐|정|시럽|연고|크림|주사|액|산제/g,
      )
      ?.join("|");
  if (details(a) !== details(b)) return false;
  const length = Math.min(
    a.replace(/[^가-힣]/g, "").length,
    b.replace(/[^가-힣]/g, "").length,
  );
  return length >= 4 && oneEdit(a, b);
}

export function matchInvoice(
  lines: InvoiceLine[],
  queue: ReceiptQueueItem[],
  item: ReceiptQueueItem,
) {
  const { target: first, group, openLots } = invoiceGuide(lines, queue);
  if (!first) return { error: "모든 품목을 확인했어요" };
  const lot = item.qr.lot.trim();
  const exact = lot ? openLots.find((r) => r.lot === lot) : undefined;
  if (!exact && lot && group.some((r) => r.lot === lot))
    return {
      error: "이 제조번호는 이미 수량을 채웠거나 임의 처리로 표시했어요",
    };
  const similar =
    !exact && lot ? openLots.filter((r) => similarLot(r.lot, lot)) : [];
  if (new Set(similar.map((row) => row.lot)).size > 1)
    return {
      error: "비슷한 제조번호가 여러 개예요. 명세서의 제조번호를 확인해 주세요",
    };
  const target =
    exact ?? similar[0] ?? openLots.find((row) => !row.lot) ?? first;
  const code = normalizedCode(target.code);
  const exactCode = (value: string) =>
    value === item.qr.pc || value === item.drug.insuranceCode;
  if (code && !exactCode(code)) {
    const insurance = code.length === 9;
    const label = insurance ? "보험코드" : "표준코드";
    const scannedCode = insurance
      ? /^\d{9}$/.test(item.drug.insuranceCode)
        ? item.drug.insuranceCode
        : ""
      : item.qr.pc;
    const otherRow = lines.some((line) => {
      if (line.id === target.id) return false;
      const other = normalizedCode(line.code);
      return (
        (other
          ? exactCode(other)
          : compactName(line.name) === compactName(item.drug.name)) &&
        (!line.lot || line.lot === lot)
      );
    });
    const blocked =
      !item.drug.drugMasterId || !scannedCode
        ? `촬영한 약품의 ${label}를 확인할 수 없어요.`
        : otherRow
          ? "촬영한 약품은 명세서의 다른 행과 일치해요."
          : target.lot && target.lot !== lot
            ? lot
              ? "제조번호도 달라요."
              : "QR에서 제조번호를 읽지 못했어요."
            : !target.lot && !similarName(target.name, item.drug.name)
              ? "제조번호가 없고 약품명도 달라요."
              : "";
    return {
      error: `${label}를 확인해 주세요`,
      codeMismatch: { row: target, label, scannedCode, blocked },
    };
  }
  if (!item.drug.drugMasterId) return { error: "제품 정보를 확인할 수 없어요" };
  const nameDiff =
    !code && compactName(target.name) !== compactName(item.drug.name);
  const lotDiff = !!target.lot && target.lot !== lot;
  if (target.lot && !lot) return { error: "제조번호를 읽지 못했어요" };
  if (lotDiff && !similarLot(target.lot, lot))
    return { error: "제조번호가 달라요" };
  if (nameDiff && (!similarName(target.name, item.drug.name) || lotDiff))
    return { error: "약품명이 달라요", nameMismatch: target };
  if (nameDiff || lotDiff) {
    // Do not let an approximate match consume another row's exact scan.
    const belongsElsewhere = lines.some((row) => {
      if (row.id === target.id) return false;
      const otherCode = normalizedCode(row.code);
      const sameProduct = otherCode
        ? exactCode(otherCode)
        : compactName(row.name) === compactName(item.drug.name);
      return sameProduct && (row.lot === lot || (!row.lot && nameDiff));
    });
    if (belongsElsewhere)
      return {
        error: "다른 명세서 행과 일치해요. 지금 찾는 약품을 확인해 주세요",
      };
    return { confirm: target, review: lotDiff ? "lot" : "name" };
  }
  // The QR remains intact when the statement omits the lot. Box quantities
  // still require confirmation in receipt review before submission.
  return { auto: target };
}

export function invoiceMatchDetail(row: InvoiceLine, item: ReceiptQueueItem) {
  const scannedLot = item.qr.lot.trim();
  const code = normalizedCode(row.code);
  if (code && code !== item.qr.pc && code !== item.drug.insuranceCode)
    return `${code.length === 9 ? "보험코드" : "표준코드"} 직접 확인 · ${row.lot ? "제조번호 일치" : "제조번호 비교 생략"}`;
  if (row.lot) {
    return row.lot === scannedLot
      ? `제조번호 일치 · ${row.lot}`
      : `직접 확인 · QR 제조번호 ${scannedLot}`;
  }
  if (!row.code && compactName(row.name) !== compactName(item.drug.name))
    return "약품명 직접 확인 · 제조번호 비교 생략";
  const matched = !row.code
    ? "약품명"
    : row.code.length === 9
      ? "보험코드"
      : "표준코드";
  return `${matched} 일치 · 제조번호 비교 생략`;
}

const normalizeHeading = (label: string) =>
  label
    .normalize("NFKC")
    .replace(/[^가-힣a-z]/gi, "")
    .toUpperCase();
export function invoiceColumns(labels: string[]) {
  const headings = labels.map(normalizeHeading);
  const name = headings.findIndex((t) =>
    /^(?:품명|품목명|약품명|상품명|제품명|의약품명)/.test(t),
  );
  const qty = headings.findIndex(
    (t, i) =>
      quantityHeader.test(t) ||
      (/^(수람|수랑)$/.test(t) &&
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

type ReceiptHistory = {
  pc: string;
  insuranceCode: string;
  receiptType?: "QR" | "MANUAL";
  receivedAt: string;
};

export function invoiceSearchKeyword(value: string) {
  const digits = value.replace(/[\s-]/g, "");
  return productCode.test(digits) ? normalizedCode(digits)! : value.trim();
}

// One insurance code can cover several packs. A receipt for one PC must
// never promote every other pack carrying the same insurance code.
export function rankInvoiceCandidates<T extends InvoiceCandidate>(
  products: T[],
  histories: ReceiptHistory[],
  keyword: string,
) {
  const query = invoiceSearchKeyword(keyword);
  const byInsurance = /^\d{9}$/.test(query);
  const byPc = /^\d{13,14}$/.test(query);
  const recent = histories
    .filter((h) => h.receiptType === "QR" && h.pc)
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
    .map((h) => ({
      pc: invoiceSearchKeyword(h.pc),
      insurance: invoiceSearchKeyword(h.insuranceCode),
    }));
  return products
    .map((product) => {
      const pc = invoiceSearchKeyword(product.pc);
      const insurance = invoiceSearchKeyword(product.insuranceCode);
      const exact = byInsurance ? insurance === query : !byPc || pc === query;
      const index =
        exact && /^\d{13,14}$/.test(pc)
          ? recent.findIndex(
              (h) =>
                h.pc === pc &&
                (!h.insurance || !insurance || h.insurance === insurance),
            )
          : -1;
      return {
        product,
        rank: index < 0 ? (exact ? recent.length : recent.length + 1) : index,
        found: index >= 0,
      };
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ product, found }) =>
      found ? { ...product, recentlyReceived: true } : product,
    );
}

// A printed PC refers to a specific pack. Keep that precision when correcting it.
export function invoiceProductChoice(
  row: InvoiceLine,
  product: InvoiceCandidate,
) {
  const name = product.name.trim();
  const insurance = product.insuranceCode.replace(/[\s-]/g, "");
  const pc = normalizedCode(product.pc.replace(/[\s-]/g, ""));
  const hasPc = pc && /^\d{13,14}$/.test(pc);
  const byPack = (row.code?.length ?? 0) >= 13;
  const code =
    !byPack && /^\d{9}$/.test(insurance) ? insurance : hasPc ? pc : undefined;
  if (!code || !name || name === "미확인 약품") return;
  return { name, code: normalizedCode(row.code) === code ? row.code! : code };
}

// Certificates have no product code. Look up the printed name first. A
// distinctive suffix can still find candidates if the first syllables were
// misread. Never infer a code or automatically select a different strength.
export async function certificateNames(
  printed: string,
  search: (keyword: string, signal: AbortSignal) => Promise<InvoiceCandidate[]>,
  signal: AbortSignal,
) {
  const name = compactName(printed);
  if (!/^[가-힣]{3,30}$/.test(name)) return [];
  const terms = [name];
  if (name.length >= 6) terms.push(name.slice(2));
  for (const term of terms) {
    if (signal.aborted) break;
    const candidates = await search(term, signal).catch(() => []);
    const matching = candidates.filter(({ name: full }) => {
      const stem = compactName(full).slice(0, name.length);
      return stem === name || (term !== name && oneEdit(stem, name));
    });
    const names = [...new Set(matching.map((c) => c.name.trim()))];
    if (names.length) return names.slice(0, 6);
  }
  return [];
}

export async function invoiceNames(
  codes: string[],
  search: (keyword: string, signal: AbortSignal) => Promise<InvoiceCandidate[]>,
  signal: AbortSignal,
  progress?: (fraction: number) => void,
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
      progress?.(results.size / unique.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(unique.length, 3) }, next));
  return results;
}

// If a heading was lost during resizing, require multiple independent
// labels AND the relative widths of the surrounding printed cells.
// The caller must also check the actual rows before allowing review.
export function inferInvoiceColumns(labels: string[], widths: number[]) {
  const headings = labels.map(normalizeHeading);
  const name = /^(품명|품목명|약품명|상품명|제품명|의약품명)/;
  const lot = /(?:제조|제소|조)번호$|^LOT/;
  const forms = [
    {
      // Name, spec, total qty, unit price, amount, qty, expiry, lot, remarks
      widths: [1, 0.39, 0.23, 0.34, 0.43, 0.19, 0.29, 0.52, 0.3],
      titles: [
        name,
        /규격/,
        /총수/,
        /단가/,
        /금액/,
        quantityHeader,
        /기한/,
        lot,
        /비고|코드/,
      ],
      name: 0,
      code: 8,
      qty: 5,
      lot: 7,
    },
    {
      // Insurance code, maker, name, spec, qty, unit price, amount, lot, expiry
      widths: [0.28, 0.32, 1, 0.4, 0.21, 0.32, 0.35, 0.36, 0.33],
      titles: [
        /코드/,
        /제조사/,
        name,
        /규격/,
        quantityHeader,
        /단가/,
        /금액/,
        lot,
        /기한/,
      ],
      name: 2,
      code: 0,
      qty: 4,
      lot: 7,
    },
  ];
  for (const form of forms) {
    for (
      let start = 0;
      start + form.widths.length <= headings.length;
      start++
    ) {
      const base = widths[start + form.name];
      if (
        !base ||
        !form.widths.every(
          (v, i) => Math.abs(widths[start + i] / base / v - 1) < 0.32,
        )
      )
        continue;
      const hits = form.titles.map((pattern, i) =>
        pattern.test(headings[start + i]),
      );
      if (hits.filter(Boolean).length < (hits[form.name] ? 2 : 3)) continue;
      if (
        !hits[form.qty] &&
        !hits[form.lot] &&
        !hits[form.code] &&
        !hits[form.name]
      )
        continue;
      return {
        name: start + form.name,
        code: start + form.code,
        qty: start + form.qty,
        lot: start + form.lot,
      };
    }
  }
}

// A good name/quantity/code match does not mean the lot title was legible.
// Reconcile that partial result with the layout rather than losing a column.
export function resolveInvoiceColumns(labels: string[], widths: number[]) {
  const exact = invoiceColumns(labels);
  if (exact && exact.lot >= 0)
    return { ...exact, inferred: false, inferredLot: false };
  const layout = inferInvoiceColumns(labels, widths);
  const headings = labels.map(normalizeHeading);
  const plausibleLot = (i: number) =>
    i >= 0 &&
    i < headings.length &&
    !/(?:기한|기간|일자|수량|코드|금액|단가|규격|제조사|제조원|비고|세액|할인|원산지|적요|바코드)/.test(
      headings[i],
    );
  if (!exact) {
    if (!layout) return;
    const lot = plausibleLot(layout.lot) ? layout.lot : -1;
    return {
      ...layout,
      lot,
      inferred: true,
      inferredLot: lot >= 0 && !lotHeader.test(headings[lot]),
    };
  }
  const { code, qty, name } = exact;
  const sameLayout =
    layout &&
    layout.code === code &&
    layout.qty === qty &&
    layout.name === name;
  // Some cameras crop the first or last vertical line. In that case keep
  // the local expiry/lot/remarks sequence and check its width separately.
  const right = code > name;
  const slot = right ? code - 1 : qty + 3;
  const expiry = headings[slot + (right ? -1 : 1)] ?? "";
  const anchored =
    /(?:유효|사용|유통)?(?:기한|기간)/.test(expiry) &&
    (right ? slot === qty + 2 : headings[qty + 2] === "금액") &&
    widths[slot] >= widths[qty] * 1.2 &&
    widths[slot] <= widths[qty] * 3.8;
  const lot = (sameLayout || anchored) && plausibleLot(slot) ? slot : -1;
  return { ...exact, lot, inferred: false, inferredLot: lot >= 0 };
}

export function printedLot(value: string) {
  return (
    /^[A-Z0-9][A-Z0-9./-]{2,19}$/.test(value) &&
    /[0-9]/.test(value) &&
    !/^(?:19|20)\d{2}[./-]?(?:0[1-9]|1[0-2])[./-]?(?:0[1-9]|[12]\d|3[01])$/.test(
      value,
    ) &&
    !/^\d{2,4}[./-]\d{1,2}[./-]\d{1,2}$/.test(value)
  );
}

// Use physical slot coordinates: an empty line must not shift the next lot.
export function columnLots(tsv: string, count: number, slotHeight: number) {
  const values = Array<string>(count).fill("");
  for (const line of tsv.split(/\r?\n/)) {
    const cells = line.split("\t");
    if (cells[0] !== "5" || !cells[11]) continue;
    const top = Number(cells[7]),
      height = Number(cells[9]);
    const index = Math.floor((top + height / 2) / slotHeight);
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= count ||
      height < 10 ||
      top < index * slotHeight ||
      top + height > (index + 1) * slotHeight
    )
      continue;
    values[index] += cells[11].trim();
  }
  return values.map((value) => (printedLot(value) ? value : ""));
}

// Distinguish layouts by the relative widths of neighboring columns.
// Geometry only proposes a form: read its labels before accepting any data.
const formats = [
  {
    kind: "left",
    widths: [7, 9, 28, 12, 6, 9, 10, 10, 9],
    name: 2,
    qty: 4,
    lot: 7,
    code: 0,
    header: 0.034,
  },
  {
    kind: "stacked",
    widths: [3, 9, 26, 7, 8, 9, 9, 11, 14],
    name: 2,
    qty: 3,
    lot: 7,
    code: 6,
    header: 0.04,
  },
  {
    kind: "certificate",
    widths: [4, 26, 21, 8, 6, 11, 11, 9],
    name: 2,
    qty: 4,
    lot: 5,
    code: -1,
    header: 0.048,
  },
  {
    kind: "blocks",
    widths: [4, 10, 32, 9, 14, 9, 17],
    name: 2,
    qty: 4,
    lot: 6,
    code: -1,
    header: 0.048,
  },
] as const;
export function invoiceFormLayout<T extends { pos: number }>(
  edges: T[],
  w: number,
) {
  for (const f of formats) {
    // A separate manufacturer field may divide the name cell on the third line of a block.
    const options =
      f.kind === "blocks"
        ? [edges, ...edges.map((_, i) => edges.filter((_, j) => i !== j))]
        : [edges];
    for (const lines of options) {
      for (let i = 0; i + f.widths.length < lines.length; i++) {
        const width = lines[i + f.widths.length].pos - lines[i].pos;
        const scale = width / f.widths.reduce<number>((a, b) => a + b, 0);
        if (
          width > w * 0.64 &&
          f.widths.every(
            (v, j) =>
              Math.abs(
                (lines[i + j + 1].pos - lines[i + j].pos) / scale / v - 1,
              ) < 0.35,
          )
        ) {
          return { form: f, columns: lines.slice(i, i + f.widths.length + 1) };
        }
      }
    }
  }
  return { form: undefined, columns: edges };
}
