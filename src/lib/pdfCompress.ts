// src/lib/pdfCompress.ts
// A PDF over the upload limit (answer-sheets bucket: 15 MB, migration 12) is rebuilt in the browser before upload:
// every page is drawn with pdf.js at the checker's own resolution — 150 dpi, long edge ≤ 2000 px, the same pages the
// backend renders for the AI (RAG answer_checker/preprocess.py) — saved as JPEG and put back together as a PDF
// (jsPDF) with the same page sizes and order. So the AI reads the same pages as from the original file.
// Pages become pictures: a typed PDF loses its text layer (the checker reads every page as a picture anyway).
// A page that doesn't fit its share of the size budget is saved again smaller / at a lower JPEG quality.
// Nothing is uploaded until the file fits; a file that can't be made small enough is refused with the reason.
// Not a server job on purpose: the original never has to travel (school Wi-Fi), and the backend on Vercel can't
// take a request body over 4.5 MB anyway.

import { blobBytes } from "@/lib/uploadLink/files";

export const UPLOAD_LIMIT_BYTES = 15 * 1024 * 1024;
/** what the new file aims at: the limit minus room for the PDF's own structure */
export const TARGET_BYTES = 14 * 1024 * 1024;
const PAGE_OVERHEAD = 4 * 1024;
export const RENDER_DPI = 150;
export const MAX_LONG_EDGE = 2000;
/** browser time / memory guard (one page takes ~0.2–1 s on a phone) */
export const MAX_SHRINK_PAGES = 60;
/** largest page side a PDF may have (PDF spec: 200 in) */
const MAX_PAGE_PT = 14400;

/** [size of the rendered page, JPEG quality], tried in order until a page fits its share of the budget */
export const ENCODE_STEPS: readonly (readonly [number, number])[] = [[1, 0.8], [1, 0.68], [0.8, 0.62], [0.65, 0.56], [0.5, 0.5]];

export const mb = (bytes: number) => Math.round(bytes / 104857.6) / 10;

/** pdf.js scale for a page of widthPt × heightPt points: 150 dpi, long edge never over 2000 px. */
export function renderScale(widthPt: number, heightPt: number, dpi = RENDER_DPI, maxLongEdge = MAX_LONG_EDGE): number {
  const longPt = Math.max(widthPt, heightPt, 1);
  return Math.min(dpi / 72, maxLongEdge / longPt);
}

/** Bytes the next page may use: what is left of the target, shared by the pages still to come. */
export function pageBudget(usedBytes: number, pagesLeft: number, target = TARGET_BYTES): number {
  return Math.max(0, (target - usedBytes) / Math.max(1, pagesLeft) - PAGE_OVERHEAD);
}

export interface PdfPageImage {
  widthPt: number;
  heightPt: number;
  /** JPEG of the rendered page at `scale` × its rendered size */
  encode(scale: number, quality: number): Promise<Blob>;
  release(): void;
}
export interface PdfReader {
  pages: number;
  /** 1-based */
  page(n: number): Promise<PdfPageImage>;
  close(): Promise<void>;
}
export interface PdfWriter {
  add(jpeg: Blob, widthPt: number, heightPt: number): Promise<void>;
  finish(): Blob;
}
export interface ShrinkDeps {
  open(file: Blob): Promise<PdfReader>;
  writer(): Promise<PdfWriter>;
}

export interface ShrinkOptions {
  /** shown in messages; defaults to the file's name */
  name?: string;
  maxPages?: number;
  onProgress?: (page: number, pages: number) => void;
}

/** Message is safe to show the teacher as is. */
export class PdfShrinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfShrinkError";
  }
}

const isPasswordError = (e: unknown) =>
  !!e && typeof e === "object" && ((e as Error).name === "PasswordException" || /password/i.test(String((e as Error).message || "")));

