// The numbers at the top of a report and the "Topics to focus on" card, worked out from the stored
// marks. No model call: every figure here is arithmetic over data already saved, which is why adding
// these two sections costs nothing per copy.
//
// Anything that cannot be computed honestly is omitted rather than filled in. A class average from four
// copies is not a class average; a topic with no concept name is not a topic. An empty section is a
// smaller failure than a made-up one.

import { effectiveMarks, type Advice, type GradedQuestion } from "./AiGradeBreakdown";
import { isClean, safeText } from "./reportLanguage";
import { finalTotal } from "./copyTotal";
import type { CheckSheet } from "./copyCheckerApi";

/** Below this many graded copies there is no class to average. A parent reading "class average 48%"
 *  from four copies would be reading noise, and would compare their child against it anyway. */
export const MIN_CLASS_COPIES = 10;

export type ClassAverage = { avgPct: number; copies: number };

export function classAverage(sheets: CheckSheet[], paperMax: number): ClassAverage | null {
  if (!(paperMax > 0)) return null;
  const totals = sheets.map(s => finalTotal(s, paperMax)).filter((t): t is number => t != null);
  if (totals.length < MIN_CLASS_COPIES) return null;
  const avg = totals.reduce((a, b) => a + b, 0) / totals.length;
  return { avgPct: Math.round((avg / paperMax) * 1000) / 10, copies: totals.length };
}

export const marksLost = (q: GradedQuestion): number =>
  Math.max(0, Math.round((q.max_marks - effectiveMarks(q)) * 100) / 100);

/** The reason this answer lost marks, if there is a real one fit to print. Reads the question's own
 *  deduction_reason first, then its marking points' — never invents one. */
function reasonFor(q: GradedQuestion): string {
  const own = safeText(q.deduction_reason);
  if (own) return own;
  const subs = q.subpart_grades || [];
  for (const leaf of subs.length ? subs : [q]) {
    const fromLeaf = safeText(leaf.deduction_reason);
    if (fromLeaf) return fromLeaf;
    const point = (leaf.points || []).find(p => p.marks_awarded < p.max_marks && isClean(p.reason) && p.reason);
    if (point?.reason) return point.reason;
  }
  return "";
}

export type Observation = { ref: string; note: string };

/** Two or three things worth saying, each tied to a question that actually lost marks and to the reason
 *  the marking gave. No "good effort": a line that could be written without reading the paper is noise. */
export function observations(counted: GradedQuestion[], limit = 3): Observation[] {
  return counted
    .filter(q => !q.not_attempted && marksLost(q) > 0)
    .map(q => ({ q, lost: marksLost(q), note: reasonFor(q) }))
    .filter(x => x.note)
    .sort((a, b) => b.lost - a.lost)
    .slice(0, limit)
    .map(({ q, note }) => ({ ref: `Q${q.q_no}`, note }));
}

export type FocusTopic = { concept: string; refs: string[]; marksLost: number };

/** Up to five concepts the marks actually went on, biggest first. The concept names come from the
 *  advice the pipeline already produced — never coined here — so a copy without advice gets no card. */
export function topicsToFocus(counted: GradedQuestion[], advice: Advice | null, limit = 5): FocusTopic[] {
  if (!advice) return [];
  const byConcept = new Map<string, FocusTopic>();
  for (const q of counted) {
    const lost = marksLost(q);
    if (lost <= 0 || q.not_attempted) continue;
    const keys = [q.q_no, ...(q.subpart_grades || []).map(s => s.sub_id)].filter(Boolean) as string[];
    const concept = keys.map(k => advice.by_leaf?.[k]?.concept).find(c => c && isClean(c));
    if (!concept) continue;                       // no name for it: better nothing than "revise this"
    const short = concept.split(/\s+/).slice(0, 6).join(" ");
    const row = byConcept.get(short) || { concept: short, refs: [], marksLost: 0 };
    row.refs.push(`Q${q.q_no}`);
    row.marksLost = Math.round((row.marksLost + lost) * 100) / 100;
    byConcept.set(short, row);
  }
  // A concept the report has just praised must not reappear as something to work on.
  const praised = (advice.strengths || []).join(" ").toLowerCase();
  return [...byConcept.values()]
    .filter(t => !praised.includes(t.concept.toLowerCase()))
    .sort((a, b) => b.marksLost - a.marksLost)
    .slice(0, limit);
}
