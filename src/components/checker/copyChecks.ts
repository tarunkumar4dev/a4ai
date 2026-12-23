// Teacher-only checks on one checked copy (backend CHECKER_MAPPING=v2): the name written on the sheet against the
// student row, handwriting that matched no question, and what moved when the same copy was checked again.
// Nothing here is ever drawn on a report, a marked copy or a parent message.

import type { CheckSheet } from "./copyCheckerApi";

const firstWord = (s: string | null | undefined) => (s || "").trim().split(/\s+/)[0]?.toLowerCase() || "";

/** The copy carries a different name than its student row and the teacher has not confirmed it for this row.
 *  Until they do, it is not shared with a parent. */
export function nameNeedsConfirm(sheet: Pick<CheckSheet, "student_name" | "ai_result">): boolean {
  const nc = sheet.ai_result?.name_check;
  if (!nc || nc.status !== "mismatch") return false;
  if (nc.confirmed_at && nc.confirmed_roster === sheet.student_name) return false;
  // Moved to another student since the check: fine if the new row starts with the name written on the sheet.
  if (nc.roster !== sheet.student_name && firstWord(sheet.ai_result?.name_on_sheet) === firstWord(sheet.student_name)) {
    return false;
  }
  return true;
}

/** "page 2, about 10–90% down" for a block (pages counted from 1 for the teacher). */
export function where(page: number, y0: number, y1?: number): string {
  const pct = (y: number) => Math.round(Math.max(0, Math.min(1000, y)) / 10);
  return `page ${page + 1}, about ${pct(y0)}%${y1 != null ? `–${pct(y1)}%` : ""} down`;
}

export type CopyCheckLine = { kind: "name" | "orphan" | "recheck"; text: string };

export function copyCheckLines(sheet: Pick<CheckSheet, "student_name" | "ai_result">): CopyCheckLine[] {
  const r = sheet.ai_result;
  if (!r) return [];
  const out: CopyCheckLine[] = [];
  if (nameNeedsConfirm(sheet)) {
    out.push({ kind: "name", text: `The name written on the sheet is “${r.name_on_sheet}”, but this copy is filed under ${sheet.student_name}.` });
  }
  const regions = new Map((r.mapping?.regions || []).map(g => [g.id, g]));
  for (const o of r.mapping?.orphans || []) {
    const last = regions.get(o.regions[o.regions.length - 1]);
    const label = o.label ? ` (labelled “${o.label}”)` : "";
    out.push({ kind: "orphan", text: `Writing on ${where(o.page_index, o.y_start, last?.y_end)}${label} was not matched to any question: “${o.gist}”. Check it and give marks if it answers a question.` });
  }
  const rc = r.recheck;
  if (rc?.same_inputs && rc.changed_questions.length) {
    out.push({ kind: "recheck", text: `Checked again with the same pages and marking scheme, but the marks of ${rc.changed_questions.map(q => `Q${q}`).join(", ")} changed (total ${rc.previous_total ?? "?"} → ${rc.total ?? "?"}). Please look at ${rc.changed_questions.length === 1 ? "it" : "them"}.` });
  }
  return out;
}
