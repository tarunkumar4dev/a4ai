// src/components/checker/copyTotal.ts
// THE total of a Check Copies copy. Every screen, PDF, picture, message and export that shows a copy's total
// gets it from here; nothing else adds marks up.
//
// The rule (the same as the database trigger a4_check_sheet_final, migrations 47 / 55, and the backend's
// app/services/answer_checker/marked_copy.py copy_total — the cases in copyTotal.cases.json run against both):
//
//   1. Earned marks:
//        approved with final_marks → final_marks − grace marks  (the server's own total; it already holds the grace)
//        otherwise, once checked   → the teacher's per-question total (teacher_total), else the checker's total
//                                    (total_marks_awarded), else ai_marks, else the counted questions added up.
//   2. Neither (not approved and no ai_result yet)                       → no total (null).
//   3. Grace marks on top, lowered so that earned + grace never goes above the paper's maximum
//      (in half marks, as the database does after a re-check). Earned marks themselves are never cut.
//   4. Final total = earned + grace, to two decimals.
//
// Who sees what:
//   - students and parents: only the final number — totalText() "21", totalOutOf() "21/40". Never "19+2*",
//     never the word "grace".
//   - the teacher: the same final number as the headline; graceBreakdown() "19 + 2 grace = 21" beside it.

import type { GradedQuestion } from "./AiGradeBreakdown";

const roundMarks = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export interface CopyTotal {
  /** the marks the checking gave, with the teacher's per-question changes */
  earned: number;
  /** grace marks that count (already lowered if they would pass the maximum) */
  grace: number;
  /** earned + grace: the one number students, parents and the headline show */
  total: number;
  /** the paper's maximum used for the cap, null when unknown */
  max: number | null;
}

type Mark = number | string | null | undefined;          // PostgREST can hand numeric columns over as strings
/** The fields of a check_sheets row the total is made from (a CheckSheet fits). */
export interface TotalInput {
  status?: string | null;
  final_marks?: Mark;
  grace_marks?: Mark;
  ai_marks?: Mark;
  max_marks?: Mark;
  ai_result?: {
    teacher_total?: Mark;
    total_marks_awarded?: Mark;
    max_marks?: Mark;
    graded_questions?: Pick<GradedQuestion, "marks_awarded" | "teacher_marks" | "counted">[] | null;
  } | null;
}

/** Grace marks stored on the copy (0 before migration 47, never negative). */
export const storedGrace = (s: Pick<TotalInput, "grace_marks">) => Math.max(0, num(s.grace_marks) ?? 0);

/** The paper's maximum as the copy knows it. Callers that have the rubric pass countedTotal(rubric) instead. */
export const sheetMax = (s: Pick<TotalInput, "max_marks" | "ai_result">) =>
  num(s.max_marks ?? s.ai_result?.max_marks) || null;

const questionMarks = (q: Pick<GradedQuestion, "teacher_marks" | "marks_awarded">) =>
  num(q.teacher_marks) ?? num(q.marks_awarded) ?? 0;

/** Earned + grace for a copy, by the rule above. null = not checked yet. */
export function copyTotal(s: TotalInput, paperMax?: number | null): CopyTotal | null {
  const r = s.ai_result;
  const stored = storedGrace(s);
  const final = num(s.final_marks);

  let earned: number;
  if (s.status === "approved" && final != null) earned = final - stored;
  else if (!r) return null;
  else {
    earned = num(r.teacher_total) ?? num(r.total_marks_awarded) ?? num(s.ai_marks)
      ?? (r.graded_questions ?? []).filter(q => q.counted !== false).reduce((a, q) => a + questionMarks(q), 0);
  }
  earned = roundMarks(earned);

  const max = num(paperMax) || sheetMax(s);
  let grace = stored;
  if (max != null && max > 0 && earned + grace > max) grace = Math.max(0, Math.floor((max - earned) * 2) / 2);

  return { earned, grace, total: roundMarks(earned + grace), max };
}

/** The final total as a number. null = not checked yet. */
export const finalTotal = (s: TotalInput, paperMax?: number | null): number | null => copyTotal(s, paperMax)?.total ?? null;

/** "21" — the headline, for everyone. null = not checked yet. */
export function totalText(s: TotalInput, paperMax?: number | null): string | null {
  const t = copyTotal(s, paperMax);
  return t ? `${t.total}` : null;
}

/** "21/40" (just "21" when the maximum is unknown). null = not checked yet. */
export function totalOutOf(s: TotalInput, paperMax?: number | null): string | null {
  const t = copyTotal(s, paperMax);
  return t ? (t.max != null ? `${t.total}/${t.max}` : `${t.total}`) : null;
}

/** Teacher only: "19 + 2 grace = 21". null when no grace counts. Never put this in front of a student or parent. */
export function graceBreakdown(s: TotalInput, paperMax?: number | null): string | null {
  const t = copyTotal(s, paperMax);
  return t && t.grace > 0 ? `${t.earned} + ${t.grace} grace = ${t.total}` : null;
}
