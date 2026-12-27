// The teacher's own download: saved straight from the browser, with the old upload-and-link route for the
// places that cannot save a blob: URL.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  upload: vi.fn(), list: vi.fn(), remove: vi.fn(), createSignedUrl: vi.fn(), bucket: [] as string[],
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: "teacher" } } } }) },
  storage: { from: (b: string) => { store.bucket.push(b); return store; } },
} }));

import { announceDownload, canSaveDirectly, deliverPdf, saveBlob, TeacherDownloads, type DownloadTarget } from "./reportDownload";

const CHROME = "Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
const UA = {
  desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
  androidChrome: CHROME,
  iphoneSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  webView: "Mozilla/5.0 (Linux; Android 13; SM-A135F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36",
  oldWebView: "Mozilla/5.0 (Linux; Android 7.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/55.0 Mobile Safari/537.36",
  whatsapp: CHROME + " WhatsApp/2.23",
  instagram: CHROME + " Instagram 310.0",
  iosWebView: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
};
const useAgent = (ua: string) => Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });

const target: DownloadTarget = { sessionId: "s1", sheetId: "c1", kind: "report", fileName: "Unit Test_Asha_report.pdf" };
let blob: Blob;
let clicked: { href: string; download: string }[] = [];
let assigned: string[] = [];
let revoked: string[] = [];

beforeEach(() => {
  blob = new Blob(["%PDF"], { type: "application/pdf" });
  clicked = []; assigned = []; revoked = []; store.bucket = [];
  localStorage.clear();
  vi.clearAllMocks();
  store.upload.mockResolvedValue({ error: null });
  store.list.mockResolvedValue({ data: [{ name: "report_111.pdf" }, { name: "marked_222.pdf" }, { name: "parent_abc.pdf" }] });
  store.remove.mockResolvedValue({ error: null });
  store.createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://files.example/signed" }, error: null });
  URL.createObjectURL = vi.fn(() => "blob:report");
  URL.revokeObjectURL = vi.fn((u: string) => { revoked.push(u); });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.href, download: this.download });
  });
  vi.stubGlobal("location", { assign: (u: string) => { assigned.push(u); } });
  useAgent(UA.desktop);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("which browsers save for themselves", () => {
  it.each(["desktop", "androidChrome", "iphoneSafari"] as const)("%s does", name => {
    useAgent(UA[name]);
    expect(canSaveDirectly()).toBe(true);
  });
  it.each(["webView", "oldWebView", "whatsapp", "instagram", "iosWebView"] as const)("%s does not", name => {
    useAgent(UA[name]);
    expect(canSaveDirectly()).toBe(false);
  });
});

describe("a direct save", () => {
  it("saves the PDF under its name and uploads nothing", async () => {
    const delivery = await deliverPdf(blob, target);

    expect(delivery.via).toBe("direct");
    expect(clicked).toEqual([{ href: "blob:report", download: "Unit Test_Asha_report.pdf" }]);
    expect(store.upload).not.toHaveBeenCalled();
    expect(store.createSignedUrl).not.toHaveBeenCalled();
    expect(assigned).toEqual([]);
    expect(document.querySelector("a")).toBeNull();                     // the helper link is not left behind
  });

  it("frees the file later, not at once", () => {
    vi.useFakeTimers();
    saveBlob(blob, "x.pdf");
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(revoked).toEqual(["blob:report"]);
  });
});

describe("the link route", () => {
  it("is used straight away in the Android app", async () => {
    useAgent(UA.webView);
    const delivery = await deliverPdf(blob, target);

    expect(delivery.via).toBe("link");
    expect(clicked).toEqual([]);
    expect(store.upload).toHaveBeenCalledWith(expect.stringMatching(/^teacher\/s1\/c1\/rendered\/report_\d+\.pdf$/), blob,
                                              { contentType: "application/pdf", upsert: false });
    expect(store.createSignedUrl).toHaveBeenCalledWith(expect.any(String), 600, { download: target.fileName });
    expect(assigned).toEqual(["https://files.example/signed"]);
  });

  it("is used when a direct save throws", async () => {
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(() => { throw new Error("blocked"); });
    expect((await deliverPdf(blob, target)).via).toBe("link");
    expect(assigned).toEqual(["https://files.example/signed"]);
  });

  it("removes only older files of the same kind, never the parent's copy or the marked copy", async () => {
    useAgent(UA.webView);
    await deliverPdf(blob, target);
    expect(store.remove).toHaveBeenCalledWith(["teacher/s1/c1/rendered/report_111.pdf"]);

    store.remove.mockClear();
    await deliverPdf(blob, { ...target, kind: "marked" });
    expect(store.remove).toHaveBeenCalledWith(["teacher/s1/c1/rendered/marked_222.pdf"]);
  });

  it("signs the same PDF again without another upload, and recovers if the object was deleted", async () => {
    useAgent(UA.webView);
    await deliverPdf(blob, target);
    await deliverPdf(blob, target);
    expect(store.upload).toHaveBeenCalledTimes(1);
    expect(store.createSignedUrl).toHaveBeenCalledTimes(2);
    store.createSignedUrl.mockResolvedValueOnce({ error: { message: "Not found" } });
    await deliverPdf(blob, target);
    expect(store.upload).toHaveBeenCalledTimes(2);
    expect(assigned).toHaveLength(3);
  });

  it("doesn't wait for cleanup and can't delete a newer render from another tab", async () => {
    useAgent(UA.webView);
    let finish!: (result: unknown) => void;
    store.list.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await deliverPdf(blob, target);
    expect(assigned).toHaveLength(1);
    finish({ data: [{ name: "report_111.pdf" }, { name: `report_${Date.now() + 10000}.pdf` }] });
    await vi.waitFor(() => expect(store.remove).toHaveBeenCalledWith(["teacher/s1/c1/rendered/report_111.pdf"]));
  });

  it("reports a failed upload instead of pretending to have downloaded", async () => {
    useAgent(UA.webView);
    store.upload.mockResolvedValue({ error: { message: "The object exceeded the maximum allowed size" } });
    await expect(deliverPdf(blob, target)).rejects.toThrow(/maximum allowed size/);
    expect(assigned).toEqual([]);
  });
});

