// The CBSE leniency rule trail (ai_result leaf.leniency / plain_marks) is for the teacher only: nothing a parent or a
// student reads — the marked copy, the advanced report, the parent message, the summary rows — may print it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LENIENCY_RULE_NAME } from "./AiGradeBreakdown";
import type { GradedQuestion } from "./AiGradeBreakdown";
import { summaryRows, questionComment } from "./markedCopyLayout";

const PARENT_FACING = [
  "src/components/checker/markedCopyExport.ts",
  "src/components/checker/markedCopyLayout.ts",
  "src/components/checker/advancedReportExport.ts",
  "src/components/checker/parentCopy.ts",
  "src/components/checker/reportDownload.ts",
];

describe("leniency rule trail stays with the teacher", () => {
  it("no parent- or student-facing builder reads it", () => {
    for (const f of PARENT_FACING) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/\bleniency\b|plain_marks|LeniencyRules/);
    }
  });

  it("the summary rows and remarks of an adjusted answer carry no rule text", () => {
    const q = {
      q_no: "7", max_marks: 2, marks_awarded: 1, student_answer_summary: "", key_concepts_found: [], key_concepts_missed: [],
      feedback: "Net factor income from abroad not added.", confidence: "high", legibility_issue: false, not_attempted: false,
      has_subparts: false, subpart_grades: [], points: [], plain_marks: 0,
      leniency: { policy: "cbse", version: 1, level: "standard",
        adjustments: [{ point: "7.1", from: 0, to: 1, rules: ["R1"], notes: ["Formula and substitution right, value wrong: method marks kept"] }] },
    } as unknown as GradedQuestion;
    const text = JSON.stringify(summaryRows([q])) + (questionComment(q) || "");
    expect(text).not.toMatch(/R1|Method marks|method marks kept/);
  });

  it("every rule the backend can record has a name for the teacher", () => {
    expect(Object.keys(LENIENCY_RULE_NAME)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8",
      "L1", "L2", "L3", "L4", "L5"]);
  });
});
