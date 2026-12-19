// Faster uploads: the pooled prepare + upload of the Check Copies pages (copyCheckerApi.uploadPages / uploadPage /
// prepareUploads). Storage, the worker and the PDF rebuild are replaced; what is tested is the scheduling:
// how many run at once, the order of the results, retries, and that one bad file does not stop the others.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upload = vi.hoisted(() => vi.fn());
const compressPhoto = vi.hoisted(() => vi.fn());
const shrinkPdf = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabaseClient", () => ({ supabase: { storage: { from: () => ({ upload }) } } }));
vi.mock("@/lib/uploadLink/compressWorker", () => ({ compressPhoto }));
vi.mock("@/lib/pdfCompress", async orig => ({ ...(await orig<typeof import("@/lib/pdfCompress")>()), shrinkPdf }));

import { prepareUpload, prepareUploads, uploadPage, uploadPages } from "./copyCheckerApi";
import { UPLOAD_LIMIT_BYTES } from "@/lib/pdfCompress";

const MB = 1024 * 1024;
const pdf = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: "application/pdf" });
const doc = (name: string, size: number) => new File([new Uint8Array(size)], name, { type: "application/msword" });
const photo = (name: string, size = 5 * MB, type = "image/jpeg") => new File([new Uint8Array(size)], name, { type });
const tick = () => new Promise<void>(r => setTimeout(r, 0));
const noWait = { delay: async () => {} };

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ error: null });
  compressPhoto.mockReset();
  shrinkPdf.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("prepareUpload (photos)", () => {
  it("compresses a photo in the worker with the checker's settings and stores it as a small JPEG", async () => {
    const small = new Blob([new Uint8Array(300_000)], { type: "image/jpeg" });
    compressPhoto.mockResolvedValue({ blob: small, type: "image/jpeg" });
    const out = await prepareUpload(photo("IMG_1.jpeg"));
    expect(compressPhoto).toHaveBeenCalledWith(expect.any(File), 1600, 0.72);
    expect(out).toMatchObject({ ext: "jpg", type: "image/jpeg", name: "IMG_1.jpeg" });
    expect(out.blob.size).toBe(300_000);
  });

  it("keeps an original that was not worth re-encoding with its own type and extension", async () => {
    const original = new Blob([new Uint8Array(1000)], { type: "image/png" });
    compressPhoto.mockResolvedValue({ blob: original, type: "image/png" });
    expect(await prepareUpload(photo("scan.png", 1000, "image/png"))).toMatchObject({ ext: "png", type: "image/png" });
  });

  it("falls back to the file's own extension for a type it does not know (HEIC)", async () => {
    compressPhoto.mockResolvedValue({ blob: new Blob([new Uint8Array(500)]), type: "image/heic" });
    expect((await prepareUpload(photo("IMG_9.HEIC", 500, "image/heic"))).ext).toBe("heic");
  });

  it("passes a small PDF through without touching the image path", async () => {
    const out = await prepareUpload(pdf("copy.pdf"));
    expect(compressPhoto).not.toHaveBeenCalled();
    expect(shrinkPdf).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ext: "pdf", type: "application/pdf" });
  });

  it("refuses a file that is still over 15 MB, with a message naming it", async () => {
    await expect(prepareUpload(doc("notes.docx", UPLOAD_LIMIT_BYTES + 1))).rejects.toThrow("notes.docx is too large (max 15 MB).");
  });
});

