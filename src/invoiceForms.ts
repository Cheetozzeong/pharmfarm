import { PSM, type Worker } from "tesseract.js";
import { printedLot, invoiceFormLayout } from "./invoice";
import { rules } from "./invoiceGrid";

export type PrintedRow = {
  code: string;
  name?: string;
  count: number;
  lot: string;
  codeImage?: string;
  lotImage?: string;
  nameImage?: string;
  continuation?: boolean;
};

// Group adjacent columns of ink. The allowed gap is larger for heading
// words than for the individual characters in a product name.
function inkSpans(
  g: CanvasRenderingContext2D,
  gap: number,
  limit: number,
  minimum: number,
) {
  const { width, height } = g.canvas;
  const data = g.getImageData(0, 0, width, height).data;
  const spans: { x: number; end: number }[] = [];
  for (let x = 0; x < width; x++) {
    let ink = 0;
    for (let y = 0; y < height; y++)
      if (data[(y * width + x) * 4] < limit) ink++;
    if (ink < minimum) continue;
    let prev = spans[spans.length - 1];
    if (!prev || x - prev.end > gap) {
      prev = { x, end: x };
      spans.push(prev);
    }
    prev.end = x;
  }
  return spans;
}

export async function readOtherForms(
  canvas: HTMLCanvasElement,
  worker: Worker,
  progress: (v: number) => void,
): Promise<PrintedRow[]> {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { width: w, height: h } = canvas;
  const start = Math.round(h * 0.34),
    depth = Math.round(h * 0.35),
    mid = start + depth / 2;
  progress(14);
  const edges = rules(ctx, true, start, depth);
  const { form, columns } = invoiceFormLayout(edges, w);
  if (!form && edges.length > 3) return [];
  const span = Math.floor(w / 4);
  const strips = Array.from({ length: 4 }, (_, i) =>
    rules(ctx, false, span * i, span),
  );
  const desired = (form?.header ?? 0.036) * w;
  const pairs = strips[1].flatMap((a) =>
    strips[1]
      .filter(
        (b) =>
          a.pos > h * 0.14 &&
          a.pos < h * 0.55 &&
          Math.abs((b.pos - a.pos) / desired - 1) < 0.19 &&
          Math.abs(a.slope - b.slope) < 0.035,
      )
      .map((b) => ({ a, b, score: a.score + b.score })),
  );
  if (!pairs.length) return [];
  const part = document.createElement("canvas");
  const g = part.getContext("2d", { willReadFrequently: true })!;
  const pixel = ctx.getImageData(0, 0, w, h).data;
  function at(x: number, level: number) {
    const i = Math.min(3, Math.max(0, Math.floor(x / span)));
    const line = strips[i]
      .filter((l) => Math.abs(l.pos - level) < desired * 0.35)
      .sort((l, r) => r.score - l.score)[0];
    return line ? line.pos + (x - (i + 0.5) * span) * line.slope : level;
  }
  function bounds(col: number, y: number) {
    return [columns[col], columns[col + 1]].map(
      (l) => l.pos + (y - mid) * l.slope,
    );
  }
  function cell(col: number, y: number, top: number, bottom: number, pad = 5) {
    const [a, b] = bounds(col, y);
    return crop(a + pad, b - pad, top, bottom);
  }
  function crop(a: number, b: number, top: number, bottom: number) {
    const x = Math.round(a),
      y = Math.round(top),
      width = Math.round(b) - x,
      height = Math.round(bottom) - y;
    if (
      width < 5 ||
      height < 6 ||
      y < 0 ||
      bottom >= h ||
      x < 0 ||
      x + width > w
    )
      return false;
    part.width = width + 24;
    part.height = height + 24;
    g.fillStyle = "white";
    g.fillRect(0, 0, part.width, part.height);
    const image = g.createImageData(width, height);
    let ink = 0;
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const lum = pixel[4 * ((y + j) * w + x + i) + 1] ?? 255;
        const v = (lum - 112) * 2.3 + 120;
        const k = (j * width + i) * 4;
        image.data[k] = image.data[k + 1] = image.data[k + 2] = v;
        image.data[k + 3] = 255;
        if (lum < 105) ink++;
      }
    g.putImageData(image, 12, 12);
    return ink > 50;
  }
  async function text() {
    const { data } = await worker.recognize(part);
    return data.text.replace(/\s/g, "");
  }
  async function set(lang: string, chars = "") {
    await worker.reinitialize(lang);
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_LINE,
      tessedit_char_whitelist: chars,
    });
  }
  await set("kor");
  const digits = "0123456789";
  const letters = digits + "ABCDEFGHIJKLMNOPQRSTUVWXYZ-./";
  const blocks = form?.kind === "blocks",
    stacked = form?.kind === "stacked",
    left = form?.kind === "left";
  const candidates = pairs
    .filter(
      (p) =>
        !blocks ||
        (Math.abs((p.b.pos - p.a.pos) / desired - 1) < 0.12 &&
          p.a.score > span * 0.65 &&
          p.b.score > span * 0.65),
    )
    .sort((l, r) =>
      blocks || form?.kind === "certificate"
        ? l.a.pos - r.a.pos
        : r.score - l.score,
    );
  for (const { a, b } of candidates.slice(0, 6)) {
    const center = (a.pos + b.pos) / 2;
    const delta = b.pos - a.pos;
    if (!form) {
      if (!crop(w * 0.025, w * 0.98, a.pos + 10, b.pos - 14)) continue;
      const label = await text();
      if (
        !/품명|품목명|제품명/.test(label) ||
        !/수량/.test(label) ||
        !/보험코드/.test(label)
      )
        continue;
      // Locate word groups between the two rules on a table with no vertical borders.
      const words = inkSpans(g, delta * 0.5, 90, 5)
        .filter((v) => v.end - v.x > delta * 0.45)
        .map((v) => Math.round((v.x + v.end) / 2 - 12 + w * 0.025));
      if (words.length !== 6) continue;
      await set("eng", digits);
      progress(31);
      const result: PrintedRow[] = [];
      for (let i = 0; i < 40; i++) {
        const y =
          b.pos + b.slope * (words[5] - span * 1.5) + delta * (i + 0.45) * 0.91;
        if (
          !isolate(
            g,
            pixel,
            w,
            h,
            words[5] - delta * 1.36,
            words[5] + delta * 1.4,
            y,
            delta * 0.41,
          )
        )
          break;
        const code = await text(),
          codeImage = part.toDataURL("image/jpeg", 0.95);
        const qy = y + b.slope * (words[2] - words[5]);
        const count = isolate(
          g,
          pixel,
          w,
          h,
          words[2] - delta * 0.75,
          words[2] + delta * 1.18,
          qy,
          delta * 0.4,
        )
          ? await text()
          : "";
        if (!/^\d{9}$/.test(code)) continue;
        result.push({
          code,
          codeImage,
          lot: "",
          count: /^[1-9]\d{0,3}$/.test(count) ? Number(count) : 0,
        });
      }
      progress(82);
      return result;
    }
    let hits = 0;
    for (const [col, pattern] of [
      [form.qty, /수량|수랑/],
      [form.lot, /제조|번호/],
      [form.name, /품명|제품/],
    ] as const) {
      const i = blocks ? col - 1 : col;
      const x = bounds(i, center).reduce((a, b) => a + b) / 2;
      const top = at(x, a.pos),
        bottom = at(x, b.pos);
      const split = stacked && col !== form.qty;
      if (
        !cell(i, center, top + 8, split ? (top + bottom) / 2 - 5 : bottom - 8)
      )
        continue;
      const label = await text();
      if (pattern.test(label)) hits++;
    }
    if (hits < 2) continue;
    progress(31);
    // Stacked headers pair an insurance code with its classification and a
    // lot with its expiry. Block forms repeat labels on every third line.
    const pitch = delta * (blocks ? 3 : stacked ? 1.35 : left ? 0.99 : 1.07);
    const origin = (i: number) =>
      at(bounds(i, center).reduce((a, b) => a + b) / 2, blocks ? a.pos : b.pos);
    const lines = Array.from(
      { length: Math.min(40, Math.floor((h - b.pos) / pitch) + 1) },
      (_, i) => i,
    );
    function extract(
      col: number,
      i: number,
      offset: number,
      size: number,
      extra = 0,
    ) {
      const level = origin(col) + pitch * i;
      const y = level + (blocks ? delta : pitch) * offset;
      const [l, r] = bounds(col, y);
      return isolate(
        g,
        pixel,
        w,
        h,
        l + 4,
        r - 3 + extra,
        y,
        (blocks ? delta : pitch) * size,
      );
    }
    const rows: (PrintedRow & { i: number })[] = [];
    await set("eng", digits);
    let empty = 0;
    for (const i of lines) {
      progress(31 + Math.floor((30 * i) / lines.length));
      const qPrinted = extract(form.qty, i, left ? 0.6 : 0.5, 0.43);
      let q = qPrinted ? await text() : "";
      if (!q) {
        const top = origin(form.qty) + pitch * i;
        if (left) {
          const cy = top + pitch * 0.6;
          const [l, r] = bounds(form.qty, cy);
          if (
            isolate(
              g,
              pixel,
              w,
              h,
              Math.max(l + 7, r - 95),
              r - 4,
              cy,
              pitch * 0.42,
              75,
            )
          )
            q = await text();
        }
        const len = blocks ? delta : pitch;
        if (!q && cell(form.qty, top + len / 2, top + 9, top + len - 9, 7))
          q = await text();
      }
      const printed =
        form.code >= 0 &&
        extract(form.code, i, stacked ? 0.25 : 0.78, stacked ? 0.21 : 0.37);
      const codeImage = printed
        ? part.toDataURL("image/jpeg", 0.95)
        : undefined;
      const c = printed ? await text() : "";
      if ((form.code >= 0 && !printed) || (!q && !c)) {
        if (++empty >= 2) break;
        continue;
      }
      empty = 0;
      if (form.code >= 0 && !/^\d{8,10}$/.test(c)) continue;
      rows.push({
        i,
        code: c.length === 9 ? c : "",
        lot: "",
        count: /^[1-9]\d{0,3}$/.test(q) ? Number(q) : 0,
        codeImage,
      });
    }
    progress(66);
    await set("eng", letters);
    for (const row of rows) {
      if (
        !extract(
          form.lot,
          row.i,
          stacked ? 0.25 : 0.5,
          stacked ? 0.21 : 0.4,
          left ? 29 : 0,
        )
      )
        continue;
      row.lotImage = part.toDataURL("image/jpeg", 0.95);
      row.lot = await text();
      if (form.code < 0) {
        const second = scaleCrop(part, blocks ? 1.5 : 1.25, 1);
        await worker.setParameters({
          tessedit_pageseg_mode: blocks ? PSM.SINGLE_LINE : PSM.SINGLE_WORD,
        });
        const alt = (await worker.recognize(second)).data.text.replace(
          /\s/g,
          "",
        );
        if (printedLot(alt) && (!row.lot || alt.length === row.lot.length))
          row.lot = alt;
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
      }
    }
    progress(76);
    if (form.code < 0) {
      await set("kor");
      for (const row of rows) {
        if (
          extract(form.name, row.i, blocks ? 0.5 : 0.32, blocks ? 0.4 : 0.23)
        ) {
          row.nameImage = part.toDataURL("image/jpeg", 0.95);
          await worker.setParameters({
            tessedit_pageseg_mode: PSM.SINGLE_WORD,
          });
          const raw = await text();
          row.name = raw.match(/[가-힣]{2,}/)?.[0] ?? "";
          if (!blocks) {
            const spans = inkSpans(g, 6, 130, 2);
            // Hangul is fixed pitch. Exclude the Latin pack size and the line of manufacturer text.
            const widths = spans
              .slice(0, 5)
              .map((s) => s.end - s.x)
              .sort((a, b) => a - b);
            const unit = widths[2];
            const cut = spans.find(
              (r, i) =>
                i >= 3 &&
                (r.end - r.x < unit * 0.62 ||
                  r.end - r.x > unit * 1.22 ||
                  r.x - spans[i - 1].end > unit * 0.68),
            );
            if (cut) {
              g.fillStyle = "white";
              g.fillRect(cut.x - 2, 0, part.width, part.height);
              const cropped = scaleCrop(part, 1.2, 1.45, cut.x + 9);
              const word = (await worker.recognize(cropped)).data.text
                .replace(/\s/g, "")
                .match(/[가-힣]{2,}/)?.[0];
              if (word) row.name = word;
            }
          }
        }
      }
    }
    progress(82);
    return rows
      .filter(
        (r) =>
          r.code ||
          ((r.nameImage || r.codeImage) && printedLot(r.lot) && r.count),
      )
      .map(({ i, ...row }) => row);
  }
  return [];
}

