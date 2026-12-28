import {
  readOtherForms,
  isolate,
  scaleCrop,
  type PrintedRow,
} from "./invoiceForms";
import { columnLots, printedLot } from "./invoice";
import { findGrid } from "./invoiceGrid";
import { PSM, type Worker } from "tesseract.js";
type Band = { top: number; bottom: number };
function bands(
  ctx: CanvasRenderingContext2D,
  x: number,
  w: number,
  y: number,
  h: number,
) {
  const rows: Band[] = [];
  const data = ctx.getImageData(x, y, w, h).data;
  let last = -10;
  for (let i = 0; i < h; i++) {
    let hits = 0;
    for (let j = 0; j < w; j++) if (data[(i * w + j) * 4] < 128) hits++;
    if (hits < Math.max(3, w * 0.1) || hits > w * 0.85) continue;
    if (i - last > 5) rows.push({ top: i + y, bottom: i + y });
    rows[rows.length - 1].bottom = i + y;
    last = i;
  }
  return rows.filter(
    (row) => row.bottom - row.top > 10 && row.bottom - row.top < 64,
  );
}

// Reduce uneven paper shading and fine ruling before detecting the rows.
function threshold(ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = ctx.canvas;
  const image = ctx.getImageData(0, 0, w, h);
  const pixels = image.data;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) gray[i] = pixels[i * 4 + 1];
  for (let i = 0; i < gray.length; i++) {
    const bg = Math.max(
      gray[i - 11] || 0,
      gray[i + 11] || 0,
      gray[i - 10 * w] || 0,
      gray[i + 10 * w] || 0,
    );
    const ink = gray[i] < bg * 0.64;
    pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = ink ? 0 : 255;
  }
  // Suppress long rulings without dropping the entire text baseline.
  for (let y = 0; y < h; y++) {
    let start = 0;
    for (let x = 0; x <= w; x++) {
      if (x < w && !pixels[(y * w + x) * 4]) continue;
      if (x - start > 60)
        for (let i = start; i < x; i++)
          pixels.fill(255, (y * w + i) * 4, (y * w + i) * 4 + 4);
      start = x + 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let start = 0;
    for (let y = 0; y <= h; y++) {
      if (y < h && !pixels[(y * w + x) * 4]) continue;
      if (y - start > 70)
        for (let i = start; i < y; i++)
          pixels.fill(255, (i * w + x) * 4, (i * w + x) * 4 + 4);
      start = y + 1;
    }
  }
  ctx.putImageData(image, 0, 0);
}

