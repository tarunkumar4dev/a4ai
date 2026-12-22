// Tests that "Needs review" / "Low confidence" text never reaches a parent-facing marked copy,
// and that the teacher's copy labels the section "(only visible to you)".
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
async function buildWith(audience?: "teacher" | "parent") {
  rendered.length = 0;
  const urls: Record<string, string> = { "s1/sheets/c1/page1.jpg": "blob:fake" };
  const { buildMarkedCopyPdf } = await import("./markedCopyExport");
  const opts = audience ? { urls, blind: false, audience } : { urls, blind: false };
  await buildMarkedCopyPdf(session, sheet, opts);
  return rendered.map(t => t.toLowerCase());
}

// ── Tests ───────────────────────────────────────────────────────────────────────
describe("marked copy audience", () => {
  it("parent copy never mentions review, confidence, or anything flagged", async () => {
    const text = await buildWith("parent");
    const all = text.join(" ");
    expect(all).not.toContain("review");
    expect(all).not.toContain("confidence");
    expect(all).not.toContain("low confidence");
    expect(all).not.toContain("needs review");
    // The section heading itself must be absent
    expect(text).not.toContainEqual("needs review");
    expect(text).not.toContainEqual("nothing flagged.");
  });

  it("teacher copy shows the review section with the privacy label, and no AI-tell language", async () => {
    const text = await buildWith("teacher");
    const all = text.join(" ");
    expect(all).toContain("needs review");
    expect(all).toContain("(only visible to you)");
    // The flagged answer appears with the neutral "to review" label — not "low confidence".
    expect(all).toContain("to review");
    expect(all).not.toContain("confidence");
    expect(all).not.toContain("unsure");
  });

  it("default audience (omitted) is treated as parent — fails safe", async () => {
    const text = await buildWith();         // no audience param
    const all = text.join(" ");
    expect(all).not.toContain("review");
    expect(all).not.toContain("confidence");
  });

  it("parentCopy.ts passes audience: 'parent' explicitly", async () => {
    const fs = await import("fs");
    const src = fs.readFileSync("src/components/checker/parentCopy.ts", "utf-8");
    expect(src).toContain('audience: "parent"');
  });

  it("downloadMarkedCopy forces audience: 'teacher'", async () => {
    const fs = await import("fs");
    const src = fs.readFileSync("src/components/checker/markedCopyExport.ts", "utf-8");
    // downloadMarkedCopy spreads options with audience: "teacher"
    expect(src).toMatch(/downloadMarkedCopy[\s\S]*?audience:\s*"teacher"/);
  });
});
