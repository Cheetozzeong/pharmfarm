import { createWorker, OEM } from "tesseract.js";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import coreUrl from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import { tableAngle } from "./invoiceGrid";
import { readTable } from "./invoiceTable";
export async function readInvoice(
  file: File,
  signal: AbortSignal,
  progress: (value: number) => void,
  preview?: (url: string) => void,
) {
  const image = new Image();
  let url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");

  try {
    progress(2);
    image.src = url;
    try {
      await image.decode();
    } catch (error) {
      if (!/\.hei[cf]$/i.test(file.name) && !/hei[cf]/.test(file.type))
        throw error;
      const { heicTo } = await import("heic-to");
      URL.revokeObjectURL(url);
      url = URL.createObjectURL(
        await heicTo({ blob: file, type: "image/jpeg", quality: 0.96 }),
      );
      progress(4);
      image.src = url;
      await image.decode();
    }
    if (signal.aborted) return [];
    progress(6);
    const worker = await createWorker(["kor", "eng"], OEM.LSTM_ONLY, {
      langPath: "/ocr/v1",
      workerPath: new URL(workerUrl, location.href).pathname,
      corePath: new URL(coreUrl, location.href).pathname,
      workerBlobURL: false,
      cacheMethod: "none",
      errorHandler: () => {},
    });
    const stop = () => {
      void worker.terminate();
    };
    signal.addEventListener("abort", stop, { once: true });
    try {
      if (signal.aborted) {
        stop();
        return [];
      }
      progress(12);
      const width = image.naturalWidth,
        height = image.naturalHeight;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const portrait = height > width;
      // Camera captures may be delivered sideways, or upright with blank
      // space above and below the paper. Always render from the decoded file.
      function draw(turn: number, crop = false, angle = 0) {
        const sideways = Math.abs(turn) === 1;
        const w = sideways ? height : width;
        const h = crop ? w * 0.75 : sideways ? width : height;
        const scale = Math.min(2880 / Math.max(w, h), 3);
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (!turn && !crop && !angle) {
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        } else {
          ctx.save();
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate((turn * Math.PI) / 2 - angle);
          ctx.scale(scale, scale);
          ctx.drawImage(image, -width / 2, -height / 2);
          ctx.restore();
        }
      }
      const attempts = portrait ? [1, -1, 0] : [0, 2];
      let reached = 12;
      for (const turn of attempts) {
        if (signal.aborted) return [];
        draw(turn, portrait && turn === 0);
        const angle = tableAngle(ctx);
        // The right-hand columns are read with a small baseline slope. Correct
        // large rotations without flattening the perspective a second time.
        if (Math.abs(angle) > 0.067)
          draw(turn, portrait && turn === 0, angle + 0.04);
        const source = canvas.toDataURL("image/jpeg", 0.94);
        if (turn === attempts[0]) preview?.(source);
        const update = (n: number) => {
          reached = Math.max(n, reached);
          progress(reached);
        };
        const rows = await readTable(canvas, worker, update);
        if (signal.aborted) return [];
        if (rows.length) {
          preview?.(source);
          return rows;
        }
        if (turn === 0) {
          // Resample once if fine rules intersect the printed characters.
          const retry = new Image();
          retry.src = source;
          await retry.decode();
          if (signal.aborted) return [];
          const { width: w, height: h } = canvas;
          const scale = Math.min(0.8, 2048 / Math.max(w, h));
          canvas.width = Math.round(w * scale);
          canvas.height = Math.round(h * scale);
          ctx.drawImage(retry, 0, 0, canvas.width, canvas.height);
          retry.src = canvas.toDataURL("image/jpeg", 0.9);
          await retry.decode();
          if (signal.aborted) return [];
          canvas.width = w;
          canvas.height = h;
          ctx.drawImage(retry, 0, 0, w, h);
          retry.removeAttribute("src");
          const second = await readTable(canvas, worker, update);
          if (second.length) {
            if (!signal.aborted) preview?.(source);
            return second;
          }
        }
      }
      return [];
    } finally {
      signal.removeEventListener("abort", stop);
      if (!signal.aborted) stop();
    }
  } finally {
    URL.revokeObjectURL(url);
    image.removeAttribute("src");
    canvas.width = canvas.height = 0;
  }
}
