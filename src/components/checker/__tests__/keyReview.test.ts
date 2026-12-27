// Phase 3 (CHECKER_KEY_CONFIRM), teacher side: when the key review screen holds checking back, what it shows
// first, which copies are stale after a key change, and that a stale copy cannot reach a parent unnoticed.

import { describe, expect, it } from "vitest";
import type { CheckSession, CheckSheet, KeyVersion, Rubric } from "../copyCheckerApi";
import {
  affectedOverrides, changedSince, draftError, hasGeneratedKey, keyPin, needsKeyConfirm, newDraft, reviewLeaves,
  shouldGate, showKeyButton, splitError, staleCopies, staleIssue, toEdit,
} from "../keyReview";

const rubric = (status: string | null, version = 1): Rubric => ({
  total_marks: 9, total_questions: 3,
  ...(status ? { key_pin: { version, hash: "abcd", status: status as never, source: "generated" } } : {}),
  questions: [
    { q_no: "1", question_text: "NNP and GDP", marks: 6, points: [], subparts: [
      { sub_id: "1a", text: "NNP at MP", marks: 3, provenance: "generated_tiebreak",
        key_check: { status: "check", reasons: ["Independent workings disagreed (9,770 vs 9,630); the majority gives 9,630."],
                     values: { draft: "9,770", a: "9,770", b: "9,630", c: "9,630" } },
        points: [{ id: "1a.1", text: "Formula", expected: "NNP = …", marks: 1 },
                 { id: "1a.2", text: "Working", expected: "9,600 − 70 + 100", marks: 1 },
                 { id: "1a.3", text: "Answer", expected: "= ₹9,630 crore", marks: 1, final_value: "₹9,630 crore" }] },
      { sub_id: "1b", text: "GDP at FC", marks: 3, provenance: "generated_agreed", key_check: { status: "ok" },
        points: [{ id: "1b.1", text: "Answer", expected: "₹9,650 crore", marks: 3, final_value: "₹9,650 crore" }] },
    ] },
    { q_no: "2", question_text: "Two causes", marks: 2, provenance: "generated_disputed",
      key_check: { status: "teacher_check", reasons: ["The workings do not agree."] }, subparts: [],
      points: [{ id: "2.1", text: "a", expected: "imports > exports", marks: 1 }, { id: "2.2", text: "b", expected: "outflow", marks: 1 }] },
    { q_no: "3", question_text: "MCQ", marks: 1, answer_type: "mcq", correct_option: "b", key_check: { status: "ok" },
      subparts: [], points: [{ id: "3.1", text: "Option", expected: "(b)", marks: 1 }] },
  ],
});

const session = (over: Partial<CheckSession> = {}): CheckSession => ({
  id: "s1", title: "Macro test", source: "upload", test_id: null, batch_id: null, subject: "Economics", class_grade: "12",
  strictness: "medium", report_level: "simple", qp_paths: ["p"], key_paths: [], rubric: rubric("generated"),
  rubric_status: "ready", rubric_error: null, solutions: null, solutions_status: "none", total_marks: 9,
  created_at: "2026-12-24", ...over,
});

const sheet = (id: string, version: number | null, gq: { q_no: string; marks_awarded: number; teacher_marks?: number }[],
  status: CheckSheet["status"] = "approved"): CheckSheet => ({
  id, session_id: "s1", student_id: null, student_name: "Arjun", roll_no: null, pages: ["x"], status,
  ai_result: { graded_questions: gq.map(q => ({ ...q, max_marks: 6 })) as never, ...(version ? { key: { version, hash: null } } : {}) } as never,
  ai_marks: 0, max_marks: 9, final_marks: 0, feedback: null, error: null, created_at: "", updated_at: "",
  advice: null, advice_status: "none",
});

describe("the gate", () => {
  it("never holds up a single copy", () => {
    expect(shouldGate("gate", session(), 1)).toBe(false);
  });

  it("asks once before 2+ copies while the generated key is undecided", () => {
    expect(shouldGate("gate", session(), 2)).toBe(true);
    expect(shouldGate("gate", session(), 30)).toBe(true);
  });

  it("asks also while the key is still being prepared (the screen offers to start anyway)", () => {
    expect(shouldGate("gate", session({ rubric: null, rubric_status: "building" }), 5)).toBe(true);
  });

  it("does not open on a failed scheme (its own Retry is the way forward)", () => {
    expect(shouldGate("gate", session({ rubric: null, rubric_status: "failed" }), 5)).toBe(false);
  });

  it("does not ask once the teacher decided, or for a teacher key, or below the gate step", () => {
    for (const s of ["confirmed", "skipped", "edited", "teacher_key"]) expect(shouldGate("gate", session({ rubric: rubric(s) }), 5)).toBe(false);
    expect(shouldGate("gate", session({ key_paths: ["k.jpg"] }), 5)).toBe(false);
    expect(shouldGate("gate", session({ source: "test" }), 5)).toBe(false);
    for (const stage of ["off", "generator", "button"] as const) expect(shouldGate(stage, session(), 5)).toBe(false);
  });

  it("an older check without a pin is not gated mid-way", () => {
    expect(needsKeyConfirm(session({ rubric: rubric(null) }))).toBe(false);
    expect(keyPin(null).status).toBe("legacy");
  });
});

