import { PSM, type Worker } from "tesseract.js";

// Column fractions for landscape invoices, in printed left-to-right order.
const layouts = {
  left: {
    code: [0.088, 0.159],
    name: [0.236, 0.488],
    qty: [0.613, 0.642],
    lot: [0.818, 0.917],
  },
  right: {
    code: [0.91, 0.992],
    name: [0.104, 0.37],
    qty: [0.695, 0.719],
    lot: [0.794, 0.916],
  },
};
type Column = keyof typeof layouts.left;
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

export async function tableText(
  canvas: HTMLCanvasElement,
  worker: Worker,
  progress: (value: number) => void,
) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { width: w, height: h } = canvas;
  threshold(ctx);
  const part = document.createElement("canvas");
  const target = part.getContext("2d", { willReadFrequently: true })!;
  async function read(
    side: keyof typeof layouts,
    col: Column,
    band: Band,
    clean = true,
  ) {
    const mid = (band.top + band.bottom) / 2;
    // A slight perspective change across the page shifts lines near the edges.
    const drift =
      (mid / h - 0.4) *
      (side === "left"
        ? col === "code"
          ? -0.028
          : col === "lot"
            ? 0.046
            : 0
        : 0.02);
    const [left, right] = layouts[side][col].map((p) =>
      Math.round((p + drift) * w),
    );
    const width = right - left;
    const margin = 40;
    const expected =
      mid +
      (side === "left"
        ? col === "lot"
          ? -150 * (mid / h - 0.36)
          : col === "qty"
            ? 10 - 100 * (mid / h - 0.36)
            : 6
        : col === "lot"
          ? 10
          : 32);
    let top = Math.round(expected - margin),
      bottom = Math.round(expected + margin);
    const local =
      col === "qty" || col === "name"
        ? []
        : bands(ctx, left, width, top, bottom - top);
    if (col === "code") {
      top = band.top - 5;
      bottom = band.bottom + 7;
    } else if (local.length) {
      const line = local.sort(
        (a, b) => b.bottom - b.top - (a.bottom - a.top),
      )[0];
      top = line.top - 4;
      bottom = line.bottom + 5;
    } else if (col === "lot") return "";
    if (col === "qty" || col === "name") {
      top = Math.round(expected - 27);
      bottom = top + 54;
    }
    // A table heading can overlap the first data line. For taller bands,
    // isolate the lower text baseline before trying to read small digits.
    if (side === "right" && band.bottom - band.top > 34) {
      if (col === "lot" && bottom - top > 38) top = bottom - 32;
      if (col === "qty") top = bottom - 31;
      if (col === "name") {
        top -= 22;
        bottom -= 22;
      }
    }
    part.width = width + 28;
    part.height = bottom - top + 24;
    target.fillStyle = "white";
    target.fillRect(0, 0, part.width, part.height);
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
      data8 = bitmap.data;
    const bw = data8.slice();
    for (let i = step * 3; i < bw.length - step * 3; i += 4) {
      if (bw[i]) continue;
      const thin = (d: number) =>
        (bw[i - d] && bw[i + 2 * d]) || (bw[i + d] && bw[i - 2 * d]);
      if ((thin(4) && col !== "name") || thin(step)) data8.fill(255, i, i + 3);
    }
    if (
      clean ||
      (side === "right" && col === "lot" && band.bottom - band.top > 34)
    )
      target.putImageData(bitmap, 0, 0);
    const { data } = await worker.recognize(part);
    return data.text.trim().replace(/\s/g, "");
  }
  await worker.reinitialize("eng");
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: "0123456789",
  });
  const tables = [];
  for (const side of ["left", "right"] as const) {
    const [a, b] = layouts[side].code;
    const lines = bands(
      ctx,
      Math.floor((a + 0.009) * w),
      Math.round((b - a - 0.018) * w),
      Math.floor(h * 0.225),
      Math.floor(h * 0.605),
    );
    const rows = [];
    for (const band of lines.slice(0, 32)) {
      let code = await read(side, "code", band, side === "right");
      if (code.length !== 9 && (code.length >= 6 || side === "left"))
        code = await read(side, "code", band, side === "left");
      if (code.length === 9)
        rows.push({ code, band, name: "", lot: "", qty: "" });
    }
    tables.push({ rows, side });
  }
  const { side, rows } = tables.sort(
    (a, b) => b.rows.length - a.rows.length,
  )[0];
  if (!rows.length) {
    await worker.reinitialize("kor+eng");
    return "";
  }
  progress(35);
  for (const row of rows) row.qty = await read(side, "qty", row.band);
  progress(50);
  await worker.setParameters({
    tessedit_char_whitelist: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-./",
  });
  for (const row of rows) row.lot = await read(side, "lot", row.band, false);
  progress(70);
  await worker.reinitialize("kor+eng");
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: "",
  });
  for (const row of rows) row.name = await read(side, "name", row.band);
  return rows
    .map((row) => [row.code, row.name, row.lot, row.qty].join("\t"))
    .join("\n");
}
