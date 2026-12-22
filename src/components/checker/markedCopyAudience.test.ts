// Tests that "Needs review" / "Low confidence" / "AI" text never reaches a marked copy — whoever builds it.
// There is one marked copy, not a teacher's and a parent's: teachers forward their own download over WhatsApp,
// so the review flags live only in the checker view.
//
// These run the real renderSummary logic (through buildMarkedCopyPdf) against a stand-in canvas
// that captures every fillText call. The test checks the RENDERED TEXT, not which function was
// called — a regression test on the actual bytes a parent would read.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";

// ── jsPDF stub ──────────────────────────────────────────────────────────────────
vi.mock("jspdf", () => ({
  jsPDF: class {
    addPage() {}
    addImage() {}
    output() { return new Blob(["%PDF"]); }
  },
}));
vi.mock("@/lib/supabaseClient", () => ({
  supabase: { storage: { from: () => ({}) }, auth: {}, from: () => ({}), rpc: async () => ({}) },
}));

// ── Canvas stub that captures every fillText call ───────────────────────────────
const rendered: string[] = [];

const context = () => new Proxy({} as Record<string, unknown>, {
  get: (store, key: string) => {
    if (key === "measureText") return (t: string) => ({ width: String(t).length * 11 });
    if (key === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
    if (key === "fillText") return (t: string) => { rendered.push(t); };
    return key in store ? store[key] : () => undefined;
  },
  set: (store, key: string, value) => { store[key] = value; return true; },
});

// A fake Image that loads immediately
class FakeImage {
  width = 1240; height = 1754; naturalWidth = 1240; naturalHeight = 1754;
  crossOrigin = "";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_: string) { queueMicrotask(() => { this.onload?.(); }); }
}

beforeEach(() => {
  rendered.length = 0;
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, o?: ElementCreationOptions) => {
    return create(tag, o);
  }) as typeof document.createElement);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,AAAA");
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("FontFace", class { load() { return Promise.resolve(this); } });
  // jsdom may not have document.fonts — provide a minimal stub
  if (!document.fonts) Object.defineProperty(document, "fonts", { value: { add() {} }, configurable: true });
  else if (!document.fonts.add) document.fonts.add = (() => {}) as never;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// ── Fixtures ────────────────────────────────────────────────────────────────────
const session: CheckSession = {
  id: "s1", title: "Maths Unit Test", source: "test", report_level: "simple",
  rubric: { questions: [{ q_no: "1", marks: 3 }, { q_no: "2", marks: 5 }], document_type: "paper" },
} as unknown as CheckSession;

/** A sheet with one low-confidence answer so "Needs review" has content. */
const sheet: CheckSheet = {
  id: "c1", session_id: "s1", student_name: "Student A", roll_no: "12",
  pages: ["s1/sheets/c1/page1.jpg"], status: "approved", final_marks: 4,
  needs_review_reasons: ["low_confidence"],
  ai_result: {
    total_marks_awarded: 4, max_marks: 8, percentage: 50, overall_remarks: "", sheet_flags: [],
    norm_pages: [{ index: 0, path: "s1/sheets/c1/page1.jpg" }],
    graded_questions: [
      {
        q_no: "1", max_marks: 3, marks_awarded: 3, student_answer_summary: "correct",
        key_concepts_found: ["refraction"], key_concepts_missed: [], feedback: "Correct.",
        confidence: "high", legibility_issue: false, not_attempted: false, counted: true,
        has_subparts: false, subpart_grades: [], points: [], page_index: 0, y_start: 100,
        needs_review: false, review_reasons: [],
      },
      {
        q_no: "2", max_marks: 5, marks_awarded: 1, student_answer_summary: "partial",
        key_concepts_found: [], key_concepts_missed: ["lens formula"], feedback: "Incomplete derivation.",
        confidence: "low", legibility_issue: false, not_attempted: false, counted: true,
        has_subparts: false, subpart_grades: [], points: [], page_index: 0, y_start: 500,
        needs_review: true, review_reasons: ["low_confidence"],
      },
    ],
  },
} as unknown as CheckSheet;

// ── Helpers ─────────────────────────────────────────────────────────────────────
async function build(target: CheckSheet = sheet) {
  rendered.length = 0;
  const urls: Record<string, string> = { "s1/sheets/c1/page1.jpg": "blob:fake" };
  const { buildMarkedCopyPdf } = await import("./markedCopyExport");
  await buildMarkedCopyPdf(session, target, { urls, blind: false });
  return rendered.join(" ").toLowerCase();
}

const MACHINE_TELLS = ["review", "confidence", "unsure", "flagged", "only visible to you", "⚠", "automated"];

// ── Tests ───────────────────────────────────────────────────────────────────────
describe("marked copy carries no review or confidence label", () => {
  it("a copy with a low-confidence, review-flagged answer prints none of it", async () => {
    const all = await build();
    for (const w of MACHINE_TELLS) expect(all, w).not.toContain(w);
    expect(all).not.toMatch(/\bai\b/);
  });

  it("keeps the marking itself: total, every question, the comment", async () => {
    const all = await build();
    expect(all).toContain("summary");
    expect(all).toContain("total 4/8");
    expect(all).toContain("q1");
    expect(all).toContain("q2");
    expect(all).toContain("incomplete derivation.");
  });

  it("drops a stored comment that names the AI or says it was unsure", async () => {
    const gq = sheet.ai_result!.graded_questions;
    const said = { ...sheet, ai_result: { ...sheet.ai_result!, graded_questions: [
      gq[0], { ...gq[1], feedback: "The AI was unsure about this derivation." },
    ] } } as CheckSheet;
    const all = await build(said);
    expect(all).not.toContain("unsure");
    expect(all).not.toMatch(/\bai\b/);
    expect(all).toContain("q2");                  // the question and its marks are still there
  });

  it("no caller can ask for a teacher-only version", async () => {
    const fs = await import("fs");
    for (const f of ["src/components/checker/markedCopyExport.ts", "src/components/checker/parentCopy.ts",
                     "src/components/teacher/copySubmissions/ReviewDrawer.tsx"]) {
      expect(fs.readFileSync(f, "utf-8"), f).not.toMatch(/audience/);
    }
  });
});
