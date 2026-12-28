import { resolveInvoiceColumns } from "./invoice";
import { PSM, type Worker } from "tesseract.js";

type Rule = { pos: number; slope: number; score: number };
const at = (line: Rule, distance: number) => line.pos + line.slope * distance;

// Vote for long rulings in a strip. Separate slopes allow for perspective
// and for the paper curving across the photograph.
export function rules(
  ctx: CanvasRenderingContext2D,
  vertical: boolean,
  start: number,
  span: number,
) {
  const { width, height } = ctx.canvas;
  const length = vertical ? width : height;
  const data = ctx.getImageData(
    vertical ? 0 : start,
    vertical ? start : 0,
    vertical ? width : span,
    vertical ? span : height,
  ).data;
  const points: number[] = [];
  const stride = vertical ? 4 : span * 4;
  for (let i = 0; i < span; i += 3) {
    for (let j = 6; j < (vertical ? length - 6 : length * 0.68); j++) {
      const k = (vertical ? i * width + j : j * span + i) * 4 + 1;
      if (data[k] < 0.86 * Math.min(data[k - 6 * stride], data[k + 6 * stride]))
        points.push(i - span / 2, j);
    }
  }
  const peaks: Rule[] = [];
  const votes = new Uint16Array(length);
  const limit = vertical ? 60 : 36;
  for (let s = -limit; s <= limit; s++) {
    const slope = s * 0.004;
    votes.fill(0);
    for (let i = 0; i < points.length; i += 2) {
      const pos = Math.round(points[i + 1] - slope * points[i]);
      if (pos >= 0 && pos < length) votes[pos]++;
    }
    for (let j = 2; j < length - 2; j++) {
      const score =
        votes[j - 2] + votes[j - 1] + votes[j] + votes[j + 1] + votes[j + 2];
      if (score > span * (vertical ? 0.52 : 0.29))
        peaks.push({ pos: j, slope, score });
    }
  }
  const lines: Rule[] = [];
  for (const peak of peaks.sort((a, b) => b.score - a.score)) {
    if (lines.every((line) => Math.abs(line.pos - peak.pos) > length * 0.009))
      lines.push(peak);
    if (lines.length >= 22) break;
  }
  return lines.sort((a, b) => a.pos - b.pos);
}

