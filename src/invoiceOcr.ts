import { createWorker, OEM, PSM } from "tesseract.js";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import coreUrl from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import { tableText } from "./invoiceTable";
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
      image.src = url;
      await image.decode();
    }
    const scale = Math.min(
      2880 / Math.max(image.naturalWidth, image.naturalHeight),
      2,
    );
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (!signal.aborted) preview?.(canvas.toDataURL("image/jpeg", 0.87));
  } finally {
    URL.revokeObjectURL(url);
    image.removeAttribute("src");
  }
  if (signal.aborted) return "";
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
      return "";
    }
    progress(10);
    if (canvas.width > canvas.height) {
      const table = await tableText(canvas, worker, progress);
      if (table) return table;
    }
    await worker.setParameters({
      tessedit_char_whitelist: "",
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: "1",
    });
    const { data } = await worker.recognize(canvas);
    return data.text;
  } finally {
    signal.removeEventListener("abort", stop);
    canvas.width = canvas.height = 0;
    if (!signal.aborted) stop();
  }
}