// Crop a text line by its actual baseline. Numbers may touch either rule,
// or be printed just across a vertical divider in a narrow lot cell.
export function isolate(
  g: CanvasRenderingContext2D,
  pixel: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  x1: number,
  cy: number,
  radius: number,
  threshold = 109,
) {
  const part = g.canvas;
  const x = Math.round(x0),
    y = Math.round(cy - radius),
    width = Math.round(x1) - x,
    height = Math.round(radius * 2);
  if (
    width < 10 ||
    height < 8 ||
    y < 0 ||
    y + height >= h ||
    x < 0 ||
    x + width > w
  )
    return false;
  const gray = new Uint8Array(width * height);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++)
      gray[j * width + i] = pixel[((y + j) * w + x + i) * 4 + 1] ?? 255;
  const erase = (
    count: number,
    stride: number,
    offset: number,
    min: number,
  ) => {
    let start = 0;
    for (let i = 0; i <= count; i++) {
      if (i < count && gray[offset + stride * i] < threshold + 12) continue;
      if (i - start > min)
        for (let k = start; k < i; k++) gray[offset + stride * k] = 255;
      start = i + 1;
    }
  };
  for (let j = 0; j < height; j++) erase(width, 1, j * width, width * 0.42);
  for (let i = 0; i < width; i++)
    erase(height, width, i, Math.max(43, height * 0.63));
  const lines: { top: number; bottom: number; ink: number }[] = [];
  for (let j = 0; j < height; j++) {
    let ink = 0;
    for (let i = 0; i < width; i++) if (gray[j * width + i] < threshold) ink++;
    if (ink < Math.max(2, width * 0.013) || ink > width * 0.74) continue;
    let last = lines[lines.length - 1];
    if (!last || j - last.bottom > 4) {
      last = { top: j, bottom: j, ink: 0 };
      lines.push(last);
    }
    last.bottom = j;
    last.ink += ink;
  }
  const line = lines
    .filter((l) => l.bottom - l.top >= 13 && l.ink >= 66)
    .sort((a, b) => b.ink - a.ink)[0];
  if (!line) return false;
  const { top, bottom } = line;
  let left = width,
    right = -1;
  for (let i = 0; i < width; i++) {
    let ink = 0;
    for (let j = top; j <= bottom; j++)
      if (gray[j * width + i] < threshold) ink++;
    if (ink >= 3) {
      left = Math.min(left, i);
      right = i;
    }
  }
  if (right - left < 4) return false;
  part.width = right - left + 33;
  part.height = bottom - top + 33;
  g.fillStyle = "white";
  g.fillRect(0, 0, part.width, part.height);
  const image = g.createImageData(right - left + 1, bottom - top + 1);
  for (let j = top; j <= bottom; j++)
    for (let i = left; i <= right; i++) {
      const v = (gray[j * width + i] - threshold) * 2 + 128,
        k = ((j - top) * image.width + i - left) * 4;
      image.data[k] = image.data[k + 1] = image.data[k + 2] = v;
      image.data[k + 3] = 255;
    }
  g.putImageData(image, 16, 16);
  return true;
}

export function scaleCrop(
  input: HTMLCanvasElement,
  sx: number,
  sy: number,
  end = input.width,
  contrast = false,
) {
  const out = document.createElement("canvas");
  const w = end - 24,
    h = input.height - 20;
  out.width = Math.round(w * sx) + 32;
  out.height = Math.round(h * sy) + 32;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, out.width, out.height);
  if (contrast) ctx.filter = "contrast(240%)";
  ctx.drawImage(input, 12, 10, w, h, 16, 16, w * sx, h * sy);
  return out;
}