describe("when a direct save fails without saying so", () => {
  it("offers the link from the message, and remembers it for this device", async () => {
    const delivery = await deliverPdf(blob, target);
    announceDownload(delivery, { id: "t1" });
    const [message, options] = toast.success.mock.calls[0];
    expect(message).toBe("Download started");
    expect(options.id).toBe("t1");
    expect(options.action.label).toBe("Didn't get it?");

    await options.action.onClick();
    await vi.waitFor(() => expect(assigned).toEqual(["https://files.example/signed"]));

    clicked = [];
    expect((await deliverPdf(blob, target)).via).toBe("link");          // next download goes straight by link
    expect(clicked).toEqual([]);
  });

  it("tries the direct save again after a month", async () => {
    localStorage.setItem("a4ai.pdfByLink", String(Date.now() - 31 * 86_400_000));
    expect((await deliverPdf(blob, target)).via).toBe("direct");
  });

  it("keeps the offer on the warning when the report went out without its tips", async () => {
    announceDownload(await deliverPdf(blob, target), { warning: "The personal tips aren't ready yet." });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning.mock.calls[0][1].action.label).toBe("Didn't get it?");
  });

  it("makes no offer when the file already went by link", async () => {
    useAgent(UA.webView);
    announceDownload(await deliverPdf(blob, target));
    expect(toast.success.mock.calls[0][1].action).toBeUndefined();
  });
});

describe("teacher PDF reuse", () => {
  const session = { id: "s1", title: "Unit Test" } as import("./copyCheckerApi").CheckSession;
  const sheet = { id: "c1", checked_at: "first", student_name: "Asha", grace_marks: 0,
    pages: ["norm/p0.jpg"], ai_result: { total_marks_awarded: 4 } } as import("./copyCheckerApi").CheckSheet;
  const report = { advice: {}, solutions: {}, average: null };

  it("coalesces identical clicks, reuses the last PDF in this view only and expires it", async () => {
    vi.useFakeTimers();
    const downloads = new TeacherDownloads("teacher", "s1");
    const build = vi.fn(async () => blob);
    const save = (owner = downloads) => owner.save(session, sheet, false, target, build, report);
    await Promise.all([save(), save()]);
    expect(clicked).toHaveLength(1);
    await save();
    expect(clicked).toHaveLength(2);
    expect(build).toHaveBeenCalledTimes(1);
    await save(new TeacherDownloads("teacher", "s1"));
    expect(build).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(120_001);
    await save();
    expect(build).toHaveBeenCalledTimes(3);
  });

  it("stops a download if the teacher has switched accounts", async () => {
    const downloads = new TeacherDownloads("another-user", "s1");
    await expect(downloads.save(session, sheet, false, target, async () => blob)).rejects.toThrow(/Reopen/);
    expect(clicked).toHaveLength(0);
  });

  it("invalidates the PDF on edits, rechecks at identical paths, privacy changes and fresh report data", async () => {
    const downloads = new TeacherDownloads("teacher", "s1");
    const build = vi.fn(async () => blob);
    const student = { ...sheet };
    const check = { ...session };
    const parts = { ...report };
    let blind = false;
    const save = () => downloads.save(check, student, blind, target, build, parts);
    await save();
    for (const change of [
      () => student.grace_marks = 1,
      () => student.student_name = "Anya",
      () => student.checked_at = "second",
      () => check.title = "Biology",
      () => blind = true,
      () => parts.advice = { strengths: ["Clarity"] },
      () => parts.solutions = { by_leaf: { "1": { solution: "Test" } } },
      () => Object.assign(parts, { average: { copies: 10, avgPct: 90 } }),
    ]) {
      change();
      const count = build.mock.calls.length;
      await save();
      expect(build).toHaveBeenCalledTimes(count + 1);
    }
  });

  it("keeps large renders sequential and a failed build never blocks the queue or gets cached", async () => {
    const downloads = new TeacherDownloads("teacher", "s1");
    let fail!: (error: Error) => void;
    const first = downloads.save(session, sheet, false, target, () => new Promise((_, reject) => { fail = reject; }));
    const build = vi.fn(async () => blob);
    const next = downloads.save(session, sheet, true, target, build);
    await Promise.resolve();
    expect(build).not.toHaveBeenCalled();
    fail(new Error("page missing"));
    await expect(first).rejects.toThrow("page missing");
    await next;
    await downloads.save(session, sheet, false, target, build);
    expect(build).toHaveBeenCalledTimes(2);
    expect(clicked).toHaveLength(2);
  });
});
