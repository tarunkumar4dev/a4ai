// The reported copy — 19 marks from the checking + 2 grace on a 40-mark paper — through every place that prints a
// total for a student or parent. Each one runs the REAL builder against a stand-in canvas that records every
// fillText call, so the test reads the text that actually reaches the page, not which helper was called.
// Expected everywhere a parent looks: "21" out of 40. Never "19+2", never a "*" on the marks, never "grace".

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";

vi.mock("jspdf", () => ({
  jsPDF: class {
    addPage() {} addImage() {} setFont() {} setFontSize() {} setTextColor() {} setPage() {} text() {}
    output() { return new Blob(["%PDF"]); }
  },
}));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { storage: { from: () => ({}) }, auth: {}, from: () => ({}), rpc: async () => ({}) } }));
const xlsx = vi.hoisted(() => ({ rows: [] as unknown[][] }));
vi.mock("xlsx", () => ({
  utils: { aoa_to_sheet: (rows: unknown[][]) => { xlsx.rows = rows; return {}; }, book_new: () => ({}), book_append_sheet: () => {} },
  writeFile: () => {},
}));

const drawn: string[] = [];
const context = () => new Proxy({} as Record<string, unknown>, {
  get: (store, key: string) => {
    if (key === "measureText") return (t: string) => ({ width: String(t).length * 11 });
    if (key === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
    if (key === "fillText") return (t: string) => { drawn.push(String(t)); };
    if (key === "createRadialGradient" || key === "createLinearGradient") return () => ({ addColorStop() {} });
    return key in store ? store[key] : () => undefined;
  },
  set: (store, key: string, value) => { store[key] = value; return true; },
});
class FakeImage {
  width = 1240; height = 1754; naturalWidth = 1240; naturalHeight = 1754; crossOrigin = "";
  onload: (() => void) | null = null; onerror: (() => void) | null = null;
  set src(_: string) { queueMicrotask(() => this.onload?.()); }
}

beforeEach(() => {
  drawn.length = 0;
  xlsx.rows = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,AAAA");
  HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) { cb(new Blob(["png"], { type: "image/png" })); };
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("Path2D", class { constructor(_d?: string) {} });
  vi.stubGlobal("FontFace", class { load() { return Promise.resolve(this); } });
  Object.defineProperty(document, "fonts", {
    value: { add() {}, load: async () => [], ready: Promise.resolve() }, configurable: true,
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const question = (q_no: string, max: number, got: number) => ({
  q_no, max_marks: max, marks_awarded: got, student_answer_summary: "answer", key_concepts_found: [], key_concepts_missed: [],
  feedback: "Show the working.", confidence: "high", legibility_issue: false, not_attempted: false, counted: true,
  has_subparts: false, subpart_grades: [], points: [], page_index: 0, y_start: 200, needs_review: false, review_reasons: [],
});
/** As the server keeps it after migration 47: approved, final_marks = 19 from the checking + 2 grace. */
const SHEET = {
  id: "c1", session_id: "s1", student_id: "st1", student_name: "Asha Verma", roll_no: "7", submission_id: null,
  pages: ["t/s1/c1/norm/p0.jpg"], status: "approved", ai_marks: 19, grace_marks: 2, final_marks: 21, max_marks: 40,
  checked_at: "2026-12-23T08:46:41Z", review_blocked: false,
  ai_result: {
    total_marks_awarded: 19, max_marks: 40, percentage: 47.5, overall_remarks: "", sheet_flags: [],
    norm_pages: [{ index: 0, source_index: 0, path: "t/s1/c1/norm/p0.jpg", blank: false, w: 1240, h: 1754 }],
    graded_questions: [question("1", 15, 10), question("2", 25, 9)],
  },
} as unknown as CheckSheet;
const SESSION = {
  id: "s1", title: "PYQ Part 2", subject: "Maths", class_grade: "10", source: "test", report_level: "simple",
  rubric: { document_type: "paper", questions: [{ q_no: "1", marks: 15 }, { q_no: "2", marks: 25 }] },
} as unknown as CheckSession;

/** What a parent may read: the total once, out of 40, with nothing that shows a split. */
function expectOneNumber(text: string) {
  expect(text).not.toMatch(/19\s*\+\s*2/);
  expect(text).not.toMatch(/\d\s*\+\s*\d+\s*\*/);
  expect(text).not.toMatch(/\d\*/);
  expect(text.toLowerCase()).not.toContain("grace");
}

describe("the reported copy (19 + 2 grace = 21 of 40), wherever a parent sees it", () => {
  it("marked copy PDF: the circled total and the summary page say 21/40", async () => {
    const { buildMarkedCopyPdf } = await import("./markedCopyExport");
    await buildMarkedCopyPdf(SESSION, SHEET, { urls: { "t/s1/c1/norm/p0.jpg": "blob:p0" }, blind: false });
    const all = drawn.join(" | ");
    expect(drawn).toContain("21/40");                    // the red total on page 1
    expect(all).toContain("Total 21/40");                // the summary page
    expectOneNumber(all);
  });

  it("advanced report PDF: the big score is 21 of 40", async () => {
    const { buildAdvancedReportPdf } = await import("./advancedReportExport");
    const plain = { ...SESSION, rubric: null, report_level: "advanced" } as unknown as CheckSession;
    await buildAdvancedReportPdf(plain, SHEET, null, null, { urls: { "t/s1/c1/norm/p0.jpg": "blob:p0" }, blind: false });
    const all = drawn.join(" | ");
    expect(drawn).toContain("21");
    expect(all).toMatch(/21 \| \s*\/ 40 marks/);
    expectOneNumber(all);
  });

  it("WhatsApp message to the parent: Score 21/40", async () => {
    const { copyScore, parentMessage } = await import("./parentCopy");
    const score = copyScore(SHEET, 40)!;
    expect(score).toEqual({ total: 21, max: 40, percent: 52.5 });
    const msg = parentMessage(SESSION, SHEET, score, "https://a4ai.in/p/abc");
    expect(msg).toContain("Score *21/40* (52.5%)");       // the *…* is WhatsApp bold, not a grace mark
    const scoreLine = msg.split("\n").find(l => l.startsWith("Score"))!;
    expectOneNumber(scoreLine.replace("*21/40*", "21/40"));
    expect(msg.toLowerCase()).not.toContain("grace");
  });

  it("leaderboard picture: draws 21/40 and no grace footnote", async () => {
    const { totalText } = await import("./copyTotal");
    const { renderLeaderboardPoster } = await import("./leaderboardPoster");
    await renderLeaderboardPoster({
      title: "PYQ Part 2", meta: "Class 10 · Maths", batch: null, date: "23 Dec 2026", podium: 1, chips: ["1 checked"],
      rows: [{ rank: 1, name: "Asha Verma", marks: totalText(SHEET, 40)!, max: 40, pct: 52.5, tied: false }],
    });
    const all = drawn.join(" | ");
    expect(all).toMatch(/21/);
    expect(all).toMatch(/\/\s*40/);
    expectOneNumber(all);
  });
});

describe("teacher-facing: the headline is still the final total", () => {
  it("Excel export: Marks 19, Grace Marks 2, Total Marks Awarded 21", async () => {
    const { exportSessionResults } = await import("./checkerExport");
    await exportSessionResults(SESSION, [SHEET]);
    const [header, row] = xlsx.rows as [string[], unknown[]];
    const col = (name: string) => row[header.indexOf(name)];
    expect(col("Marks")).toBe(19);
    expect(col("Grace Marks")).toBe(2);
    expect(col("Total Marks Awarded")).toBe(21);
    expect(col("Percentage")).toBe(52.5);
  });

  it("grace above the maximum never reaches any total (39.5 + 2 on 40 → 40)", async () => {
    const { copyTotal } = await import("./copyTotal");
    const { copyScore } = await import("./parentCopy");
    const near = { ...SHEET, status: "checked", final_marks: null, ai_marks: 39.5, grace_marks: 2,
      ai_result: { ...SHEET.ai_result!, total_marks_awarded: 39.5 } } as unknown as CheckSheet;
    expect(copyTotal(near, 40)).toMatchObject({ earned: 39.5, grace: 0.5, total: 40 });
    expect(copyScore(near, 40)).toEqual({ total: 40, max: 40, percent: 100 });
  });
});
