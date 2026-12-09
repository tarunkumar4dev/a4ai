// src/components/checker/checkerExport.ts
// "Export Results" for a Check Copies session → one-sheet .xlsx, built in the browser from check_sheets.
// SheetJS is loaded only when the teacher exports (keeps it out of the page bundle).

import { effectiveMarks, effectiveTotal } from "./AiGradeBreakdown";
import { countedTotal, type CheckSession, type CheckSheet } from "./copyCheckerApi";

const round1 = (n: number) => Math.round(n * 10) / 10;

/** A copy with its result: final at once (migration 47 turns "checked" into "approved"; before 47 it stays "checked"). */
export const isChecked = (s: CheckSheet) => s.status === "checked" || s.status === "approved";

/** Grace marks the teacher added on top of the AI's marks (0 before migration 47). */
export const graceOf = (s: CheckSheet) => Math.max(0, Number(s.grace_marks ?? 0) || 0);

/** The marks the checking gave (no grace). Approved: final_marks minus the grace (47 keeps final = AI + grace;
 *  older copies may carry marks typed at approval); otherwise the AI total. */
export function baseTotal(s: CheckSheet): number | null {
  if (s.status === "approved" && s.final_marks != null) return round1(Number(s.final_marks) - graceOf(s));
  return s.ai_result ? effectiveTotal(s.ai_result) : null;
}

/** Total that counts for a copy: the checked marks + grace. */
export function sheetTotal(s: CheckSheet): number | null {
  const b = baseTotal(s);
  return b == null ? null : round1(b + graceOf(s));
}

/** "27+2*" with grace marks (the * marks them), "27" without. null = not checked. */
export function marksText(s: CheckSheet): string | null {
  const b = baseTotal(s);
  if (b == null) return null;
  const g = graceOf(s);
  return g ? `${round1(b)}+${round1(g)}*` : `${round1(b)}`;
}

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
    ...qNos.map(q => `Q${q} Marks`), "Overall Remarks (AI)"];

  const rows = sheets.map(s => {
    const r = s.ai_result;
    const base = baseTotal(s);
    const total = sheetTotal(s);
    const max = Number(s.max_marks ?? r?.max_marks ?? (session.rubric ? countedTotal(session.rubric) : session.total_marks) ?? 0) || null;
    const byQ = new Map((r?.graded_questions ?? []).map(q => [q.q_no, q]));
    return [
      s.student_name,
      s.roll_no ?? "",
      base ?? "",
      base != null ? graceOf(s) : "",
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
