// shrinkPdf with a fake reader / writer (jsdom has no canvas; the real pdf.js + jsPDF path is covered by
// tests/e2e/check-copies.spec.ts "a PDF over 15 MB is compressed before upload").
import { describe, expect, it, vi } from "vitest";
import {
  ENCODE_STEPS, MAX_SHRINK_PAGES, PdfShrinkError, TARGET_BYTES, UPLOAD_LIMIT_BYTES, pageBudget, renderScale, shrinkPdf,
  type PdfReader, type ShrinkDeps,
} from "./pdfCompress";

vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));   // copyCheckerApi imports it

const MB = 1024 * 1024;
const bytes = (n: number) => new Blob([new Uint8Array(n)]);

/** pages[i](scale, quality) → JPEG size of page i+1 at that step */
function fake(pages: ((scale: number, quality: number) => number)[], opts: { openError?: Error; renderError?: Error } = {}) {
  const encodes: [number, number, number][] = [];   // [page, scale, quality]
  const added: { size: number; w: number; h: number }[] = [];
  const reader: PdfReader & { closed: boolean; released: number } = {
    pages: pages.length, closed: false, released: 0,
    async page(n) {
      if (opts.renderError) throw opts.renderError;
      return {
        widthPt: 595, heightPt: 842,
        encode: async (scale, quality) => { encodes.push([n, scale, quality]); return bytes(pages[n - 1](scale, quality)); },
        release: () => { reader.released++; },
      };
    },
    async close() { reader.closed = true; },
  };
  const deps: ShrinkDeps = {
    open: async () => { if (opts.openError) throw opts.openError; return reader; },
    writer: async () => ({
      async add(jpeg, w, h) { added.push({ size: jpeg.size, w, h }); },
      finish: () => bytes(added.reduce((t, a) => t + a.size, 0) + 2000),
    }),
  };
  return { deps, reader, encodes, added };
}
const big = new File([new Uint8Array(16 * MB)], "copy.pdf", { type: "application/pdf" });

describe("renderScale", () => {
  it("renders an A4 page at 150 dpi", () => {
    expect(renderScale(595, 842)).toBeCloseTo(150 / 72);
    expect(Math.round(842 * renderScale(595, 842))).toBe(1754);
  });
  it("keeps the long edge at 2000 px for big pages (phone photo saved as PDF)", () => {
    expect(4000 * renderScale(3000, 4000)).toBe(2000);
    expect(4000 * renderScale(4000, 3000)).toBe(2000);
  });
});

describe("pageBudget", () => {
  it("shares what is left of the target between the pages still to come", () => {
    expect(pageBudget(0, 2)).toBe(TARGET_BYTES / 2 - 4096);
    expect(pageBudget(TARGET_BYTES, 3)).toBe(0);
  });
});

