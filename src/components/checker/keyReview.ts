// Phase 3 (CHECKER_KEY_CONFIRM): the generated answer key, teacher-side. Pure functions — the screen is
// KeyReviewDialog.tsx; the server decides everything that changes marks (answer_checker/key_confirm.py).
//
// None of this reaches a parent: "generated", "check this answer" and the competing values are the teacher's
// working, like the review panel.

import type { GradedQuestion } from "./AiGradeBreakdown";
import type {
  CheckSession, CheckSheet, KeyCheck, KeyEdit, KeyPin, KeyStage, KeyVersion, Rubric, RubricPoint, RubricQuestion,
} from "./copyCheckerApi";

export function keyPin(rubric: Rubric | null | undefined): KeyPin {
  const p = rubric?.key_pin;
  return p && p.version ? p : { version: 1, hash: null, status: "legacy" };
}

/** The class's key is generated and the teacher has not confirmed, corrected or started with it yet. */
export const needsKeyConfirm = (session: Pick<CheckSession, "rubric"> | null | undefined): boolean =>
  keyPin(session?.rubric).status === "generated";

/** Some answer in this check's key was not taken from a key the teacher uploaded. */
export function hasGeneratedKey(session: Pick<CheckSession, "rubric" | "source" | "key_paths">): boolean {
  const r = session.rubric;
  if (!r || r.answers_from === "saved_test" || session.source === "test") return false;
  if (r.key_pin) return r.key_pin.source === "generated" || leaves(r).some(l => l.provenance?.startsWith("generated"));
  return (session.key_paths || []).length === 0;
}

/** Ask once before checking: only for 2+ copies at a time (a single copy is never held up), only while the key is
 *  generated and undecided, only at the "gate" rollout step. */
export const shouldGate = (stage: KeyStage, session: CheckSession | null, count: number): boolean =>
  stage === "gate" && count >= 2 && !!session && session.source !== "test" && (session.key_paths || []).length === 0
  && (session.rubric_status === "building" || session.rubric_status === "pending"
      || (session.rubric_status === "ready" && needsKeyConfirm(session)));

/** "Review answer key" in the check (rollout steps 2–4), for a key that is not the teacher's own. */
export const showKeyButton = (stage: KeyStage, session: CheckSession | null): boolean =>
  (stage === "button" || stage === "gate") && !!session && session.rubric_status === "ready" && hasGeneratedKey(session);

export interface ReviewLeaf {
  id: string; label: string; marks: number; points: RubricPoint[];
  accepted?: string[]; finals: RubricPoint[]; option?: string; status: KeyCheck["status"]; check?: KeyCheck;
  provenance?: string; method: string; answerType: string;
}

/** A question without sub-parts is its own leaf; `q` is the question a leaf belongs to. */
type Leaf = {
  q: RubricQuestion; sub_id?: string; marks: number; points: RubricPoint[]; correct_option?: string;
  accepted_options?: string[]; ambiguity?: string; key_check?: KeyCheck; provenance?: string; model_answer?: string; answer_type?: string;
};

function leaves(r: Rubric): Leaf[] {
  return r.questions.flatMap((q): Leaf[] => q.subparts?.length
    ? q.subparts.map(s => ({ ...s, q }))
    : [{ ...q, sub_id: undefined, q }]);
}

const RANK: Record<KeyCheck["status"], number> = { teacher_check: 0, check: 1, ok: 2 };

/** Every answer of the key, "needs teacher check" first, then "check", then the rest (paper order within each). */
export function reviewLeaves(rubric: Rubric | null | undefined): ReviewLeaf[] {
  if (!rubric) return [];
  const out = leaves(rubric).map((l, order) => {
    const id = l.sub_id || l.q.q_no;
    const check: KeyCheck | undefined = l.ambiguity && l.provenance !== "teacher_edited" && rubric?.key_pin?.status !== "confirmed"
      ? { ...l.key_check, status: "teacher_check", reasons: [l.ambiguity] } : l.key_check;
    const sub = l.sub_id ? l.sub_id.replace(l.q.q_no, "") : "";
    return {
      order,
      id, label: `Q${l.q.q_no}${sub ? ` (${sub})` : ""}`, marks: l.marks, points: l.points || [],
      accepted: l.accepted_options, finals: (l.points || []).filter(p => p.final_value), option: l.correct_option ?? l.q.correct_option,
      status: check?.status ?? "ok", check, provenance: l.provenance,
      method: (check?.method || l.model_answer || "").slice(0, 220), answerType: l.answer_type || l.q.answer_type || "",
    };
  });
  return out.sort((a, b) => RANK[a.status] - RANK[b.status] || a.order - b.order).map(({ order: _o, ...l }) => l);
}

