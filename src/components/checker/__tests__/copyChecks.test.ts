import { describe, expect, it } from "vitest";
import { copyCheckLines, nameNeedsConfirm, where } from "../copyChecks";
import type { CheckSheet } from "../copyCheckerApi";

type S = Pick<CheckSheet, "student_name" | "ai_result">;
const base = { graded_questions: [], total_marks_awarded: 10, max_marks: 40, percentage: 25, overall_remarks: "" };
const sheet = (student: string, extra: Record<string, unknown> = {}): S =>
  ({ student_name: student, ai_result: { ...base, ...extra } as CheckSheet["ai_result"] });

describe("name on the sheet vs the student row", () => {
  const mismatch = { name_on_sheet: "Arjun", name_check: { status: "mismatch", roster: "Vivaan" } };

  it("blocks sharing until the teacher confirms (the incident: Arjun's copy under Vivaan)", () => {
    expect(nameNeedsConfirm(sheet("Vivaan", mismatch))).toBe(true);
    const confirmed = { ...mismatch, name_check: { ...mismatch.name_check, confirmed_at: "t", confirmed_roster: "Vivaan" } };
    expect(nameNeedsConfirm(sheet("Vivaan", confirmed))).toBe(false);
  });

  it("a confirmation is for that student row only", () => {
    const confirmed = { ...mismatch, name_check: { ...mismatch.name_check, confirmed_at: "t", confirmed_roster: "Vivaan" } };
    expect(nameNeedsConfirm(sheet("Dev", confirmed))).toBe(true);
  });

  it("moving the copy to the student whose name is on it settles it", () => {
    expect(nameNeedsConfirm(sheet("Arjun Kumar", mismatch))).toBe(false);
  });

  it("no warning for a match, no name, or a result from before v2", () => {
    expect(nameNeedsConfirm(sheet("Arjun", { name_on_sheet: "Arjun", name_check: { status: "match", roster: "Arjun" } }))).toBe(false);
    expect(nameNeedsConfirm(sheet("Arjun", { name_check: { status: "no_name", roster: "Arjun" } }))).toBe(false);
    expect(nameNeedsConfirm(sheet("Arjun"))).toBe(false);
    expect(nameNeedsConfirm({ student_name: "Arjun", ai_result: null })).toBe(false);
    expect(copyCheckLines(sheet("Arjun"))).toEqual([]);
  });
});

describe("teacher-only lines", () => {
  it("names the orphaned block by page and position", () => {
    const lines = copyCheckLines(sheet("Arjun", {
      mapping: { version: "v", status: "ok", regions: [{ id: "r2", page_index: 1, y_start: 80, y_end: 900, label: "Q-4", gist: "NDP = 9650" }],
        orphans: [{ regions: ["r2"], page_index: 1, y_start: 80, label: "Q-4", gist: "NDP = 9650" }] },
    }));
    expect(lines).toHaveLength(1);
    expect(lines[0].kind).toBe("orphan");
    expect(lines[0].text).toContain("page 2, about 8%–90% down");
    expect(lines[0].text).toContain("“Q-4”");
  });

  it("reports marks that moved on a Check again of the same copy, and stays quiet when nothing moved", () => {
    const moved = copyCheckLines(sheet("Arjun", { recheck: { same_inputs: true, changed_questions: ["7"], moved_questions: ["7"], previous_total: 8, total: 10 } }));
    expect(moved[0].kind).toBe("recheck");
    expect(moved[0].text).toContain("Q7");
    expect(moved[0].text).toContain("8 → 10");
    expect(copyCheckLines(sheet("Arjun", { recheck: { same_inputs: true, changed_questions: [], moved_questions: [], previous_total: 8, total: 8 } }))).toEqual([]);
  });

  it("where() clamps and counts pages from 1", () => {
    expect(where(0, -5, 2000)).toBe("page 1, about 0%–100% down");
  });
});