describe("uploadPage retries", () => {
  it("retries a dropped connection and succeeds", async () => {
    upload.mockResolvedValueOnce({ error: { message: "Failed to fetch" } }).mockResolvedValueOnce({ error: null });
    const path = await uploadPage("u", "s", "paper", await prepareUpload(pdf("a.pdf")), { retry: noWait });
    expect(path).toMatch(/^u\/s\/paper\/\d+_[a-z0-9]+\.pdf$/);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[0][0]).toBe(upload.mock.calls[1][0]);          // the same path both times
  });

  it("counts 'already exists' on a RETRY as success (the first try got through, only its answer was lost)", async () => {
    upload.mockResolvedValueOnce({ error: { message: "Failed to fetch" } })
      .mockResolvedValueOnce({ error: { statusCode: "409", message: "The resource already exists" } });
    await expect(uploadPage("u", "s", "key", await prepareUpload(pdf("a.pdf")), { retry: noWait })).resolves.toMatch(/key\//);
  });

  it("does NOT treat 'already exists' on the first try as success", async () => {
    upload.mockResolvedValue({ error: { statusCode: "409", message: "The resource already exists" } });
    await expect(uploadPage("u", "s", "key", await prepareUpload(pdf("a.pdf")), { retry: noWait })).rejects.toThrow(/Upload failed/);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("does not retry a refusal, and the message is the teacher-friendly one", async () => {
    upload.mockResolvedValue({ error: { statusCode: "403", message: "new row violates row-level security policy" } });
    await expect(uploadPage("u", "s", "paper", await prepareUpload(pdf("a.pdf")), { retry: noWait }))
      .rejects.toThrow("Upload failed: new row violates row-level security policy");
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("gives up after the retries and shows the plain network sentence", async () => {
    upload.mockResolvedValue({ error: { message: "Failed to fetch" } });
    await expect(uploadPage("u", "s", "paper", await prepareUpload(pdf("a.pdf")), { retry: { ...noWait, retries: 2 } }))
      .rejects.toThrow("Upload failed: Couldn't reach the server. Try again.");
    expect(upload).toHaveBeenCalledTimes(3);
  });
});

describe("uploadPages", () => {
  it("uploads a few at a time, never more than three, and all three slots are used", async () => {
    let inFlight = 0, peak = 0;
    const waits: (() => void)[] = [];
    upload.mockImplementation(() => new Promise(resolve => {
      peak = Math.max(peak, ++inFlight);
      waits.push(() => { inFlight--; resolve({ error: null }); });
    }));
    const run = uploadPages("u", "s", Array.from({ length: 8 }, (_, i) => ({ file: pdf(`p${i}.pdf`), folder: "sheets/x" })));
    await vi.waitFor(() => expect(waits.length).toBe(3));
    expect(peak).toBe(3);
    while (waits.length) { waits.shift()!(); await tick(); }
    const results = await run;
    expect(results.every(r => r.ok)).toBe(true);
    expect(peak).toBe(3);
    expect(upload).toHaveBeenCalledTimes(8);
  });

  it("returns the pages in the order they were picked even when they finish backwards", async () => {
    const releases: Record<string, () => void> = {};
    upload.mockImplementation((path: string) => new Promise(resolve => { releases[path] = () => resolve({ error: null }); }));
    const files = ["a", "b", "c"].map(n => pdf(`${n}.pdf`, 10 + n.charCodeAt(0)));
    const done: number[] = [];
    const run = uploadPages("u", "s", files.map(file => ({ file, folder: "sheets/x" })), { onResult: i => done.push(i) });
    await vi.waitFor(() => expect(Object.keys(releases).length).toBe(3));
    const byIndex = upload.mock.calls.map(c => c[0] as string);              // calls are made in file order
    [byIndex[2], byIndex[0], byIndex[1]].forEach(p => releases[p]());        // finish c, a, b
    const results = await run;
    expect(done).toEqual([2, 0, 1]);                                          // completion order, for the screen
    expect(results.map(r => r.path)).toEqual(byIndex);                        // job order, for the copy
  });

  it("one failed page does not stop the others, and says which one failed", async () => {
    upload.mockImplementation(async (path: string, blob: Blob) =>
      blob.size === 12 ? { error: { statusCode: "413", message: "The object exceeded the maximum allowed size" } } : { error: null });
    const results = await uploadPages("u", "s", [10, 12, 14].map(n => ({ file: pdf(`f${n}.pdf`, n), folder: "sheets/x" })),
      { retry: noWait });
    expect(results.map(r => r.ok)).toEqual([true, false, true]);
    expect(String((results[1].error as Error).message)).toContain("maximum allowed size");
  });

  it("a file that cannot be prepared is a failed page, not a crash", async () => {
    const results = await uploadPages("u", "s", [{ file: doc("huge.docx", UPLOAD_LIMIT_BYTES + 1), folder: "x" }, { file: pdf("ok.pdf"), folder: "x" }]);
    expect(results.map(r => r.ok)).toEqual([false, true]);
    expect((results[0].error as Error).message).toMatch(/too large/);
  });

  it("accepts a file that is already prepared (no second compression)", async () => {
    const prepared = await prepareUpload(pdf("a.pdf"));
    compressPhoto.mockClear();
    const [r] = await uploadPages("u", "s", [{ file: prepared, folder: "paper" }]);
    expect(r.ok).toBe(true);
    expect(r.prepared).toBe(prepared);
    expect(compressPhoto).not.toHaveBeenCalled();
  });

  it("prepares photos while others are uploading (the pipeline overlaps)", async () => {
    const events: string[] = [];
    compressPhoto.mockImplementation(async (file: File) => { events.push(`prep:${file.name}`); await tick(); return { blob: new Blob([new Uint8Array(100)]), type: "image/jpeg" }; });
    const slow = new Promise<void>(r => setTimeout(r, 15));
    upload.mockImplementation(async () => { events.push("upload"); await slow; return { error: null }; });
    await uploadPages("u", "s", ["1", "2", "3"].map(n => ({ file: photo(`${n}.jpg`), folder: "x" })));
    // all three were prepared before the first upload finished: not "prepare, upload, prepare, upload, …"
    expect(events.filter(e => e.startsWith("prep")).length).toBe(3);
    expect(events.indexOf("prep:3.jpg")).toBeLessThan(events.lastIndexOf("upload"));
  });
});

describe("prepareUploads", () => {
  it("returns the prepared files in the order picked", async () => {
    compressPhoto.mockImplementation(async (file: File) => {
      if (file.name === "slow.jpg") await new Promise(r => setTimeout(r, 15));
      return { blob: new Blob([new Uint8Array(file.name === "slow.jpg" ? 1 : 2)]), type: "image/jpeg" };
    });
    const out = await prepareUploads([photo("slow.jpg"), photo("fast.jpg")]);
    expect(out.map(p => p.name)).toEqual(["slow.jpg", "fast.jpg"]);
  });

  it("throws the error of the FIRST bad file in the order picked, before anything is created", async () => {
    const bad1 = doc("first.docx", UPLOAD_LIMIT_BYTES + 1);
    const bad2 = doc("second.docx", UPLOAD_LIMIT_BYTES + 1);
    await expect(prepareUploads([pdf("ok.pdf"), bad1, bad2])).rejects.toThrow("first.docx is too large (max 15 MB).");
  });

  it("an empty list is an empty result", async () => {
    expect(await prepareUploads([])).toEqual([]);
  });

  it("rebuilds only one big PDF at a time (memory), while photos keep flowing", async () => {
    let running = 0, peak = 0;
    shrinkPdf.mockImplementation(async () => {
      peak = Math.max(peak, ++running);
      await new Promise(r => setTimeout(r, 10));
      running--;
      return new Blob([new Uint8Array(1000)]);
    });
    const big = (n: string) => new File([new Uint8Array(UPLOAD_LIMIT_BYTES + 100)], n, { type: "application/pdf" });
    const events: unknown[] = [];
    const out = await prepareUploads([big("a.pdf"), big("b.pdf"), big("c.pdf")], { onPdf: e => events.push(e.kind) });
    expect(peak).toBe(1);
    expect(shrinkPdf).toHaveBeenCalledTimes(3);
    expect(out.every(p => p.type === "application/pdf" && p.blob.size === 1000)).toBe(true);
    expect(events.filter(e => e === "done")).toHaveLength(3);
  });
});