export async function findGrid(
  ctx: CanvasRenderingContext2D,
  worker: Worker,
  progress: (v: number) => void,
) {
  const { width: w, height: h } = ctx.canvas;
  const span = Math.floor(w / 4);
  const strips = Array.from({ length: 4 }, (_, i) =>
    rules(ctx, false, i * span, span),
  );
  const candidates = strips[1].filter(
    (l) =>
      l.pos > h * 0.12 &&
      strips[1].some(
        (b) =>
          b.pos - l.pos > w * 0.014 &&
          b.pos - l.pos < w * 0.041 &&
          Math.abs(b.slope - l.slope) < 0.036,
      ),
  );
  if (!candidates.length) return;
  await worker.reinitialize("kor");
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: "",
  });
  // The heaviest border may be the seller block. Only accept a strip
  // whose cell labels identify a product table.
  const anchors = candidates.sort((a, b) => b.score - a.score).slice(0, 3);
  for (const [attempt, anchor] of anchors.entries()) {
    const grid = await readHeading(anchor, attempt);
    if (grid) return grid;
  }
  async function readHeading(anchor: Rule, attempt: number) {
    const top = strips.map((lines, i) => {
      const near = lines.filter(
        (l) =>
          Math.abs(l.pos - at(anchor, (i - 1) * span)) < w * 0.052 &&
          lines.some(
            (b) =>
              b.pos - l.pos > w * 0.014 &&
              b.pos - l.pos < w * 0.041 &&
              Math.abs(b.slope - l.slope) < 0.036,
          ),
      );
      const best = near.sort((a, b) => b.score - a.score)[0] || anchor;
      return (
        near.find(
          (l) =>
            l.pos - best.pos > w * 0.007 &&
            l.pos - best.pos < w * 0.014 &&
            l.score > best.score * 0.8,
        ) || best
      );
    });
    const bottom = top.map((line, i) =>
      strips[i].find(
        (l) =>
          l.pos - line.pos > w * 0.014 &&
          l.pos - line.pos < w * 0.041 &&
          Math.abs(l.slope - line.slope) < 0.04,
      ),
    );
    const heights = top
      .flatMap((l, i) => (bottom[i] ? [bottom[i]!.pos - l.pos] : []))
      .sort((a, b) => a - b);
    const cellHeight = heights[Math.floor(heights.length / 2)] || w * 0.023;
    const start = Math.floor(anchor.pos + cellHeight);
    const depth = Math.min(h - start, Math.round(h * 0.31));
    if (depth <= 0) return;
    const center = start + depth / 2;
    const edges = rules(ctx, true, start, depth);
    const cell = document.createElement("canvas");
    const g = cell.getContext("2d", { willReadFrequently: true })!;
    if (!edges.length) return;
    if (edges[edges.length - 1].pos < w * 0.96)
      edges.push({ pos: w, slope: 0, score: 0 });
    const cols: { a: Rule; b: Rule; y: number; label: string }[] = [];
    for (let i = 0; i < edges.length - 1; i++) {
      progress(
        14 +
          Math.round(
            (16 * (attempt + i / (edges.length - 1))) / anchors.length,
          ),
      );
      const a = edges[i],
        b = edges[i + 1];
      const x = (a.pos + b.pos) / 2;
      const strip = Math.min(3, Math.floor(x / span));
      const line = top[strip];
      const y = at(line, x - (strip + 0.5) * span);
      const left = at(a, y - center) + 6,
        right = at(b, y - center) - 6;
      if (right - left < w * 0.018) continue;
      cell.width = Math.round(right - left) + 20;
      cell.height = cellHeight + 12;
      g.fillStyle = "white";
      g.fillRect(0, 0, cell.width, cell.height);
      g.setTransform(1, -line.slope, 0, 1, 10 - left, 6 - y + line.slope * x);
      g.drawImage(
        ctx.canvas,
        left,
        y - 50,
        right - left,
        cellHeight + 100,
        left,
        y - 50,
        right - left,
        cellHeight + 100,
      );
      g.resetTransform();
      g.fillRect(0, 0, cell.width, 11);
      g.fillRect(0, cell.height - 11, cell.width, 11);
      // Remove blank spacing between widely tracked Korean header characters.
      const bitmap = g.getImageData(0, 0, cell.width, cell.height);
      const colsInk = new Uint16Array(cell.width);
      for (let j = 0; j < bitmap.data.length; j += 4) {
        const ink = bitmap.data[j + 1] < 115;
        if (ink) colsInk[(j / 4) % cell.width]++;
        bitmap.data.fill(ink ? 0 : 255, j, j + 3);
      }
      g.fillStyle = "white";
      g.fillRect(0, 0, cell.width, cell.height);
      let cursor = 12,
        gap = 0;
      for (let j = 0; j < cell.width; j++) {
        if (colsInk[j] < 2) {
          gap++;
          continue;
        }
        cursor += Math.min(4, gap);
        gap = 0;
        g.putImageData(bitmap, cursor++ - j, 0, j, 0, 1, cell.height);
      }
      const label = (await worker.recognize(cell)).data.text.replace(/\s/g, "");
      cols.push({ a, b, label, y });
    }
    // A washed-out separator can make expiry and lot appear as one wide
    // cell. Only split the known qty / expiry / lot / remarks layout.
    const merged = cols.findIndex((c, i) => {
      if (i < 2 || !cols[i + 1]) return false;
      const width = c.b.pos - c.a.pos;
      const qtyWidth = cols[i - 1].b.pos - cols[i - 1].a.pos;
      return (
        /기한|기간/.test(c.label) &&
        /^(수량|수랑|수람)$/.test(cols[i - 1].label) &&
        /금액/.test(cols[i - 2].label) &&
        /비고|코드/.test(cols[i + 1].label) &&
        width > qtyWidth * 3.6 &&
        width < qtyWidth * 5.1
      );
    });
    if (merged >= 0) {
      const { a, b, y, label } = cols[merged];
      const divider = {
        pos: a.pos + (b.pos - a.pos) * 0.36,
        slope: a.slope + (b.slope - a.slope) * 0.36,
        score: 0,
      };
      cols.splice(
        merged,
        1,
        { a, b: divider, y, label },
        { a: divider, b, y, label: "" },
      );
    }
    const labels = cols.map((c) => c.label);
    const indices = resolveInvoiceColumns(
      labels,
      cols.map((c) => c.b.pos - c.a.pos),
    );
    if (!indices) return;
    function column(i: number) {
      const { a, b, y } = cols[i];
      return {
        top: y,
        slope: a.slope,
        bounds: (mid: number) => [at(a, mid - center), at(b, mid - center)],
      };
    }
    return {
      name: column(indices.name),
      qty: column(indices.qty),
      code: column(indices.code),
      lot: indices.lot < 0 ? undefined : column(indices.lot),
      cellHeight,
      right: indices.code > indices.name,
      inferred: indices.inferred,
      inferredLot: indices.inferredLot,
    };
  }
}

// Estimate camera roll from long horizontal lines through the centre of the form.
export function tableAngle(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas;
  const lines = rules(ctx, false, Math.floor(width / 4), Math.floor(width / 2))
    .filter((line) => line.pos > height * 0.15 && line.pos < height * 0.56)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  if (lines.length < 2) return 0;
  const slopes = lines.map((l) => l.slope).sort((a, b) => a - b);
  return Math.atan(slopes[Math.floor(slopes.length / 2)]);
}