const yieldToUi = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** The PDF rebuilt to fit under the upload limit (see the top of this file). Throws PdfShrinkError. */
export async function shrinkPdf(file: Blob, opts: ShrinkOptions = {}, deps: ShrinkDeps = browserDeps): Promise<Blob> {
  const name = opts.name || (file as File).name || "This PDF";
  const maxPages = opts.maxPages ?? MAX_SHRINK_PAGES;
  const failed = () => new PdfShrinkError(
    `${name} is ${mb(file.size)} MB (max 15 MB) and couldn't be compressed on this device. Upload photos of the pages instead.`);
  const locked = () => new PdfShrinkError(`${name} has a password. Upload a PDF without one.`);

  let reader: PdfReader;
  try {
    reader = await deps.open(file);
  } catch (e) {
    throw isPasswordError(e) ? locked() : failed();
  }
  try {
    const pages = reader.pages;
    if (pages > maxPages) {
      throw new PdfShrinkError(`${name} is ${mb(file.size)} MB (max 15 MB) and has ${pages} pages — too many to compress here (max ${maxPages}). Upload fewer pages.`);
    }
    const writer = await deps.writer();
    let used = 0;
    for (let n = 1; n <= pages; n++) {
      opts.onProgress?.(n, pages);
      const page = await reader.page(n);
      try {
        const budget = pageBudget(used, pages - n + 1);
        let jpeg: Blob | null = null;
        for (const [scale, quality] of ENCODE_STEPS) {
          jpeg = await page.encode(scale, quality);
          if (jpeg.size <= budget) break;
        }
        await writer.add(jpeg!, page.widthPt, page.heightPt);
        used += jpeg!.size + PAGE_OVERHEAD;
      } finally {
        page.release();
      }
      await yieldToUi();
    }
    const out = writer.finish();
    if (out.size > UPLOAD_LIMIT_BYTES) {
      throw new PdfShrinkError(`${name} is still ${mb(out.size)} MB after compressing (max 15 MB). Split it into two PDFs.`);
    }
    return out;
  } catch (e) {
    if (e instanceof PdfShrinkError) throw e;
    throw isPasswordError(e) ? locked() : failed();
  } finally {
    await reader.close().catch(() => {});
  }
}

// ---------- browser implementation: pdf.js reads, canvas encodes, jsPDF writes ----------

async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  }
  return pdfjs;
}

function canvasJpeg(source: HTMLCanvasElement, scale: number, quality: number): Promise<Blob> {
  let canvas = source;
  if (scale < 1) {
    canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return Promise.reject(new Error("no canvas"));
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (canvas !== source) { canvas.width = 0; canvas.height = 0; }
    if (blob) resolve(blob); else reject(new Error("JPEG encoding failed"));
  }, "image/jpeg", quality));
}

const browserDeps: ShrinkDeps = {
  async open(file) {
    const pdfjs = await loadPdfjs();
    const task = pdfjs.getDocument({ data: new Uint8Array(await blobBytes(file)) });
    const doc = await task.promise;
    return {
      pages: doc.numPages,
      async page(n) {
        const p = await doc.getPage(n);
        const base = p.getViewport({ scale: 1 });              // PDF points, the page's own rotation applied
        const viewport = p.getViewport({ scale: renderScale(base.width, base.height) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) throw new Error("no canvas");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await p.render({ canvasContext: ctx, viewport }).promise;
        p.cleanup();
        return {
          widthPt: base.width,
          heightPt: base.height,
          encode: (scale, quality) => canvasJpeg(canvas, scale, quality),
          release() { canvas.width = 0; canvas.height = 0; },
        };
      },
      close: () => task.destroy(),
    };
  },
  async writer() {
    const { jsPDF } = await import("jspdf");
    let pdf: InstanceType<typeof jsPDF> | null = null;
    return {
      async add(jpeg, widthPt, heightPt) {
        const fit = Math.min(1, MAX_PAGE_PT / Math.max(widthPt, heightPt, 1));
        const w = widthPt * fit, h = heightPt * fit;
        const orientation = w > h ? "landscape" : "portrait";
        if (!pdf) pdf = new jsPDF({ unit: "pt", format: [w, h], orientation });
        else pdf.addPage([w, h], orientation);
        pdf.addImage(new Uint8Array(await blobBytes(jpeg)), "JPEG", 0, 0, w, h, undefined, "NONE");
      },
      finish() {
        if (!pdf) throw new Error("empty PDF");
        return pdf.output("blob");
      },
    };
  },
};
