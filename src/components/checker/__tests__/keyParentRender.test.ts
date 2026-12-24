// Phase 3 acceptance 6: whatever key a copy was marked against — generated, corrected, disputed, re-checked after
// a key change — nothing a parent reads says so. The copy below carries every teacher-side key field the pipeline
// stores, and model text that would give the key away; the parent message, the marked-copy lines and the report
// summary are built from it and scanned.

import { describe, expect, it } from "vitest";
import type { GradedQuestion } from "../AiGradeBreakdown";
import type { CheckSession, CheckSheet } from "../copyCheckerApi";
import { marksText, questionComment, subpartLine, chipText } from "../markedCopyLayout";
import { copyScore, parentMessage } from "../parentCopy";
import { observations } from "../reportSummary";
import { isClean } from "../reportLanguage";

const KEY_TELLS = /generated|answer key|estimated|confidence|provenance|teacher_check|key_check|working 1|tie-break|disputed/i;

const q = (over: Partial<GradedQuestion>): GradedQuestion => ({
  q_no: "1", max_marks: 3, marks_awarded: 2, not_attempted: false, counted: true, needs_review: false,
  has_subparts: false, subpart_grades: [], feedback: "", or_group: null,
  points: [], ...over,
} as GradedQuestion);

const graded: GradedQuestion[] = [
  q({ q_no: "1", marks_awarded: 1, feedback: "No answer key was uploaded, so the estimated scheme was used.",
      points: [{ id: "1.1", max_marks: 1, marks_awarded: 0, reason: "Marked against the AI-generated key: final value differs.", verdict: "none" },
               { id: "1.2", max_marks: 2, marks_awarded: 1, reason: "Net factor income paid abroad must be subtracted.", verdict: "partial" }] as never }),
  q({ q_no: "2", marks_awarded: 0, max_marks: 2, feedback: "Confidence: low. The generated answer may differ.",
      points: [{ id: "2.1", max_marks: 2, marks_awarded: 0, reason: "Generated key says imports exceed exports.", verdict: "none" }] as never }),
  q({ q_no: "3", marks_awarded: 1, max_marks: 1, feedback: "Correct." }),
];

const session = {
  id: "s1", title: "Macro test", source: "upload", subject: "Economics", class_grade: "12", key_paths: [],
  rubric_status: "ready", total_marks: 6,
  rubric: { total_marks: 6, total_questions: 3, key_pin: { version: 2, hash: "abcd", status: "edited", source: "generated" },
            questions: [{ q_no: "1", question_text: "", marks: 3, points: [], subparts: [], provenance: "generated_tiebreak",
                          key_check: { status: "check", reasons: ["Independent workings disagreed (9,770 vs 9,630)."] } }] },
} as unknown as CheckSession;

const sheet = {
  id: "x", session_id: "s1", student_id: "st", student_name: "Arjun", roll_no: "7", status: "approved",
  ai_marks: 2, max_marks: 6, final_marks: 2, grace_marks: 0, checked_at: "2026-12-24T10:00:00Z",
  ai_result: { graded_questions: graded, total_marks_awarded: 2, max_marks: 6, key: { version: 1, hash: "ef01" },
               recheck: { reason: "key_changed", affected_questions: ["1"], changed_questions: ["1"], previous_total: 3, total: 2 } },
} as unknown as CheckSheet;

describe("parent-facing output after a generated key", () => {
  it("the WhatsApp message says nothing about the key", () => {
    const score = copyScore(sheet, 6)!;
    const text = parentMessage(session, sheet, score, "https://example.org/r/abc");
    expect(text).not.toMatch(KEY_TELLS);
    expect(isClean(text)).toBe(true);
  });

  it("the marked copy prints no line that gives the key away", () => {
    const lines = graded.flatMap(g => [questionComment(g), marksText(g), subpartLine(g), chipText(g)]).filter(Boolean) as string[];
    for (const l of lines) {
      expect(l).not.toMatch(KEY_TELLS);
      expect(isClean(l)).toBe(true);
    }
    // the honest reason survives; the lines that named the key are dropped, not rewritten
    expect(questionComment(graded[0])).toBe("Net factor income paid abroad must be subtracted.");
    expect(questionComment(graded[1])).toBeNull();
  });

  it("the report's observations print only clean reasons", () => {
    const notes = observations(graded).map(o => o.note);
    expect(notes).toEqual(["Net factor income paid abroad must be subtracted."]);
  });
});