describe("shrinkPdf", () => {
  it("rebuilds every page in order at the first step that fits, same page size", async () => {
    const f = fake([() => 500_000, () => 700_000, () => 300_000]);
    const progress: number[] = [];
    const out = await shrinkPdf(big, { onProgress: p => progress.push(p) }, f.deps);
    expect(progress).toEqual([1, 2, 3]);
    expect(f.encodes).toEqual([[1, ...ENCODE_STEPS[0]], [2, ...ENCODE_STEPS[0]], [3, ...ENCODE_STEPS[0]]]);
    expect(f.added.map(a => a.size)).toEqual([500_000, 700_000, 300_000]);
    expect(f.added[0]).toMatchObject({ w: 595, h: 842 });
    expect(out.size).toBeLessThanOrEqual(UPLOAD_LIMIT_BYTES);
    expect(f.reader.released).toBe(3);
    expect(f.reader.closed).toBe(true);
  });

  it("saves a page that is over its share again: smaller / lower quality, step by step", async () => {
    // 2 pages → ~7 MB each; page 1 is 12 MB at full size, 9 MB at q .68, 5 MB at 0.8×
    const sizes: Record<string, number> = { "1,0.8": 12 * MB, "1,0.68": 9 * MB, "0.8,0.62": 5 * MB };
    const f = fake([(s, q) => sizes[`${s},${q}`] ?? MB, () => MB]);
    await shrinkPdf(big, {}, f.deps);
    expect(f.encodes.filter(e => e[0] === 1).map(e => [e[1], e[2]])).toEqual(ENCODE_STEPS.slice(0, 3));
    expect(f.added.map(a => a.size)).toEqual([5 * MB, MB]);
  });

  it("gives the room a small page did not use to the pages after it", async () => {
    // budget for page 2 of 2 after a 100 KB page 1 is ~14 MB → a 10 MB page fits at once
    const f = fake([() => 100_000, () => 10 * MB]);
    await shrinkPdf(big, {}, f.deps);
    expect(f.encodes.filter(e => e[0] === 2)).toHaveLength(1);
  });

  it("refuses a PDF with too many pages before drawing any", async () => {
    const f = fake(Array.from({ length: 31 }, () => () => 100));
    const err = await shrinkPdf(big, { maxPages: 30 }, f.deps).catch(e => e);
    expect(err).toBeInstanceOf(PdfShrinkError);
    expect(err.message).toBe("copy.pdf is 16 MB (max 15 MB) and has 31 pages — too many to compress here (max 30). Upload fewer pages.");
    expect(f.encodes).toHaveLength(0);
    expect(f.reader.closed).toBe(true);
  });

  it("uses MAX_SHRINK_PAGES when no page limit is given", async () => {
    const f = fake(Array.from({ length: MAX_SHRINK_PAGES + 1 }, () => () => 100));
    await expect(shrinkPdf(big, {}, f.deps)).rejects.toThrow(`(max ${MAX_SHRINK_PAGES})`);
  });

  it("says so when the PDF has a password", async () => {
    const pw = Object.assign(new Error("No password given"), { name: "PasswordException" });
    await expect(shrinkPdf(big, {}, fake([], { openError: pw }).deps)).rejects.toThrow("copy.pdf has a password. Upload a PDF without one.");
  });

  it("a PDF the browser can't read or draw → a plain message, reader closed", async () => {
    await expect(shrinkPdf(big, {}, fake([], { openError: new Error("Invalid PDF structure") }).deps))
      .rejects.toThrow("copy.pdf is 16 MB (max 15 MB) and couldn't be compressed on this device. Upload photos of the pages instead.");
    const f = fake([() => 1], { renderError: new Error("out of memory") });
    await expect(shrinkPdf(big, {}, f.deps)).rejects.toThrow("couldn't be compressed on this device");
    expect(f.reader.closed).toBe(true);
  });

  it("refuses the result when even the smallest step is over the limit", async () => {
    const f = fake([() => 9 * MB, () => 9 * MB]);
    await expect(shrinkPdf(big, {}, f.deps)).rejects.toThrow(/^copy\.pdf is still 18 MB after compressing \(max 15 MB\)\. Split it into two PDFs\.$/);
    expect(f.encodes).toHaveLength(ENCODE_STEPS.length * 2);
  });
});

describe("prepareUpload", () => {
  it("leaves a PDF up to 15 MB as it is", async () => {
    const { prepareUpload } = await import("@/components/checker/copyCheckerApi");
    const small = new File([new Uint8Array(15 * MB)], "paper.pdf", { type: "application/pdf" });
    const onPdf = vi.fn();
    const out = await prepareUpload(small, { onPdf });
    expect(out.blob).toBe(small);
    expect(out).toMatchObject({ ext: "pdf", type: "application/pdf", name: "paper.pdf" });
    expect(onPdf).not.toHaveBeenCalled();
  });

  it("a file over 15 MB that is not a PDF is refused as before", async () => {
    const { prepareUpload } = await import("@/components/checker/copyCheckerApi");
    const doc = new File([new Uint8Array(16 * MB)], "notes.docx", { type: "application/msword" });
    await expect(prepareUpload(doc)).rejects.toThrow("notes.docx is too large (max 15 MB).");
  });
});