describe("the review button", () => {
  it("shows from the button step for a key that is not the teacher's own", () => {
    expect(showKeyButton("button", session())).toBe(true);
    expect(showKeyButton("gate", session())).toBe(true);
    expect(showKeyButton("generator", session())).toBe(false);
    expect(showKeyButton("button", session({ rubric_status: "building" }))).toBe(false);
    expect(hasGeneratedKey(session({ rubric: { ...rubric(null), answers_from: "saved_test" } }))).toBe(false);
    expect(hasGeneratedKey(session({ rubric: rubric(null) }))).toBe(true);           // legacy, no key file
    expect(hasGeneratedKey(session({ rubric: rubric(null), key_paths: ["k"] }))).toBe(false);
  });
});

describe("the review screen", () => {
  it("puts needs-teacher-check first, then check, the rest after, in paper order", () => {
    const leaves = reviewLeaves(rubric("generated"));
    expect(leaves.map(l => [l.label, l.status])).toEqual([
      ["Q2", "teacher_check"], ["Q1 (a)", "check"], ["Q1 (b)", "ok"], ["Q3", "ok"]]);
    expect(leaves[1].finals.map(p => p.final_value)).toEqual(["₹9,630 crore"]);
    expect(leaves[3].option).toBe("b");
  });

  it("validates a mark split against the question's maximum", () => {
    expect(splitError([1, 1, 1], 3)).toBeNull();
    expect(splitError([0.5, 1, 1.5], 3)).toBeNull();
    expect(splitError([1, 1, 2], 3)).toBe("These add up to 4, but the question is out of 3.");
    expect(splitError([1, NaN, 2], 3)).toBe("Every mark must be 0 or more.");
  });

  it("turns the teacher's typing into an edit only where something changed", () => {
    const leaf = reviewLeaves(rubric("generated")).find(l => l.id === "1a")!;
    expect(toEdit(leaf, newDraft(leaf))).toBeNull();
    expect(toEdit(leaf, { finals: { 0: "₹9,630 crore" }, marks: {} })).toBeNull();
    expect(toEdit(leaf, { finals: { 0: "₹9,640 crore" }, marks: {} }))
      .toEqual({ id: "1a", final_value: "₹9,640 crore", final_index: 0 });
    expect(toEdit(leaf, { finals: {}, marks: { "1a.1": "0.5", "1a.3": "1.5" } })?.points)
      .toEqual([{ id: "1a.1", marks: 0.5 }, { id: "1a.2", marks: 1 }, { id: "1a.3", marks: 1.5 }]);
    expect(draftError(leaf, { finals: {}, marks: { "1a.1": "2" } })).toBe("Q1 (a): These add up to 4, but the question is out of 3.");
    expect(draftError(leaf, { finals: { 0: " " }, marks: {} })).toBe("Q1 (a): write the final answer.");
    const mcq = reviewLeaves(rubric("generated")).find(l => l.id === "3")!;
    expect(toEdit(mcq, { finals: {}, option: "c", marks: {} })).toEqual({ id: "3", option: "c" });
    expect(toEdit(mcq, { ...newDraft(mcq), accepted: ["b", "c"] }))
      .toEqual({ id: "3", accepted_options: ["b", "c"] });
    expect(draftError(mcq, { ...newDraft(mcq), accepted: [] })).toMatch(/at least one/);
  });
});

describe("a key change after checking", () => {
  const versions: KeyVersion[] = [
    { version: 1, status: "generated", source: "generated", changed_questions: [], created_at: "", confirmed_at: null },
    { version: 2, status: "edited", source: "teacher_edited", changed_questions: ["1"], created_at: "", confirmed_at: "" },
    { version: 3, status: "edited", source: "teacher_edited", changed_questions: ["2"], created_at: "", confirmed_at: "" },
  ];

  it("lists the questions changed between two versions", () => {
    expect(changedSince(versions, 1, 3)).toEqual(["1", "2"]);
    expect(changedSince(versions, 2, 3)).toEqual(["2"]);
    expect(changedSince(versions, 3, 3)).toEqual([]);
  });

  it("marks stale only the copies graded with an older key", () => {
    const s = session({ rubric: rubric("edited", 3) });
    const sheets = [sheet("old", 1, [{ q_no: "1", marks_awarded: 2 }]), sheet("mid", 2, [{ q_no: "1", marks_awarded: 2 }]),
      sheet("new", 3, [{ q_no: "1", marks_awarded: 2 }]), sheet("legacy", null, [{ q_no: "1", marks_awarded: 2 }]),
      sheet("checking", 1, [{ q_no: "1", marks_awarded: 2 }], "checking")];
    const stale = staleCopies(s, sheets, versions, "generator");
    expect([...stale.entries()]).toEqual([["old", ["1", "2"]], ["mid", ["2"]], ["legacy", ["1", "2"]]]);
    expect(staleCopies(s, sheets, versions, "off").size).toBe(0);
  });

  it("names the changed questions whose override the teacher decides on", () => {
    const sh = sheet("x", 1, [{ q_no: "1", marks_awarded: 2, teacher_marks: 4 }, { q_no: "2", marks_awarded: 1, teacher_marks: 2 },
      { q_no: "3", marks_awarded: 1 }]);
    expect(affectedOverrides(sh, ["1", "3"]).map(q => q.q_no)).toEqual(["1"]);
  });

  it("a stale copy cannot go to a parent until re-checked or sent as it is on purpose", () => {
    const stale = new Map([["x", ["1"]]]);
    expect(staleIssue("x", stale, new Set())).toMatch(/answer key changed after this copy was checked \(Q1\)/);
    expect(staleIssue("x", stale, new Set(["x"]))).toBeNull();
    expect(staleIssue("y", stale, new Set())).toBeNull();
    expect(staleIssue("x", undefined, new Set())).toBeNull();
  });
});