/** null when the marks are a valid split of `max`, else what to tell the teacher. */
export function splitError(marks: number[], max: number): string | null {
  if (marks.some(m => !Number.isFinite(m) || m < 0)) return "Every mark must be 0 or more.";
  const total = Math.round(marks.reduce((a, b) => a + b, 0) * 100) / 100;
  return Math.abs(total - max) > 0.01 ? `These add up to ${total}, but the question is out of ${max}.` : null;
}

/** Questions changed in the key after `from` up to `to` (mirrors key_confirm.changed_since). */
export function changedSince(versions: KeyVersion[], from: number, to: number): string[] {
  const out = new Set<string>();
  for (const v of versions) if (v.version > from && v.version <= to) for (const q of v.changed_questions || []) out.add(q);
  return [...out].sort((a, b) => (parseInt(a) || 1e6) - (parseInt(b) || 1e6) || a.localeCompare(b));
}

const isGraded = (s: CheckSheet) => (s.status === "checked" || s.status === "approved") && !!s.ai_result?.graded_questions?.length;

/** Copies graded with an older key whose questions changed since: sheet id → the changed questions. */
export function staleCopies(session: CheckSession | null, sheets: CheckSheet[], versions: KeyVersion[], stage: KeyStage):
  Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (stage === "off" || !session?.rubric) return out;
  const current = keyPin(session.rubric).version;
  for (const s of sheets) {
    if (!isGraded(s)) continue;
    const from = s.ai_result?.key?.version ?? 1;
    if (from >= current) continue;
    const changed = changedSince(versions, from, current);
    if (changed.length) out.set(s.id, changed);
  }
  return out;
}

/** The changed questions of a copy that carry a teacher's override (the teacher decides whether each stays). */
export const affectedOverrides = (sheet: CheckSheet, changed: string[]): GradedQuestion[] =>
  (sheet.ai_result?.graded_questions || []).filter(q => changed.includes(String(q.q_no)) && q.teacher_marks != null);

// ── the teacher's corrections on the review screen ──
/** Unsaved edits to one answer: final values by position, the option, each point's marks (as typed). */
export type KeyDraft = { accepted?: string[]; finals: Record<number, string>; option?: string; marks: Record<string, string> };

export const newDraft = (_leaf: ReviewLeaf): KeyDraft => ({ finals: {}, marks: {} });

const typed = (s: string) => (s.trim() === "" ? NaN : Number(s));
const shown = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** The teacher's changes to one answer, or null when nothing differs from the key. */
export function toEdit(leaf: ReviewLeaf, d: KeyDraft): KeyEdit | null {
  const out: KeyEdit = { id: leaf.id };
  const finals = Object.entries(d.finals).filter(([i, v]) => v.trim() && v.trim() !== leaf.finals[Number(i)]?.final_value);
  if (finals.length) { out.final_value = finals[0][1].trim(); out.final_index = Number(finals[0][0]); }
  if (d.option && d.option !== leaf.option) out.option = d.option;
  if (d.accepted?.length && d.accepted.join() !== (leaf.accepted || [leaf.option]).join()) out.accepted_options = d.accepted;
  const marks = leaf.points.map(p => typed(d.marks[p.id] ?? shown(p.marks)));
  if (leaf.points.some((p, i) => marks[i] !== p.marks)) out.points = leaf.points.map((p, i) => ({ id: p.id, marks: marks[i] }));
  return out.final_value || out.option || out.points || out.accepted_options ? out : null;
}

/** What is wrong with the teacher's change to one answer (null = fine). */
export function draftError(leaf: ReviewLeaf, d: KeyDraft): string | null {
  if (d.accepted?.length === 0) return "Select at least one accepted option.";
  for (const [i, v] of Object.entries(d.finals)) if (!v.trim() && leaf.finals[Number(i)]) return `${leaf.label}: write the final answer.`;
  const e = splitError(leaf.points.map(p => typed(d.marks[p.id] ?? shown(p.marks))), leaf.marks);
  return e ? `${leaf.label}: ${e}` : null;
}

/** A copy graded with an older answer key may go to a parent only after a re-check, or when the teacher chose to
 *  send it as it is (this dialog only, per copy). */
export function staleIssue(sheetId: string, stale: Map<string, string[]> | undefined, sendOld: Set<string>): string | null {
  const changed = stale?.get(sheetId);
  if (!changed?.length || sendOld.has(sheetId)) return null;
  return `The answer key changed after this copy was checked (Q${changed.join(", Q")}). Check it again first, or send it as it is.`;
}
