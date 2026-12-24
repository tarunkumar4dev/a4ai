// D5 (fix/marked-copy-render): the REAL marked-copy builder on a copy with unattempted questions — the grader often
// gives them page 1 and no start line, which used to stamp "N.A." five times over the student's handwriting.
// The canvas is a stand-in that records every fillText, so the test reads what reaches a page.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckSession, CheckSheet } from "../copyCheckerApi";

vi.mock("jspdf", () => ({
  jsPDF: class {
    addPage() {} addImage() {} setFont() {} setFontSize() {} setTextColor() {} setPage() {} text() {}
    output() { return new Blob(["%PDF"]); }
  },
}));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { storage: { from: () => ({}) }, auth: {}, from: () => ({}), rpc: async () => ({}) } }));

/** text drawn, per canvas (each page canvas, then the summary page) */
const canvases: string[][] = [];
const context = () => {
  const mine: string[] = [];
  canvases.push(mine);
  return new Proxy({} as Record<string, unknown>, {
    get: (store, key: string) => {
      if (key === "measureText") return (t: string) => ({ width: String(t).length * 11 });
      if (key === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
      if (key === "fillText") return (t: string) => { mine.push(String(t)); };
      if (key === "createRadialGradient" || key === "createLinearGradient") return () => ({ addColorStop() {} });
      return key in store ? store[key] : () => undefined;
    },
    set: (store, key: string, value) => { store[key] = value; return true; },
  });
};
class FakeImage {
  width = 1240; height = 1754; naturalWidth = 1240; naturalHeight = 1754; crossOrigin = "";
  onload: (() => void) | null = null; onerror: (() => void) | null = null;
  set src(_: string) { queueMicrotask(() => this.onload?.()); }
}

beforeEach(() => {
  canvases.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,AAAA");
  HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) { cb(new Blob(["png"], { type: "image/png" })); };
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("Path2D", class { constructor(_d?: string) {} });
  vi.stubGlobal("FontFace", class { load() { return Promise.resolve(this); } });
  Object.defineProperty(document, "fonts", { value: { add() {}, load: async () => [], ready: Promise.resolve() }, configurable: true });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const question = (q_no: string, max: number, got: number, extra: Record<string, unknown> = {}) => ({
  q_no, max_marks: max, marks_awarded: got, student_answer_summary: "answer", key_concepts_found: [], key_concepts_missed: [],
  feedback: "Show the working.", confidence: "high", legibility_issue: false, not_attempted: false, counted: true,
  has_subparts: false, subpart_grades: [], points: [], page_index: 0, y_start: 200, needs_review: false, review_reasons: [],
  ...extra,
});

const unattempted = (q_no: string, extra: Record<string, unknown> = {}) =>
  question(q_no, 4, 0, { not_attempted: true, feedback: "", student_answer_summary: "", y_start: null, ...extra });

const SESSION = {
  id: "s1", title: "Macro test", subject: "Economics", class_grade: "12", source: "upload", report_level: "simple",
  rubric: { document_type: "paper", questions: [] },
} as unknown as CheckSession;

function sheet(graded: unknown[], mapping?: unknown): CheckSheet {
  return {
    id: "c1", session_id: "s1", student_id: "st1", student_name: "Arjun", roll_no: "7", submission_id: null,
    pages: ["t/s1/c1/norm/p0.jpg", "t/s1/c1/norm/p1.jpg"], status: "approved", ai_marks: 6, grace_marks: 0, final_marks: 6,
    max_marks: 40, checked_at: "2026-12-24T08:00:00Z", review_blocked: false,
    ai_result: {
      total_marks_awarded: 6, max_marks: 40, percentage: 15, overall_remarks: "", sheet_flags: [],
      norm_pages: [0, 1].map(i => ({ index: i, source_index: i, path: `t/s1/c1/norm/p${i}.jpg`, blank: false, w: 1240, h: 1754 })),
      graded_questions: graded, ...(mapping ? { mapping } : {}),
    },
  } as unknown as CheckSheet;
}

async function render(s: CheckSheet) {
  const { buildMarkedCopyPdf } = await import("../markedCopyExport");
  await buildMarkedCopyPdf(SESSION, s, { urls: { "t/s1/c1/norm/p0.jpg": "blob:p0", "t/s1/c1/norm/p1.jpg": "blob:p1" }, blind: false });
  const all = canvases.flat();
  return { all, text: all.join(" | ") };
}

describe("marked copy with unattempted questions (D5)", () => {
  it("no N.A. on any page — five unattempted questions, with and without a start line", async () => {
    const graded = [
      question("1", 6, 4),
      unattempted("3"), unattempted("5"), unattempted("6", { y_start: 300 }), unattempted("9", { page_index: 1 }),
      unattempted("10", { page_index: null }),
      question("4", 3, 2, { page_index: 1, y_start: 100 }),
    ];
    const { all, text } = await render(sheet(graded));
    expect(all.filter(t => /N\.A\./.test(t))).toEqual([]);
    for (const q of ["3", "5", "6", "9", "10"]) expect(text).not.toContain(`Q${q} —`);     // not in the page notes either
    expect(text).not.toMatch(/answer not located/);
    // the summary table still lists them
    expect(all.filter(t => t === "Not attempted")).toHaveLength(5);
    // the attempted answers are still marked on their pages
    expect(all).toContain("4/6");
    expect(all).toContain("2/3");
  });

  it("one mark per answer region: a block graded under two questions is marked once", async () => {
    const graded = [question("5", 4, 0, { y_start: 450 }), question("7", 4, 2, { y_start: 450 })];
    const { all } = await render(sheet(graded));
    const marks = all.filter(t => /^\d+(\.\d+)?\/\d+$/.test(t));
    expect(marks.filter(t => t === "2/4")).toHaveLength(1);
    expect(marks.filter(t => t === "0/4")).toHaveLength(0);           // only in the summary row, written apart
  });

  it("with the mapping's regions, the region decides — not the start line", async () => {
    const graded = [question("5", 4, 0, { y_start: 450 }), question("7", 4, 2, { y_start: 470 })];
    const mapping = { assignment: { "5": { primary: "r4", regions: ["r4"] }, "7": { primary: "r4", regions: ["r4"] } } };
    const { all } = await render(sheet(graded, mapping));
    expect(all.filter(t => t === "2/4")).toHaveLength(1);
    expect(all.filter(t => t === "0/4")).toHaveLength(0);
  });
});