type Row = {
  code: string;
  band: Band;
  lot: string;
  qty: string;
  lotImage?: string;
  codeImage?: string;
  continuation?: boolean;
};
const middle = (b: Band) => (b.top + b.bottom) / 2;
export async function readTable(
  canvas: HTMLCanvasElement,
  worker: Worker,
  progress: (value: number) => void,
): Promise<PrintedRow[]> {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { height: h, width: w } = canvas;
  const other = await readOtherForms(canvas, worker, progress);
  if (other.length) return other;
  const grid = await findGrid(ctx, worker, progress);
  if (!grid) return [];
  const { code, qty, lot, right, cellHeight, name } = grid;
  // Keep the original for a second pass on cells touching a ruling, and
  // to show the printed lot beside the editable value on this device.
  const original = ctx.getImageData(0, 0, w, h);
  threshold(ctx);
  const part = document.createElement("canvas");
  const target = part.getContext("2d", { willReadFrequently: true })!;
  async function read(
    col: "code" | "qty" | "lot",
    band: Band,
    raw = false,
    trim = 0,
  ) {
    const mid = middle(band),
      column = grid![col];
    if (!column) return "";
    let [left, end] = column.bounds(mid);
    const overlap = right && band.bottom - band.top > 34;
    let top = band.top - 5,
      bottom = band.bottom + 7;
    if (col === "code") {
      if (right) {
        if (lot && lot.bounds(mid)[1] === left)
          end = Math.min(end - 5, left + (left - lot.bounds(mid)[0]) * 0.55);
        left -= 6;
      } else {
        left -= 3;
        end -= trim === 2 ? 1 : 2;
      }
    } else if (col === "qty") {
      left = Math.max(left + 6, end - 96);
      end -= 6;
      const offset = right
        ? overlap
          ? 32
          : Math.min(32, Math.max(12, qty.top - code.top + 6))
        : 10 - 100 * (mid / h - 0.36);
      top = Math.round(mid + offset - 27);
      bottom = top + 54;
      if (overlap) top = bottom - 31;
      else if (trim) {
        // Isolate the right-aligned digit when the first row touches a rule.
        left = Math.max(left, end - 69);
        top += 7;
        bottom -= 6;
      }
    } else {
      left += right ? 6 : 10;
      end += right ? -5 : 20;
      if (right && !overlap) {
        top = Math.round(mid - 16);
        bottom = top + 51;
      } else {
        const y = Math.round(mid + (right ? 10 : -150 * (mid / h - 0.36)));
        const local = bands(
          ctx,
          Math.round(left),
          Math.round(end - left),
          y - 40,
          80,
        );
        const line = local.sort(
          (a, b) => b.bottom - b.top - (a.bottom - a.top),
        )[0];
        if (!line) return "";
        top = line.top - 4;
        bottom = line.bottom + 5;
        if (overlap && bottom - top > 38) top = bottom - 32;
      }
    }
    left = Math.round(left);
    const width = Math.round(end) - left;
    if (width <= 0) return "";
    part.width = width + 28;
    part.height = bottom - top + 24;
    target.fillStyle = "white";
    target.fillRect(0, 0, part.width, part.height);
    if (raw)
      target.putImageData(
        original,
        14 - left,
        12 - top,
        left,
        top,
        width,
        bottom - top,
      );
    else
      target.drawImage(
        canvas,
        left,
        top,
        width,
        bottom - top,
        14,
        12,
        width,
        bottom - top,
      );
    const bitmap = target.getImageData(0, 0, part.width, part.height);
    const step = 4 * part.width,
      p = bitmap.data;
    let ink = 0;
    if (raw) {
      for (let i = 0; i < p.length; i += 4) {
        const gray = 0.213 * p[i] + 0.715 * p[i + 1] + 0.072 * p[i + 2];
        const contrast = col === "code" ? 4 : 1.8;
        p[i] = p[i + 1] = p[i + 2] = 128 + (gray - 128) * contrast;
      }
      target.putImageData(bitmap, 0, 0);
      const straight = document.createElement("canvas");
      straight.width = part.width;
      straight.height = part.height + 20;
      const g = straight.getContext("2d")!;
      g.fillStyle = "white";
      g.fillRect(0, 0, straight.width, straight.height);
      g.setTransform(1, 0.04, -code.slope, 1, 4, 2);
      g.drawImage(part, 0, 0);
      g.resetTransform();
      if (trim && col === "code") g.fillRect(0, 0, trim, straight.height);
      const { data } = await worker.recognize(straight);
      return data.text.replace(/\s/g, "");
    }
    const bw = p.slice();
    for (let i = step * 3; i < bw.length - step * 3; i += 4) {
      if (bw[i]) continue;
      const thin = (d: number) =>
        (bw[i - d] && bw[i + 2 * d]) || (bw[i + d] && bw[i - 2 * d]);
      if (thin(4) || thin(step)) p.fill(255, i, i + 3);
      else ink++;
    }
    if (ink < 40 || (col === "lot" && ink < 110)) return "";
    if (col === "qty" || (col === "code" && (right || trim)) || overlap)
      target.putImageData(bitmap, 0, 0);
    const { data } = await worker.recognize(part);
    return data.text.replace(/\s/g, "");
  }
  progress(31);
  await worker.reinitialize("eng");
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: "0123456789",
  });
  const [a, b] = code.bounds(h * 0.5);
  const start = Math.round(code.top + cellHeight * 0.58);
  const lines = bands(
    ctx,
    Math.round(a + 22),
    Math.round((b - a) * 0.63),
    start,
    Math.min(h - start, Math.round(h * 0.57)),
  ).slice(0, 40);
  const rows: Row[] = [];
  for (const [i, band] of lines.entries()) {
    let value =
      right && code.bounds(middle(band))[1] < w
        ? await read("code", band, true, code.slope > 0.09 ? 22 : 20)
        : await read("code", band);
    if (!/^\d{9}$/.test(value))
      value = await read("code", band, right, right ? 24 : 1);
    if (right && !/^\d{9}$/.test(value)) value = await read("code", band);
    if (!right && value.length === 8)
      value = await read("code", band, false, 2);
    if (/^\d{9}$/.test(value))
      rows.push({ code: value, band, lot: "", qty: "" });
    else if (/^\d{8,10}$/.test(value))
      rows.push({ code: "", band, lot: "", qty: "" });
    progress(31 + Math.round((21 * (i + 1)) / lines.length));
  }
  if (!rows.some((r) => r.code)) return [];
  const gaps = rows
    .slice(1)
    .map((row, i) => middle(row.band) - middle(rows[i].band))
    .sort((a, b) => a - b);
  const pitch = gaps[Math.floor((gaps.length - 1) / 2)];
  const blank = (x: number, end: number, mid: number) => {
    const pixels = ctx.getImageData(
      Math.round(x) + 10,
      Math.round(mid) - 18,
      Math.max(1, Math.round(end - x) - 20),
      36,
    ).data;
    let n = 0;
    for (let i = 0; i < pixels.length; i += 4) if (!pixels[i]) n++;
    return n < 100;
  };
  // The high threshold used to suppress fine grid lines may also remove
  // lightly printed lot text. Measure contrast on the unfiltered paper.
  function lotStrip(mid: number) {
    if (!lot) return;
    const [l, r] = lot.bounds(mid);
    const offset = right ? 10 : -150 * (mid / h - 0.36);
    const left = Math.max(0, Math.round(l) + 6),
      top = Math.round(mid + offset) - 23;
    const width = Math.min(w, Math.round(r) - 6) - left;
    if (width < 30 || top < 0 || top + 46 > h) return;
    const hist = new Uint32Array(256);
    for (let y = top + 7; y < top + 39; y++)
      for (let x = left + 5; x < left + width - 5; x++)
        hist[original.data[(y * w + x) * 4 + 1]]++;
    const quantile = (p: number) => {
      let n = (width - 10) * 32 * p;
      for (let i = 0; i < 256; i++) if ((n -= hist[i]) <= 0) return i;
      return 255;
    };
    const dark = quantile(0.04),
      light = quantile(0.84);
    if (light - dark < 26) return;
    return { left, top, width, dark, light };
  }
  // A blank code on a printed continuation line is not an OCR failure.
  // Require both name and code cells to be empty, then verify a distinct
  // lot and positive quantity below before copying the previous code.
  // Use the neighboring printed row pitch, including at the bottom of
  // the table where a second batch has no following insurance code.
  if (lot && right) {
    for (let i = rows.length - 1; i >= 0; i--) {
      const prev = rows[i],
        next = rows[i + 1];
      if (!prev.code) continue;
      const height = prev.band.bottom - prev.band.top;
      const spacing =
        pitch >= height * 1.5 && pitch < height * 3
          ? pitch
          : Math.max(cellHeight, Math.round(height * 2.25));
      const diff = next ? middle(next.band) - middle(prev.band) : 0;
      const steps = next ? Math.round(diff / spacing) : 0;
      if (next && (steps < 2 || Math.abs(diff / spacing - steps) > 0.25))
        continue;
      const extra: Row[] = [];
      for (let slot = 1; slot <= (next ? steps - 1 : 4); slot++) {
        const mid = Math.round(
          middle(prev.band) + slot * (next ? diff / steps : spacing),
        );
        if (mid >= h - 48) break;
        const [l, r] = code.bounds(mid),
          [nl, nr] = name.bounds(mid);
        const [lotStart, lotEnd] = lot.bounds(mid);
        if (
          !blank(l, r, mid) ||
          !blank(nl, nr, mid + name.top - code.top) ||
          (blank(lotStart, lotEnd, mid + 10) && !lotStrip(mid))
        )
          break;
        extra.push({
          code: prev.code,
          band: { top: mid - 14, bottom: mid + 14 },
          lot: "",
          qty: "",
          continuation: true,
        });
      }
      rows.splice(i + 1, 0, ...extra);
    }
  }
  for (const [i, row] of rows.entries()) {
    row.qty = await read("qty", row.band);
    if (!row.qty) row.qty = await read("qty", row.band, true);
    if (!row.qty) row.qty = await read("qty", row.band, false, 1);
    progress(52 + Math.round((14 * (i + 1)) / rows.length));
  }
  if (
    grid.inferred &&
    rows.filter(
      (r) => !r.continuation && r.code && /^[1-9]\d{0,3}$/.test(r.qty),
    ).length < 2
  )
    return [];
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-./",
  });
  for (const [i, row] of rows.entries()) {
    if (!row.continuation) {
      const [left, right] = code.bounds(middle(row.band));
      part.width = Math.round(right - left + 4);
      part.height = row.band.bottom - row.band.top + 16;
      target.putImageData(original, 2 - Math.round(left), 8 - row.band.top);
      row.codeImage = part.toDataURL("image/jpeg", 0.95);
    }
    if (lot) {
      const y = middle(row.band);
      const [l, r] = lot.bounds(y);
      const offset = right ? 10 : -150 * (y / h - 0.36);
      part.width = Math.round(r - l + 8);
      part.height = 52;
      target.putImageData(
        original,
        4 - Math.round(l),
        26 - Math.round(y + offset),
      );
      row.lotImage = part.toDataURL("image/jpeg", 0.92);
    }
    row.lot = await read("lot", row.band);
    if (
      right &&
      row.lot &&
      row.band.bottom - row.band.top <= 34 &&
      code.bounds(middle(row.band))[1] < w
    ) {
      const raw = await read("lot", row.band, true);

      if (
        (raw.length > row.lot.length &&
          !(row.continuation && /^[0-9]+[A-Z]$/.test(row.lot))) ||
        (raw.length === row.lot.length && !/^([A-Z]+)0/.test(row.lot))
      )
        row.lot = raw;
    }
    // A tight second crop can recover a narrow lot whose first reading
    // contained mostly letters or an unusually long run of ambiguous glyphs.
    if (right && lot && row.lot && /[A-Z]/.test(row.lot)) {
      const y = middle(row.band),
        [l, r] = lot.bounds(y);
      if (isolate(target, original.data, w, h, l + 9, r - 9, y, 31)) {
        const raw = (await worker.recognize(part)).data;
        const candidate = raw.text.replace(/\s/g, "");
        const strong = raw.confidence >= 70 && printedLot(candidate);
        const digitCount = (s: string) => s.replace(/\D/g, "").length;
        if (strong && digitCount(candidate) > digitCount(row.lot)) {
          row.lot = candidate;
        } else if (candidate !== row.lot || /[OQ]/.test(row.lot)) {
          const resized = scaleCrop(part, 1.2, 1.5, part.width, true);
          const alt = (await worker.recognize(resized)).data;
          const clearer = alt.text.replace(/\s/g, "");
          if (
            alt.confidence >= 50 &&
            printedLot(clearer) &&
            digitCount(clearer) > digitCount(row.lot) &&
            (clearer.replace(/[OQ]/g, "0") === row.lot.replace(/[OQ]/g, "0") ||
              (candidate.length === clearer.length &&
                row.lot.length > clearer.length + 1))
          )
            row.lot = clearer;
        }
      }
    }
    if (grid.inferredLot && !printedLot(row.lot)) row.lot = "";
    progress(66 + Math.round((13 * (i + 1)) / rows.length));
  }
  if (lot && rows.some((r) => !r.lot)) {
    // Second pass over the whole column. Normalize contrast per printed
    // line and retain gaps rather than assigning text by token order.
    const strips = rows.map((row) => lotStrip(middle(row.band)));
    if (strips.some((strip, i) => strip && !rows[i].lot)) {
      const slot = 64;
      part.width = Math.max(...strips.map((strip) => strip?.width ?? 0)) + 28;
      part.height = slot * rows.length;
      target.fillStyle = "white";
      target.fillRect(0, 0, part.width, part.height);
      const image = target.getImageData(0, 0, part.width, part.height);
      strips.forEach((strip, index) => {
        if (!strip) return;
        const { top, left, width, dark, light } = strip;
        // Leave the cell borders out: a vertical rule looks like a leading 1.
        for (let y = 2; y < 44; y++)
          for (let x = 5; x < width - 6; x++) {
            const gray = original.data[((top + y) * w + left + x) * 4 + 1];
            const k = ((index * slot + 9 + y) * part.width + 14 + x) * 4;
            const contrast = (gray - dark) / (light - dark);
            image.data[k] =
              image.data[k + 1] =
              image.data[k + 2] =
                (contrast - 0.14) * 350;
          }
      });
      target.putImageData(image, 0, 0);
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      const { data } = await worker.recognize(part, {}, { tsv: true });
      const lots = columnLots(data.tsv ?? "", rows.length, slot);
      rows.forEach((row, i) => {
        if (!row.lot && strips[i]) row.lot = lots[i];
      });
    }
  }
  progress(82);
  return rows
    .filter((r, i) =>
      r.continuation
        ? r.lot &&
          rows[i - 1].lot &&
          r.lot !== rows[i - 1].lot &&
          Number(r.qty) > 0
        : r.code || (r.lot && Number(r.qty) > 0),
    )
    .map((r) => ({
      code: r.code,
      lotImage: r.lotImage,
      codeImage: r.codeImage,
      lot: r.lot,
      count: /^[1-9]\d{0,3}$/.test(r.qty) ? Number(r.qty) : 0,
      continuation: r.continuation,
    }));
}
