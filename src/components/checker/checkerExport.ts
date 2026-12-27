// src/components/checker/checkerExport.ts
// "Export Results" for a Check Copies session → one-sheet .xlsx, built in the browser from check_sheets.
// SheetJS is loaded only when the teacher exports (keeps it out of the page bundle).

import { effectiveMarks } from "./AiGradeBreakdown";
import { countedTotal, type CheckSession, type CheckSheet } from "./copyCheckerApi";
import { copyTotal, storedGrace } from "./copyTotal";

const round1 = (n: number) => Math.round(n * 10) / 10;

/** A copy with its result: final at once (migration 47 turns "checked" into "approved"; before 47 it stays "checked"). */
export const isChecked = (s: CheckSheet) => s.status === "checked" || s.status === "approved";

/** A copy a student or parent may be shown. Migration 55 holds a copy the check could not grade safely at
 *  "checked" with review_blocked set, so isChecked() alone is no longer enough to publish: on 15 Dec a
 *  parent was sent 0 out of 86 for a copy that turned out to be the question paper. Teacher-facing views
 *  keep using isChecked() — the teacher is exactly who needs to see a held-back copy. */
export const isPublishable = (s: CheckSheet) => isChecked(s) && !s.review_blocked;

/** The codes behind a held-back copy, in the order the checker put them. */
export const blockReasons = (s: CheckSheet): string[] => s.ai_result?.review?.blocking ?? [];

/** Each code in a teacher's words. Deliberately cautious: these are signals the checker can see, not
 *  proof of what happened — a copy really can be blank, and a teacher may well decide to publish it. */
export const BLOCK_REASON: Record<string, string> = {
  no_answers_found: "No answer to any question was found on this copy.",
  pages_have_ink_but_no_answers:
    "The pages have writing on them, but none of it matched a question — this may not be the answer sheet.",
  almost_nothing_attempted: "Almost none of the paper was attempted, and nothing scored.",
  assessment_conflict: "Check the answer key, reading or marks on the flagged questions.",
  mapping_conflict: "Check for a missing, repeated or misplaced answer page.",
  upload_incomplete: "Some pages never reached the checker.",
  upload_telemetry_missing: "The checker could not confirm that every page was read.",
  fallback_model: "A backup system checked this copy.",
  bad_scan: "The photos were hard to read.",
  blank_pages: "One or more pages were blank.",
};

/** Grace marks stored on the copy (0 before migration 47). The total itself — and how much of the grace counts —
 *  comes from copyTotal.ts; nothing here adds marks up. */
export const graceOf = storedGrace;

export function questionNumbers(session: CheckSession, sheets: CheckSheet[]): string[] {
  const fromRubric = session.rubric?.questions.map(q => q.q_no) ?? [];
  if (fromRubric.length) return fromRubric;
  const seen: string[] = [];
  for (const s of sheets) for (const q of s.ai_result?.graded_questions ?? []) if (!seen.includes(q.q_no)) seen.push(q.q_no);
  return seen;
}

export async function exportSessionResults(session: CheckSession, sheets: CheckSheet[]): Promise<void> {
  const XLSX = await import("xlsx");
  const qNos = questionNumbers(session, sheets);
  const header = ["Student Name", "Roll No", "Marks", "Grace Marks", "Total Marks Awarded", "Max Marks", "Percentage",
    ...qNos.map(q => `Q${q} Marks`), "Overall Remarks"];

  const rows = sheets.map(s => {
    const r = s.ai_result;
    const max = Number(s.max_marks ?? r?.max_marks ?? (session.rubric ? countedTotal(session.rubric) : session.total_marks) ?? 0) || null;
    const t = copyTotal(s, max);              // teacher's sheet: marks, grace that counts, and the final total
    const base = t?.earned ?? null;
    const total = t?.total ?? null;
    const byQ = new Map((r?.graded_questions ?? []).map(q => [q.q_no, q]));
    return [
      s.student_name,
      s.roll_no ?? "",
      base ?? "",
      t ? t.grace : "",
      total ?? "",
      max ?? "",
      total != null && max ? round1((total / max) * 100) : "",
      // an OR-alternative that doesn't count stays empty, so the row adds up to the total
      ...qNos.map(q => { const g = byQ.get(q); return g && g.counted !== false ? effectiveMarks(g) : ""; }),
      r?.overall_remarks ?? "",
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  ws["!cols"] = [{ wch: 24 }, { wch: 8 }, { wch: 8 }, { wch: 11 }, { wch: 12 }, { wch: 10 }, { wch: 11 }, ...qNos.map(() => ({ wch: 9 })), { wch: 60 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Results");
  const name = session.title.replace(/[\\/:*?"<>|]+/g, "_").trim().slice(0, 80) || "check";
  const date = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local date
  XLSX.writeFile(wb, `${name}_${date}_results.xlsx`);
}
