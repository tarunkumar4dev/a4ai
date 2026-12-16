import { describe, expect, it } from "vitest";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";
import { copyScore, hasCopyPages, isTest, parentMessage } from "./parentCopy";

const session = { id: "test", source: "test", title: "Ratios & percentages", subject: "Maths", class_grade: "8" } as CheckSession;
const sheet = {
  id: "one", session_id: session.id, student_id: "s1", student_name: "Riya", roll_no: "11", status: "approved",
  pages: ["me/test/sheets/one/1.jpg"], final_marks: 6.5, grace_marks: 1, ai_marks: 5.5, max_marks: 10,
  ai_result: { total_marks_awarded: 5.5, max_marks: 10, overall_remarks: "Internal notes" },
} as CheckSheet;

describe("Parent copies", () => {
  it("uses the counted maximum and final marks including grace, not the original AI percentage", () => {
    const score = copyScore(sheet, 8)!;
    expect(score).toEqual({ total: 6.5, max: 8, percent: 81.3 });
    const message = parentMessage(session, sheet, score, "https://example.com/file?token=t");
    expect(message).toContain("Riya · Roll 11");
    expect(message).toContain("Ratios & percentages · Maths · Class 8");
    // 5.5 from the marking + 1 the teacher awarded = 6.5, sent as one number. The parent is told the
    // score, not which part of it was a concession; the split stays in the teacher's view.
    expect(message).toContain("6.5/8");
    expect(message).not.toMatch(/\bgrace\b/i);
    expect(message).toContain("https://example.com/file?token=t");
    expect(message).not.toContain("Internal notes");
    expect(parentMessage(session, sheet, score)).not.toContain("https://");
  });

  it("accepts a checked legacy copy with a zero score", () => {
    expect(copyScore({ ...sheet, status: "checked", final_marks: null, grace_marks: undefined,
      ai_result: { ...sheet.ai_result!, total_marks_awarded: 0 } })).toEqual({ total: 0, max: 10, percent: 0 });
  });

  it("rejects unfinished checks, feedback-only assignments, invalid totals and submission attempts", () => {
    for (const status of ["checking", "pending", "failed", "uploaded"] as const) {
      expect(copyScore({ ...sheet, status })).toBeNull();
    }
    expect(copyScore({ ...sheet, ai_result: null })).toBeNull();
    expect(copyScore({ ...sheet, submission_id: "a" })).toBeNull();
    for (const max of [0, -5, 3, Infinity, NaN]) expect(copyScore(sheet, max)).toBeNull();
    expect(isTest({ ...session, assignment_id: "a" })).toBe(false);
    expect(isTest({ ...session, rubric: { questions: [], total_questions: 0, total_marks: 0, document_type: "assignment" } })).toBe(false);
  });

  it("refuses a copy the check held back, until a teacher approves it", () => {
    // 15 Dec: a parent was sent 0 out of 86 for what turned out to be the question paper. A held-back copy
    // has no parent score, so there is no message, no PDF and no link to build (migration 55).
    const held = { ...sheet, status: "checked" as const, review_blocked: true };
    expect(copyScore(held, 8)).toBeNull();
    expect(copyScore({ ...held, status: "approved" as const }, 8)).toBeNull();
    // approve_checked_copy clears the flag; the score comes back with the same marks it always had
    expect(copyScore({ ...held, review_blocked: false }, 8)).toEqual({ total: 6.5, max: 8, percent: 81.3 });
    // rows written before 55 have no column at all and must keep working
    expect(copyScore({ ...sheet, review_blocked: undefined }, 8)).toEqual({ total: 6.5, max: 8, percent: 81.3 });
  });

  it("never uses an answer key, a partial copy, another student's page, or an external URL", () => {
    expect(hasCopyPages(sheet, "me")).toBe(true);
    expect(hasCopyPages(sheet, "someone-else")).toBe(false);
    for (const page of ["me/test/key/key.jpg", "me/test/sheets/two/1.jpg", "me/test/sheets/one/../key.jpg",
      "https://example.com/page.jpg", sheet.pages[0], "me/test/sheets/one/file.pdf"]) {
      expect(hasCopyPages({ ...sheet, pages: [...sheet.pages, page] }, "me")).toBe(false);
    }
  });

  it("permits a scanned PDF only when the normalized images belong to the same sheet in full page order", () => {
    const scanned = { ...sheet, pages: ["me/test/sheets/one/file.pdf"] };
    const withNorm = (indices: number[], sheetId = "one") => ({
      ...scanned, ai_result: { ...scanned.ai_result!,
        norm_pages: indices.map(index => ({ index, path: `me/test/${sheetId}/norm/p${index}.jpg`,
          source_index: index, blank: false, student_page_no: null, rotation: 0, w: 1240, h: 1754 })) },
    });
    expect(hasCopyPages(scanned, "me")).toBe(false);
    expect(hasCopyPages(withNorm([1, 0]), "me")).toBe(true);
    expect(hasCopyPages(withNorm([0, 2]), "me")).toBe(false);
    expect(hasCopyPages(withNorm([0, 1], "two"), "me")).toBe(false);
  });
});
