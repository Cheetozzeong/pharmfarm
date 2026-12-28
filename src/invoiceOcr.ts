import { createWorker, OEM } from "tesseract.js";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import coreUrl from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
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
  let source = "";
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
    const scale = Math.min(
      2880 / Math.max(image.naturalWidth, image.naturalHeight),
      3,
    );
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (signal.aborted) return [];
    source = canvas.toDataURL("image/jpeg", 0.94);
    preview?.(source);
  } finally {
    URL.revokeObjectURL(url);
    image.removeAttribute("src");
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
    let reached = 12;
    const lines = await readTable(canvas, worker, (n) => {
      reached = n;
      progress(n);
    });
    if (lines.length || signal.aborted) return lines;
    // A phone may supply a converted or resized photo. Re-sample the
    // unmodified preview once to change how thin rulings intersect text.
    const retry = new Image();
    retry.src = source;
    await retry.decode();
    if (signal.aborted) return [];
    const ctx = canvas.getContext("2d")!;
    const { width, height } = canvas;
    const scale = Math.min(0.8, 2048 / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.drawImage(retry, 0, 0, canvas.width, canvas.height);
    retry.src = canvas.toDataURL("image/jpeg", 0.9);
    await retry.decode();
    if (signal.aborted) return [];
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(retry, 0, 0, width, height);
    retry.removeAttribute("src");
    return await readTable(canvas, worker, (n) =>
      progress(reached + Math.round(((82 - reached) * (n - 12)) / 70)),
    );
  } finally {
    signal.removeEventListener("abort", stop);
    canvas.width = canvas.height = 0;
    if (!signal.aborted) stop();
  }
}
