import { describe, expect, it } from "vitest";
import type { CheckSheet } from "./copyCheckerApi";
import { consistencyAlerts } from "./consistency";

const sheet = (id: string, marks: number, hash = "a", extra = {}) => ({
  id, session_id: "s", status: "checked", ai_result: { key: { hash, version: 1 }, graded_questions: [
    { q_no: "1", student_answer_summary: "2 + 3 = 5", max_marks: 2, marks_awarded: marks, ...extra },
  ] },
}) as unknown as CheckSheet;

describe("class review", () => {
  it("identifies different awards without transmitting text or overriding marks", () => {
    const a = sheet("x", 1), b = sheet("y", 2);
    const issues = consistencyAlerts([a, b]);
    expect(issues[0].ids).toEqual(["x", "y"]);
    expect(JSON.stringify(issues)).not.toContain("2 + 3");
    expect(a.ai_result!.graded_questions[0].marks_awarded).toBe(1);
  });
  it("respects key versions, sessions, exclusions and teacher decisions", () => {
    const a = sheet("x", 1);
    expect(consistencyAlerts([a, sheet("b", 2, "old"), { ...sheet("c", 2), session_id: "other" },
      sheet("d", 2, "a", { teacher_marks: 2 }), sheet("e", 2, "a", { counted: false })])).toEqual([]);
  });
  it("ignores generic subpart summaries", () => {
    const parent = { has_subparts: true, student_answer_summary: "See sub-parts", subpart_grades: [] };
    expect(consistencyAlerts([sheet("x", 1, "a", parent), sheet("y", 2, "a", parent)])).toEqual([]);
  });
  it("flags concentrated deductions and repeated reference doubts", () => {
    const group = Array.from({ length: 5 }, (_, i) => sheet(String(i), 1, "a",
      { review_reasons: ["Reference requires teacher confirmation."] }));
    expect(consistencyAlerts(group)).toHaveLength(2);
  });
});
