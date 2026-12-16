// With the flag off, nothing about "give everyone full marks" exists for the teacher — and nothing
// reads a column, table or function from migration 56. That independence is what lets this code ship
// before the migration is applied: the server 404s its endpoints, and the button is never drawn.

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AiQuestionList, type GradedQuestion } from "../AiGradeBreakdown";
import type { CheckSheet } from "../copyCheckerApi";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const question = (q_no: string): GradedQuestion => ({
  q_no, max_marks: 3, marks_awarded: 1, student_answer_summary: "what the student wrote",
  key_concepts_found: [], key_concepts_missed: [], feedback: "", confidence: "high",
  legibility_issue: false, not_attempted: false, points: [], has_subparts: false, subpart_grades: [],
});

const mount = (props: Parameters<typeof AiQuestionList>[0]) =>
  act(() => root.render(React.createElement(AiQuestionList, props)));

const labels = () => [...host.querySelectorAll("button")].map(b => b.getAttribute("aria-label") || "");

/** The set the session view derives from the copies themselves. */
const givenSubIds = (sheets: CheckSheet[]) => new Set(
  sheets.flatMap(s => (s.leniency_audit || []).filter(e => !e.undone_at).map(e => e.sub_id)));

it("draws no give-to-class button when the handler is withheld", () => {
  mount({ questions: [question("1"), question("2")] });
  expect(labels().filter(l => /full marks on question/i.test(l))).toEqual([]);
  expect(host.textContent).not.toContain("class");
});

it("draws one per question when it is passed", () => {
  mount({ questions: [question("1"), question("2")], onGiveToClass: () => {} });
  expect(labels().filter(l => /full marks on question/i.test(l))).toHaveLength(2);
});

it("marks a question already given, and offers to take that one back", () => {
  mount({ questions: [question("1"), question("2")], onGiveToClass: () => {},
          givenToClass: new Set(["1"]) });
  expect(labels()).toContain("Take question 1 back from the class");
  expect(labels()).toContain("Give everyone full marks on question 2");
});

it("reads a sheet from before migration 56, which has no leniency column at all", () => {
  // PostgREST's select("*") simply has no such key until the migration runs.
  expect(givenSubIds([{ id: "a" } as CheckSheet,
                      { id: "b", leniency_audit: null } as CheckSheet]).size).toBe(0);
});

it("counts a question as given once, and forgets it after an undo", () => {
  const sheets = [
    { id: "a", leniency_audit: [{ sub_id: "1", original_marks: 1, adjusted_marks: 3 }] },
    { id: "b", leniency_audit: [{ sub_id: "1", original_marks: 0.5, adjusted_marks: 3 }] },
    { id: "c", leniency_audit: [{ sub_id: "2", original_marks: 1, adjusted_marks: 2,
                                  undone_at: "2026-12-16T00:00:00Z" }] },
  ] as CheckSheet[];
  expect([...givenSubIds(sheets)]).toEqual(["1"]);
});
