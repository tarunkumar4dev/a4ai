// The figures at the top of a report and the "Topics to focus on" card.
//
// The rule these tests exist to hold: a figure that cannot be computed honestly is left out. A class
// average from four copies, a topic with no name, an observation with no reason behind it — each is
// omitted rather than filled in, because on a report a parent reads, a plausible invention is worse
// than a gap.

import { describe, expect, it } from "vitest";
import { classAverage, marksLost, MIN_CLASS_COPIES, observations, topicsToFocus } from "./reportSummary";
import type { Advice, GradedQuestion } from "./AiGradeBreakdown";
import type { CheckSheet } from "./copyCheckerApi";

const q = (q_no: string, got: number, of: number, extra: Partial<GradedQuestion> = {}): GradedQuestion => ({
  q_no, marks_awarded: got, max_marks: of, student_answer_summary: "x", key_concepts_found: [],
  key_concepts_missed: [], feedback: "", confidence: "high", legibility_issue: false,
  not_attempted: false, points: [], has_subparts: false, subpart_grades: [], ...extra,
});

const sheet = (final: number | null): CheckSheet =>
  ({ id: "s", status: final == null ? "uploaded" : "approved", final_marks: final,
     grace_marks: 0, ai_result: null } as unknown as CheckSheet);

const advice = (byLeaf: Record<string, { concept: string }>, strengths: string[] = []): Advice =>
  ({ by_leaf: byLeaf, strengths } as unknown as Advice);

// ── class average ────────────────────────────────────────────────────

describe("class average", () => {
  it("is withheld until there are enough copies to mean anything", () => {
    const few = Array.from({ length: MIN_CLASS_COPIES - 1 }, () => sheet(15));
    expect(classAverage(few, 20)).toBeNull();
  });

  it("is given once there are, and says how many it is drawn from", () => {
    const ten = Array.from({ length: 10 }, (_, i) => sheet(10 + i));   // 10..19, mean 14.5
    expect(classAverage(ten, 20)).toEqual({ avgPct: 72.5, copies: 10 });
  });

  it("counts only copies that have a result", () => {
    const mixed = [...Array.from({ length: 10 }, () => sheet(16)), sheet(null), sheet(null)];
    expect(classAverage(mixed, 20)).toEqual({ avgPct: 80, copies: 10 });
  });

  it("is withheld when the paper has no maximum to divide by", () => {
    expect(classAverage(Array.from({ length: 12 }, () => sheet(10)), 0)).toBeNull();
  });
});

// ── observations ─────────────────────────────────────────────────────

describe("observations", () => {
  it("cites the question and the reason the marking actually gave, biggest loss first", () => {
    const counted = [
      q("1", 1, 2, { deduction_reason: "Formula right, the ×100 is missing." }),
      q("2", 0, 5, { deduction_reason: "Both laws of refraction were left out." }),
      q("3", 3, 3, { deduction_reason: "" }),
    ];
    expect(observations(counted)).toEqual([
      { ref: "Q2", note: "Both laws of refraction were left out." },
      { ref: "Q1", note: "Formula right, the ×100 is missing." },
    ]);
  });

  it("says nothing about an answer with no reason stored", () => {
    expect(observations([q("1", 0, 4)])).toEqual([]);
  });

  it("falls back to a marking point's reason when the answer has none", () => {
    const counted = [q("4", 0, 3, {
      points: [{ id: "4.1", text: "", expected: "e", max_marks: 3, marks_awarded: 0,
                 verdict: "none", evidence: "", reason: "Used the wrong formula." }],
    } as Partial<GradedQuestion>)];
    expect(observations(counted)).toEqual([{ ref: "Q4", note: "Used the wrong formula." }]);
  });

  it("never prints a hedged reason", () => {
    const counted = [q("1", 0, 4, { deduction_reason: "The student seems to have misread it." })];
    expect(observations(counted)).toEqual([]);
  });

  it("leaves a full-mark or unattempted answer out", () => {
    const counted = [q("1", 3, 3, { deduction_reason: "r" }),
                     q("2", 0, 3, { not_attempted: true, deduction_reason: "r" })];
    expect(observations(counted)).toEqual([]);
  });

  it("stops at three", () => {
    const counted = Array.from({ length: 6 }, (_, i) =>
      q(String(i), 0, 6 - i, { deduction_reason: `reason ${i}` }));
    expect(observations(counted)).toHaveLength(3);
  });
});

// ── topics to focus on ───────────────────────────────────────────────

describe("topics to focus on", () => {
  const a = advice({ "1": { concept: "Laws of refraction" }, "2": { concept: "Laws of refraction" },
                     "3": { concept: "Quadratic formula" } });

  it("groups the marks lost by concept, biggest first", () => {
    const counted = [q("1", 0, 2), q("2", 1, 3), q("3", 0, 5)];
    expect(topicsToFocus(counted, a)).toEqual([
      { concept: "Quadratic formula", refs: ["Q3"], marksLost: 5 },
      { concept: "Laws of refraction", refs: ["Q1", "Q2"], marksLost: 4 },
    ]);
  });

  it("is empty when nothing lost marks, so the card is not drawn at all", () => {
    expect(topicsToFocus([q("1", 2, 2), q("3", 5, 5)], a)).toEqual([]);
  });

  it("shows one when only one qualifies, without padding it out", () => {
    expect(topicsToFocus([q("3", 2, 5)], a)).toHaveLength(1);
  });

  it("stops at five", () => {
    const many = advice(Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [String(i), { concept: `Concept ${i}` }])));
    const counted = Array.from({ length: 8 }, (_, i) => q(String(i), 0, i + 1));
    expect(topicsToFocus(counted, many)).toHaveLength(5);
  });

  it("does not contradict a strength the report just praised", () => {
    const praised = advice({ "1": { concept: "Laws of refraction" }, "3": { concept: "Quadratic formula" } },
                           ["Your Laws of refraction answers were exact"]);
    expect(topicsToFocus([q("1", 0, 2), q("3", 0, 5)], praised).map(t => t.concept))
      .toEqual(["Quadratic formula"]);
  });

  it("skips a question whose concept the advice never named", () => {
    expect(topicsToFocus([q("9", 0, 4)], a)).toEqual([]);
  });

  it("is empty without advice, because the names come from there", () => {
    expect(topicsToFocus([q("1", 0, 2)], null)).toEqual([]);
  });

  it("keeps a concept label to six words", () => {
    const wordy = advice({ "1": { concept: "One two three four five six seven eight" } });
    expect(topicsToFocus([q("1", 0, 2)], wordy)[0].concept).toBe("One two three four five six");
  });

  it("counts a teacher's changed marks, not the AI's", () => {
    const counted = [q("3", 0, 5, { teacher_marks: 4 })];
    expect(marksLost(counted[0])).toBe(1);
    expect(topicsToFocus(counted, a)[0].marksLost).toBe(1);
  });
});
