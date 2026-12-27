// The advanced report keeps one page canvas at a time.
//
// An A4 canvas at 150 dpi holds 8 MB of pixels. Keeping every page until the PDF was assembled cost 720 MB
// on a 64-page report, enough for a phone to kill the tab. These run the REAL builder against a stand-in
// canvas that counts which canvases still hold pixels.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";

const pdf = vi.hoisted(() => ({ images: [] as string[], texts: [] as string[], pages: 1, on: 1, byPage: {} as Record<number, string[]> }));
vi.mock("jspdf", () => ({
  jsPDF: class {
    constructor() { pdf.images = []; pdf.texts = []; pdf.pages = 1; pdf.on = 1; pdf.byPage = {}; }
    addPage() { pdf.on = ++pdf.pages; }
    addImage(data: string) { pdf.images.push(data); }
    setFont() {} setFontSize() {} setTextColor() {}
    setPage(n: number) { pdf.on = n; }
    text(t: string) { pdf.texts.push(t); (pdf.byPage[pdf.on] ||= []).push(t); }
    output() { return new Blob(["%PDF"]); }
  },
}));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { storage: { from: () => ({}) }, auth: {}, from: () => ({}), rpc: async () => ({}) } }));

const canvases: HTMLCanvasElement[] = [];
let mostAlive = 0;
let encodedSizes: number[] = [];
const alive = () => canvases.filter(c => c.width > 0 && c.height > 0).length;

/** A context that accepts every drawing call and measures text by its length. */
const context = () => new Proxy({} as Record<string, unknown>, {
  get: (store, key: string) => {
    if (key === "measureText") return (t: string) => ({ width: String(t).length * 11 });
    if (key === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
    return key in store ? store[key] : () => undefined;
  },
  set: (store, key: string, value) => { store[key] = value; return true; },
});

beforeEach(() => {
  canvases.length = 0; mostAlive = 0; encodedSizes = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, o?: ElementCreationOptions) => {
    const el = create(tag, o);
    if (tag === "canvas") canvases.push(el as HTMLCanvasElement);
    return el;
  }) as typeof document.createElement);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
    mostAlive = Math.max(mostAlive, alive());
    encodedSizes.push(this.width);
    return "data:image/jpeg;base64," + "A".repeat(4000);
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const session = { id: "s", title: "Unit Test", source: "test", report_level: "advanced" } as CheckSession;
const sheet = (questions: number): CheckSheet => ({
  id: "c", session_id: "s", student_name: "Sample Student", pages: [], status: "approved", final_marks: 10,
  ai_result: {
    total_marks_awarded: 10, max_marks: questions * 3, percentage: 1, overall_remarks: "", sheet_flags: [],
    graded_questions: Array.from({ length: questions }, (_, i) => ({
      q_no: String(i + 1), max_marks: 3, marks_awarded: 1, student_answer_summary: "what the student wrote ".repeat(12),
      key_concepts_found: [], key_concepts_missed: [], feedback: "Write the unit with the answer. ".repeat(4),
      confidence: "high", legibility_issue: false, not_attempted: false, counted: true, has_subparts: false,
      subpart_grades: [], points: [1, 2, 3].map(p => ({ id: `${i}.${p}`, text: "Point", expected: "the law in full ".repeat(5),
        max_marks: 1, marks_awarded: 0, verdict: "none", evidence: "v = u + at", reason: "The unit is missing." })),
    })),
  },
} as unknown as CheckSheet);

const build = async (questions: number) => {
  const { buildAdvancedReportPdf } = await import("./advancedReportExport");
  return buildAdvancedReportPdf(session, sheet(questions), null, null, { urls: {}, blind: false });
};

describe("advanced report pages", () => {
  it("holds one page canvas at a time, however long the report", async () => {
    await build(40);
    expect(pdf.images.length).toBeGreaterThan(15);
    expect(mostAlive).toBe(1);
  });

  it("leaves no canvas holding pixels once the PDF is made", async () => {
    await build(12);
    expect(alive()).toBe(0);
  });

  it("encodes every page at full page size, before releasing it", async () => {
    await build(12);
    expect(encodedSizes.length).toBe(pdf.images.length);
    expect(new Set(encodedSizes)).toEqual(new Set([1240]));
  });

  it("shrinks a report that would not fit, and leaves one that does exactly as it was", async () => {
    await build(12);
    expect(new Set(pdf.images.map(i => i.length)).size).toBe(1);          // every page as first encoded
    const before = pdf.images.length;

    // now every full-size page is 400 KB, so the same report is far over the 14 MB it aims under
    const closed = vi.fn();
    const decode = vi.fn(async () => ({ width: 1240, height: 1754, close: closed }));
    vi.stubGlobal("createImageBitmap", decode);
    let page = 0;
    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockImplementation((_type?: string, quality?: number) =>
      "data:image/jpeg;base64," + btoa(String(++page).padStart(9, "0")) + "A".repeat(quality === 0.88 ? 550_000 : 60_000));
    await build(40);
    const bytes = pdf.images.reduce((a, i) => a + i.length * 0.75, 0);
    expect(pdf.images.length).toBeGreaterThan(before);
    expect(bytes).toBeLessThan(14 * 1024 * 1024);
    expect(decode.mock.calls.length).toBeGreaterThan(5);                   // many pages had to be shrunk
    expect(closed.mock.calls.length).toBe(decode.mock.calls.length);       // every decoded page freed by hand
  });

  it("numbers each page out of the true total", async () => {
    await build(20);
    const n = pdf.images.length;
    expect(pdf.texts).toEqual(Array.from({ length: n }, (_, i) => `Page ${i + 1} of ${n}`));
    expect(pdf.byPage[n]).toEqual([`Page ${n} of ${n}`]);
  });
});
