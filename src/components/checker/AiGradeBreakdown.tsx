import MathText from "../MathText";
/**
 * AiGradeBreakdown — question-wise AI marks with the marking points behind them.
 * Shared by the standalone Smart Assignment Checker and the teacher's Assignments tab (portal submissions).
 * Data shape = backend smart_assignment_service v2 (graded_questions[].points / subpart_grades[]).
 */

import React, { useState } from "react";
import { BookOpen, Check, ChevronDown, Lightbulb, Pencil, Sparkles, Users, X } from "lucide-react";
import { safeList } from "./reportLanguage";

export type Verdict = "full" | "mostly" | "partial" | "none";

export interface PointGrade {
  id: string;
  text: string;
  expected: string;
  max_marks: number;
  marks_awarded: number;
  verdict: Verdict;
  evidence: string;
  reason: string;
  borderline?: boolean;
  region?: { page_index: number; bbox: [number, number, number, number] };
  verified?: boolean;
  error_type?: string;
}

/** How far a mark can be trusted (backend reliability.py) — deterministic, never 100. */
export interface Reliability { score: number; level: "high" | "medium" | "low"; good: string[]; bad: string[] }
/** An independent second AI examiner's marks for the same answer (backend verify.py). Marks are never changed by it. */
export interface SecondCheck { marks: number; agree: boolean; points: { id: string; first: Verdict; second: Verdict; reason: string }[] }
export interface CopyReliability {
  score: number | null; level: Reliability["level"] | null;
  questions: Record<Reliability["level"], number>;
  second_check?: { checked: number; agreed: number; disagreed: number };
}

/** CBSE leniency rules (backend CHECKER_LENIENCY=cbse): the marks the rules changed, with the rule's number. For the
 *  teacher only — the parent's copy and the student's view never read it. */
export interface LeniencyAdjustment { point: string; from: number; to: number; rules: string[]; notes: string[] }
type LeniencyLevel = "strict" | "standard" | "lenient";
export interface LeniencyInfo {
  policy: "cbse"; version: number; level: LeniencyLevel; adjustments: LeniencyAdjustment[];
  /** what each setting gives for this same reading of the answer */
  by_level?: Record<LeniencyLevel, number>;
}

export const LENIENCY_RULE_NAME: Record<string, string> = {
  R1: "Method marks", R2: "Error carried forward", R3: "Slip counted once", R4: "Alternative method",
  R5: "Units", R6: "Formula miswritten, applied right", R7: "Benefit of the doubt", R8: "Never above the maximum",
  L1: "Partial credit at every step", L2: "Formula and working both count", L3: "Idea right, detail missing",
  L4: "The reading that helps the student", L5: "Rounded up to 0.5",
};

/** "Marking rules applied" — one line per changed marking point: rule, verdict marks → rule marks, and why. */
export function LeniencyRules({ info, plain }: { info?: LeniencyInfo; plain?: number }) {
  if (!info) return null;
  const adj = info.adjustments || [];
  const b = info.by_level;
  const levelsDiffer = !!b && !(b.strict === b.standard && b.standard === b.lenient);
  if (adj.length === 0 && !levelsDiffer) return null;
  return (
    <div className="mt-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
      <p className="font-semibold">
        Marking rules applied ({info.level}){plain != null && <span className="font-normal"> · {plain} from the answer alone</span>}
      </p>
      {b && levelsDiffer && (
        <p className="mt-0.5">Strict {b.strict} · Standard {b.standard} · Lenient {b.lenient}</p>
      )}
      <ul className="mt-0.5 space-y-0.5">
        {adj.map((a, i) => (
          <li key={i}>
            <span className="font-semibold">{a.rules.map(r => `${r} ${LENIENCY_RULE_NAME[r] || ""}`.trim()).join(" + ")}</span>
            {" "}· point {a.point}: {a.from} → {a.to}
            {a.notes && a.notes.length > 0 && <span className="text-sky-800/80 dark:text-sky-300/80"> — {a.notes.join("; ")}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface SubpartGrade {
  legibility_issue?: boolean;
  not_attempted?: boolean;
  sub_id: string;
  max_marks: number;
  marks_awarded: number;
  student_answer_summary: string;
  independent_reading?: string;
  alternatives?: string[];
  key_concepts_found: string[];
  key_concepts_missed: string[];
  feedback: string;
  points?: PointGrade[];
  review_required?: boolean;
  needs_review?: boolean;
  review_reasons?: string[];
  counted?: boolean;
  or_group?: string | null;
  deduction_reason?: string;
  deduction_reason_missing?: boolean;
  reliability?: Reliability;
  second_check?: SecondCheck;
  leniency?: LeniencyInfo;
  plain_marks?: number;
}

export interface GradedQuestion {
  /** Local export state from the sheet's approval. Never written to grading data. */
  review_released?: boolean;
  q_no: string;
  max_marks: number;
  marks_awarded: number;
  student_answer_summary: string;
  independent_reading?: string;
  alternatives?: string[];
  key_concepts_found: string[];
  key_concepts_missed: string[];
  feedback: string;
  confidence: "high" | "medium" | "low";
  legibility_issue: boolean;
  not_attempted: boolean;
  has_subparts: boolean;
  subpart_grades: SubpartGrade[];
  points?: PointGrade[];
  review_required?: boolean;
  needs_review?: boolean;
  review_reasons?: string[];
  counted?: boolean;
  or_group?: string | null;
  /** Why this answer lost marks, built by the server from its own marking points (never by the model
   *  alone), with deduction_reason_missing set when it could only count the points that were missed. */
  deduction_reason?: string;
  deduction_reason_missing?: boolean;
  scheme_source?: "key" | "estimated" | "adjusted";
  /** Set when the teacher changed this question's marks (marks_awarded stays the AI's). */
  teacher_marks?: number | null;
  teacher_note?: string | null;
  /** CHECKER_TEACHER_EDIT (the edit-marks route): the AI's mark as it was before the teacher's FIRST edit,
   *  and the teacher's own reason. The older per-question route writes teacher_note and no original_ai_marks,
   *  so both pairs can appear on one copy. */
  original_ai_marks?: number | null;
  teacher_edit_reason?: string | null;
  teacher_edited_at?: string | null;
  /** Red-pen overlay: which page image (0-based) and where on it (0=top, 1000=bottom). */
  page_index?: number | null;
  y_start?: number | null;
  reliability?: Reliability;
  second_check?: SecondCheck;
  leniency?: LeniencyInfo;
  plain_marks?: number;
}

// "Trust" labels, not reliability — a teacher reads them as "which of my own marks I should glance at
// again before I share this copy", not as a machine-origin confidence score.
export const RELIABILITY_STYLE: Record<Reliability["level"], { label: string; cls: string; dot: string }> = {
  high:   { label: "Clear",       dot: "bg-emerald-500", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" },
  medium: { label: "Worth a look", dot: "bg-amber-500",  cls: "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300" },
  low:    { label: "Check this",  dot: "bg-red-500",     cls: "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300" },
};

export function reliabilityTitle(r: Reliability): string {
  // safeList drops any backend-sourced phrase that still says "AI", "grace", etc. — see reportLanguage.ts.
  return [`Trust ${r.score}/100`, ...safeList(r.good).map(g => `✓ ${g}`), ...safeList(r.bad).map(b => `! ${b}`)].join("\n");
}

export function ReliabilityChip({ r }: { r?: Reliability }) {
  if (!r) return null;
  const s = RELIABILITY_STYLE[r.level];
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded shrink-0 tabular-nums ${s.cls}`}
      title={reliabilityTitle(r)} aria-label={`Trust ${r.score} out of 100, ${s.label}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} aria-hidden="true" />{r.score}
    </span>
  );
}

function ReliabilityDetail({ r, sc, maxMarks }: { r?: Reliability; sc?: SecondCheck; maxMarks: number }) {
  if (!r && !sc) return null;
  return (
    <div className="text-xs rounded-lg border border-gray-100 dark:border-gray-800 px-3 py-2 space-y-0.5">
      {r && (
        <p className="font-semibold text-gray-700 dark:text-gray-300">
          Trust {r.score}/100 · {RELIABILITY_STYLE[r.level].label}
        </p>
      )}
      {safeList(r?.good).map(g => <p key={g} className="text-emerald-700 dark:text-emerald-400">✓ {g}</p>)}
      {safeList(r?.bad).map(b => <p key={b} className="text-red-600 dark:text-red-400">! {b}</p>)}
      {sc && !sc.agree && (
        <div className="pt-1 text-orange-700 dark:text-orange-300">
          <p>Second examiner: {sc.marks}/{maxMarks}. Marks were not changed — your call.</p>
          {sc.points.map(p => (
            <p key={p.id} className="text-gray-600 dark:text-gray-400">
              {p.id}: first {VERDICT_STYLE[p.first]?.label ?? p.first}, second {VERDICT_STYLE[p.second]?.label ?? p.second}{p.reason && <> — <MathText text={p.reason} /></>}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Copy-level line: how many answers are clear, and what the second examiner found. */
export function CopyReliabilitySummary({ r }: { r?: CopyReliability | null }) {
  if (!r || r.score == null || !r.level) return null;
  const s = RELIABILITY_STYLE[r.level];
  const q = r.questions;
  const sc = r.second_check;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
      <span className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded ${s.cls}`}>
        <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} aria-hidden="true" />Marking trust {r.score}/100
      </span>
      <span>{q.high} clear · {q.medium} worth a look · {q.low} to check</span>
      {sc && <span>Second examiner re-marked {sc.checked}: agreed on {sc.agreed}{sc.disagreed ? `, differed on ${sc.disagreed} (in Review)` : ""}</span>}
    </div>
  );
}

export const VERDICT_STYLE: Record<Verdict, { label: string; cls: string }> = {
  full:    { label: "Full",    cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" },
  mostly:  { label: "Mostly",  cls: "bg-lime-100 text-lime-700 dark:bg-lime-900/40 dark:text-lime-300" },
  partial: { label: "Partial", cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300" },
  none:    { label: "None",    cls: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
};

export type AiResult = {
  assessment_version?: { scheme: string; version: number; rules: string; paper?: string | null };
  graded_questions: GradedQuestion[];
  total_marks_awarded: number; max_marks: number; percentage: number;
  overall_remarks: string; needs_review_count?: number;
  /** Sheet total after the teacher's per-question changes (absent = no changes). */
  teacher_total?: number; overridden_questions?: number;
  /** Upright, student-ordered page images the grader's page_index / y_start refer to (absent on older results:
   * then page_index refers to the uploaded photos). */
  norm_pages?: NormPage[];
  sheet_flags?: SheetFlag[];
  reliability?: CopyReliability;
  /** Teacher-facing review record. `blocking` holds the codes that held this copy back from a student or
   *  parent (migration 55) and is empty on a copy that went out normally; `integrity` is the counts those
   *  codes were decided from (answers attempted, blank pages, pages that reached the grader). */
  review?: {
    reasons?: string[]; by_question?: Record<string, string[]>;
    blocking?: string[]; integrity?: Record<string, number | null>;
  };
  /** CHECKER_MAPPING=v2, teacher-facing only (never on a report, marked copy or parent message): the name the
   *  grader read on the sheet, and how it compares with the student row the copy is filed under. */
  name_on_sheet?: string;
  name_check?: {
    status: "match" | "mismatch" | "no_name"; roster: string; version?: number;
    confirmed_at?: string; confirmed_by?: string; confirmed_roster?: string;
  };
  /** Which handwriting block answers which question (backend answer_checker/answer_mapping.py). */
  mapping?: {
    version: string; status: string;
    regions?: { id: string; page_index: number; y_start: number; y_end: number; label: string; gist: string }[];
    assignment?: Record<string, { primary: string; regions: string[]; continuations: string[]; via: string }>;
    orphans?: { regions: string[]; page_index: number; y_start: number; label: string; gist: string; best?: string[] }[];
    dropped?: { q_no: string; regions: string[]; to: string[] }[];
    repaired?: string[];
  };
  /** A "Check again" with the same pages, scheme, prompt and model: what moved compared with the previous check.
   *  reason "key_changed" (CHECKER_KEY_CONFIRM): a re-check because the answer key changed — only the affected
   *  questions could move, and kept / dropped overrides are listed. */
  recheck?: { same_inputs?: boolean; changed_questions: string[]; moved_questions?: string[];
              previous_total: number | null; total: number | null;
              reason?: "key_changed"; affected_questions?: string[]; kept_overrides?: string[];
              dropped_overrides?: string[]; from_version?: number; to_version?: number };
  /** The answer-key version this copy was graded with (CHECKER_KEY_CONFIRM). Missing = before it (version 1). */
  key?: { version: number; hash: string | null; status?: string };
};

export type NormPage = {
  index: number; source_index: number; student_page_no: string | null; rotation: number; blank: boolean;
  path: string; w: number; h: number;
};
export type SheetFlag = { code: string; message: string; page: number | null };

/** The marks that count for a question: the teacher's if changed, else the AI's. */
export const effectiveMarks = (q: GradedQuestion) => q.teacher_marks ?? q.marks_awarded;

/** Sheet total that counts: with the teacher's per-question changes, else the AI total. */
export const effectiveTotal = (r: AiResult) => r.teacher_total ?? r.total_marks_awarded;

export type OverrideFn = (qNo: string, marks: number, note: string) => Promise<void>;

/** Student-facing feedback from an AI result: overall remark + the questions that lost marks. */
export function feedbackFromAi(r: AiResult): string {
  const lines = [r.overall_remarks?.trim()].filter(Boolean) as string[];
  for (const q of r.graded_questions || []) {
    const got = effectiveMarks(q);
    if (q.counted === false || got >= q.max_marks) continue;
    const note = q.has_subparts
      ? (q.subpart_grades || []).filter(s => s.counted !== false && s.marks_awarded < s.max_marks).map(s => `${s.sub_id}: ${s.feedback}`).join("; ")
      : q.feedback;
    lines.push(`Q${q.q_no}: ${got}/${q.max_marks}${note ? ` — ${note}` : ""}`);
  }
  return lines.join("\n").slice(0, 1500);
}

/** onOverride: when given, each question gets a ✎ to change its marks (Check Copies only). */
export function AiQuestionList({ questions, onOverride, onGiveToClass, givenToClass, halfStep, showCheckedMarks }: {
  questions: GradedQuestion[]; onOverride?: OverrideFn;
  /** Only accept marks in steps of 0.5, the way the edit-marks endpoint does. Off by default so the older
   *  assignment flow (ReviewDrawer), whose endpoint has no such rule, keeps taking any number. */
  halfStep?: boolean;
  /** Show what the AI gave beside the teacher's box, so the teacher can see what they are changing. */
  showCheckedMarks?: boolean;
  /** Give this question to the whole class (migration 56). Teacher-only; absent when the flag is off. */
  onGiveToClass?: (qNo: string, given: boolean) => void;
  /** Questions already given to the class, so the row shows it and offers to take it back. */
  givenToClass?: Set<string>;
}) {
  return (
    <div className="divide-y divide-gray-100 dark:divide-gray-800">
      {questions.map((q, i) => (
        <QuestionRow key={i} q={q} onOverride={onOverride} onGiveToClass={onGiveToClass}
          given={!!givenToClass?.has(q.q_no)} halfStep={halfStep} showCheckedMarks={showCheckedMarks} />
      ))}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// QUESTION ROW
// ═══════════════════════════════════════════════════════════════════════

export function QuestionRow({ q, onOverride, onGiveToClass, given = false, halfStep, showCheckedMarks }: {
  q: GradedQuestion; onOverride?: OverrideFn;
  onGiveToClass?: (qNo: string, given: boolean) => void; given?: boolean;
  halfStep?: boolean; showCheckedMarks?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const got = effectiveMarks(q);
  const overridden = q.teacher_marks != null;
  const isFull = got >= q.max_marks;
  const isZero = got === 0;

  const startEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDraft(String(got));
    setNote(q.teacher_note || q.teacher_edit_reason || "");
    setEditError(null);
    setEditing(true);
  };

  const save = async () => {
    const m = parseFloat(draft);
    if (Number.isNaN(m) || m < 0 || m > q.max_marks) return setEditError(`Enter 0 to ${q.max_marks}.`);
    // Caught here so the teacher sees it next to the box instead of as a 400 from the server.
    if (halfStep && Math.abs(m * 2 - Math.round(m * 2)) > 1e-9)
      return setEditError("Use half marks only, like 1, 1.5 or 2.");
    setSaving(true);
    setEditError(null);
    try {
      await onOverride!(q.q_no, m, note);
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  };
  const isNotAttempted = q.not_attempted;
  const toggleExpanded = () => setExpanded(value => !value);
  const onSummaryKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleExpanded();
    }
  };

  const marksBg = isNotAttempted ? "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
    : isFull ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
    : isZero ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
    : "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300";

  const confDot = q.confidence === "high" ? "bg-emerald-400" : q.confidence === "medium" ? "bg-amber-400" : "bg-red-400";

  return (
    <div className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
      <div role="button" tabIndex={0} aria-expanded={expanded} onKeyDown={onSummaryKeyDown}
        className="px-3 py-3.5 sm:px-6 flex flex-wrap items-center gap-2.5 xl:flex-nowrap xl:gap-4 cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gray-700" onClick={toggleExpanded}>
        <span className="text-sm font-bold text-gray-900 dark:text-gray-200 w-10 shrink-0">Q{q.q_no}</span>
        <span className={`text-xs font-bold px-2.5 py-1 rounded-full shrink-0 ${marksBg}`}>
          {got}/{q.max_marks}
        </span>
        {overridden && (
          <span className="text-[10px] font-bold text-blue-700 bg-blue-50 dark:bg-blue-900/40 dark:text-blue-300 rounded px-1.5 py-0.5 shrink-0"
            title={q.teacher_note || q.teacher_edit_reason || "Changed by teacher"}>edited · was {q.original_ai_marks ?? q.marks_awarded}</span>
        )}
        {given && (
          // Teacher-side only. The student's report carries no trace that this question was given.
          <span title="Everyone who attempted this question has full marks"
            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
            class
          </span>
        )}
        {onGiveToClass && !editing && (
          <button onClick={e => { e.stopPropagation(); onGiveToClass(q.q_no, given); }}
            title={given ? `Take Q${q.q_no} back from the class` : `Give everyone full marks on Q${q.q_no}`}
            aria-label={given ? `Take question ${q.q_no} back from the class`
              : `Give everyone full marks on question ${q.q_no}`}
            className="ck-focus -my-1 h-9 w-9 shrink-0 rounded-full text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:hover:bg-gray-800 flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-gray-900">
            <Users size={14} />
          </button>
        )}
        {onOverride && !editing && (
          <button onClick={startEdit} title="Change marks" aria-label={`Change marks for Q${q.q_no}`}
            className="ck-focus -my-1 h-9 w-9 shrink-0 rounded-full text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:hover:bg-gray-800 flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-gray-900"><Pencil size={14} /></button>
        )}
        {!isNotAttempted && (q.reliability
          ? <ReliabilityChip r={q.reliability} />
          : <span className={`w-2 h-2 rounded-full shrink-0 ${confDot}`} title={q.confidence === "high" ? "Clear" : q.confidence === "medium" ? "Worth a look" : "Check this"} />)}
        <span className="order-last basis-full text-sm leading-5 text-gray-700 dark:text-gray-400 xl:order-none xl:basis-auto xl:truncate xl:flex-1"><MathText text={q.feedback} /></span>
        <div className="flex flex-wrap gap-1 shrink-0">
          {q.needs_review && q.counted !== false && <span className="text-xs bg-orange-100 dark:bg-orange-900/40 text-orange-700 px-2 py-0.5 rounded" title={(q.review_reasons || []).join(" · ")}>Review</span>}
          {q.counted === false && <span className="text-xs bg-gray-100 dark:bg-gray-800 text-gray-500 px-2 py-0.5 rounded">not counted (OR)</span>}
          {q.legibility_issue && <span className="text-xs bg-yellow-100 dark:bg-yellow-900/40 text-yellow-700 px-2 py-0.5 rounded">illegible</span>}
          {isNotAttempted && <span className="text-xs bg-gray-100 dark:bg-gray-800 text-gray-500 px-2 py-0.5 rounded">not attempted</span>}
          {q.has_subparts && <span className="text-xs bg-blue-100 dark:bg-blue-900/40 text-blue-600 px-2 py-0.5 rounded">{q.subpart_grades.length} parts</span>}
        </div>
        <span className={`ck-rotate text-gray-500 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}><ChevronDown size={16} /></span>
      </div>

      {editing && (
        <div className="px-3 pb-3 sm:px-6 flex flex-wrap items-center gap-2" onClick={e => e.stopPropagation()}>
          <input type="number" inputMode="decimal" step="0.25" min={0} max={q.max_marks} value={draft} autoFocus
            onChange={e => setDraft(e.target.value)} onKeyDown={e => e.key === "Enter" && save()}
            className="min-h-[40px] w-20 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1.5 text-base font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-gray-400 sm:text-sm" />
          <span className="text-xs text-gray-500">/ {q.max_marks}</span>
          {showCheckedMarks && (
            <span className="text-xs text-gray-500 tabular-nums" title="What the checking gave">was {q.original_ai_marks ?? q.marks_awarded}</span>
          )}
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={500} placeholder="Note (optional)"
            className="min-h-[40px] flex-1 min-w-[140px] rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2.5 py-1.5 text-base focus:outline-none focus:ring-2 focus:ring-gray-400 sm:text-xs" />
          <button onClick={save} disabled={saving} className="ck-btn ck-btn-primary min-h-[40px] px-3.5 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-bold disabled:opacity-50">
            {saving ? "Saving…" : "Save"}
          </button>
          <button onClick={() => setEditing(false)} disabled={saving} className="ck-btn ck-btn-secondary min-h-[40px] px-3.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-xs font-bold text-gray-700">Cancel</button>
          {editError && <p className="w-full text-xs text-red-600">{editError}</p>}
        </div>
      )}

      {expanded && (
        <div className="px-3 pb-4 space-y-3 sm:px-6">
          {overridden && (q.teacher_note || q.teacher_edit_reason) && (
            <p className="text-xs text-blue-700 dark:text-blue-300 sm:ml-10">Teacher's note: {q.teacher_note || q.teacher_edit_reason}</p>
          )}
          {q.needs_review && q.review_reasons && q.review_reasons.length > 0 && (
            <p className="text-xs text-orange-600 dark:text-orange-300 sm:ml-10">Review: <MathText text={q.review_reasons.join(" · ")} /></p>
          )}
          {!q.has_subparts && !isNotAttempted && (
            <div className="sm:ml-10"><ReliabilityDetail r={q.reliability} sc={q.second_check} maxMarks={q.max_marks} /></div>
          )}
          {!q.has_subparts && !isNotAttempted && (
            <div className="sm:ml-10"><LeniencyRules info={q.leniency} plain={q.plain_marks} /></div>
          )}
          {onOverride && (q.has_subparts ? q.subpart_grades : [q]).map((leaf, index) => (
            leaf.independent_reading || leaf.alternatives?.length ? (
              <div key={index} className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 sm:ml-10">
                <strong>Check the handwriting {("sub_id" in leaf && leaf.sub_id) || ""}</strong>
                <p>First reading · {leaf.student_answer_summary}</p>
                {leaf.alternatives?.length ? <p>Possible readings · {leaf.alternatives.join(" / ")}</p> : null}
                {leaf.independent_reading && <p>Second reading · {leaf.independent_reading}</p>}
              </div>
            ) : null
          ))}
          {/* Sub-parts */}
          {q.has_subparts && q.subpart_grades.length > 0 && (
            <div className="space-y-2 sm:ml-10">
              {q.subpart_grades.map((sp, i) => {
                const uncounted = sp.counted === false;
                const spFull = sp.marks_awarded >= sp.max_marks;
                const spZero = sp.marks_awarded === 0;
                const spBg = uncounted ? "bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500"
                  : spFull ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                  : spZero ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                  : "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300";

                return (
                  <div key={i} className={`rounded-lg px-4 py-3 ${uncounted ? "bg-gray-50/50 dark:bg-gray-800/30 opacity-50" : "bg-gray-50 dark:bg-gray-800"}`}>
                    <div className="flex items-center gap-3 mb-1">
                      <span className="text-xs font-bold text-gray-500 uppercase">{sp.sub_id}</span>
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${spBg}`}>
                        {sp.marks_awarded}/{sp.max_marks}
                      </span>
                      {uncounted && <span className="text-[10px] text-gray-400 dark:text-gray-500">not counted (OR)</span>}
                      {!uncounted && <ReliabilityChip r={sp.reliability} />}
                    </div>
                    <p className="text-xs text-gray-600 dark:text-gray-400"><MathText text={sp.feedback} /></p>
                    {!uncounted && sp.second_check && !sp.second_check.agree && (
                      <div className="mt-1"><ReliabilityDetail sc={sp.second_check} maxMarks={sp.max_marks} /></div>
                    )}
                    {!uncounted && <LeniencyRules info={sp.leniency} plain={sp.plain_marks} />}
                    {!uncounted && sp.points && sp.points.length > 0
                      ? <PointList points={sp.points} />
                      : !uncounted && sp.key_concepts_missed.length > 0 && (
                        <p className="text-xs text-red-500 mt-1">Missed: {sp.key_concepts_missed.join(", ")}</p>
                      )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Answer summary + concepts */}
          {!q.has_subparts && (
            <div className="space-y-2 text-sm sm:ml-10">
              {q.student_answer_summary && (
                <div>
                  <span className="text-gray-400 text-xs uppercase tracking-wide">Student wrote:</span>
                  <p className="text-gray-700 dark:text-gray-300 mt-0.5 bg-gray-50 dark:bg-gray-800 rounded px-3 py-2"><MathText text={q.student_answer_summary} /></p>
                </div>
              )}
              {q.points && q.points.length > 0 ? <PointList points={q.points} /> : (
                <>
                  {q.key_concepts_found.length > 0 && (
                    <p className="text-xs text-emerald-600 dark:text-emerald-400">
                      <Check size={12} className="inline -mt-0.5" /> Found: <MathText text={q.key_concepts_found.join(", ")} />
                    </p>
                  )}
                  {q.key_concepts_missed.length > 0 && (
                    <p className="text-xs text-red-500 dark:text-red-400">
                      <X size={12} className="inline -mt-0.5" /> Missed: <MathText text={q.key_concepts_missed.join(", ")} />
                    </p>
                  )}
                </>
              )}
              {q.scheme_source === "estimated" && (
                <p className="text-xs text-gray-400">Marks split auto-derived — the answer key had no per-point marks.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════
// MARKING POINTS — why each mark was (not) given
// ═══════════════════════════════════════════════════════════════════════

export function PointList({ points }: { points: PointGrade[] }) {
  return (
    <div className="mt-2 space-y-1.5">
      {points.map(p => {
        const v = VERDICT_STYLE[p.verdict] || VERDICT_STYLE.none;
        return (
          <div key={p.id} className="text-xs border border-gray-100 dark:border-gray-800 rounded-lg px-3 py-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-gray-700 dark:text-gray-300"><MathText text={p.text || p.id} /></span>
              <span className={`px-1.5 py-0.5 rounded font-bold ${v.cls}`}>{v.label} · {p.marks_awarded}/{p.max_marks}</span>
            </div>
            {p.expected && <p className="text-gray-400 mt-1">Key: <MathText text={p.expected} /></p>}
            {p.evidence
              ? <p className="text-gray-600 dark:text-gray-400 mt-0.5">Student: "<MathText text={p.evidence} />"</p>
              : <p className="text-gray-400 mt-0.5 italic">Student: nothing written for this point</p>}
            {p.reason && <p className="text-gray-500 mt-0.5"><MathText text={p.reason} /></p>}
          </div>
        );
      })}
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════
// ADVANCED: model answer + personal fixes (per question, from solutions + advice)
// ═══════════════════════════════════════════════════════════════════════

export interface SolutionLeaf { solution: string; marks: number }
export interface Solutions { by_leaf: Record<string, SolutionLeaf>; language?: string; missing?: string[] }

export type ErrorType = "conceptual" | "calculation" | "incomplete" | "keyword_missing" | "presentation"
  | "misread_question" | "not_attempted" | "none" | "other";
export type StepStatus = "correct" | "partial" | "missing" | "wrong";
export interface AdviceStep { step: string; status: StepStatus; note: string }
/** v2 fields (concept, error_type, steps) are absent on advice made before the intelligent-grader layer. */
export interface AdviceLeaf { fixes: string[]; encouragement: string; concept?: string; error_type?: ErrorType | ""; steps?: AdviceStep[] }
export interface ConceptMastery { concept: string; got: number; max: number; pct: number; level: "strong" | "developing" | "weak"; questions: string[] }
export interface Advice {
  by_leaf: Record<string, AdviceLeaf>; strengths: string[]; focus: string[];
  version?: number;
  study_plan?: { task: string; why: string }[];
  teacher_note?: string;
  /** computed by the backend from the saved marks (not the LLM) */
  error_profile?: Partial<Record<ErrorType, { count: number; marks_lost: number }>>;
  concept_mastery?: ConceptMastery[];
  marks_lost?: number;
  recoverable_marks?: number;
}

export const ERROR_LABEL: Record<ErrorType, string> = {
  conceptual: "Concept not clear", calculation: "Calculation slip", incomplete: "Incomplete answer",
  keyword_missing: "Key term missing", presentation: "Presentation / units", misread_question: "Misread question",
  not_attempted: "Not attempted", none: "Full marks", other: "Other",
};
export const STEP_LABEL: Record<StepStatus, string> = { correct: "Correct", partial: "Partly", missing: "Missing", wrong: "Wrong" };
const STEP_CLS: Record<StepStatus, string> = {
  correct: "text-emerald-600 dark:text-emerald-400", partial: "text-amber-600 dark:text-amber-400",
  missing: "text-gray-500 dark:text-gray-400", wrong: "text-red-600 dark:text-red-400",
};
const STEP_ICON: Record<StepStatus, string> = { correct: "✓", partial: "◐", missing: "○", wrong: "✗" };

export function QuestionAdvice({ qNo, subIds, solutions, advice }: {
  qNo: string; subIds?: string[];
  solutions: Solutions | null; advice: Advice | null;
}) {
  const leaves = subIds?.length ? subIds : [qNo];
  const hasSol = solutions && leaves.some(k => solutions.by_leaf[k]?.solution);
  const hasAdv = advice && leaves.some(k => (advice.by_leaf[k]?.fixes?.length || advice.by_leaf[k]?.encouragement));
  const analysed = advice ? leaves.filter(k => advice.by_leaf[k]?.steps?.length || (advice.by_leaf[k]?.error_type && advice.by_leaf[k]?.error_type !== "none")) : [];
  if (!hasSol && !hasAdv && !analysed.length) return null;

  return (
    <div className="mt-3 space-y-2 sm:ml-10">
      {analysed.map(k => {
        const a = advice!.by_leaf[k];
        const et = a.error_type && a.error_type !== "none" ? a.error_type : null;
        return (
          <div key={`an-${k}`} className="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Step-wise analysis{subIds?.length ? ` · ${k}` : ""}</span>
              {et && <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300">{ERROR_LABEL[et] || et}</span>}
              {a.concept && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300"><MathText text={a.concept} /></span>}
            </div>
            {!!a.steps?.length && (
              <ol className="mt-1.5 space-y-1">
                {a.steps.map((s, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs leading-5">
                    <span className={`w-3 shrink-0 text-center font-bold ${STEP_CLS[s.status]}`} aria-label={STEP_LABEL[s.status]}>{STEP_ICON[s.status]}</span>
                    <span className="min-w-0 text-gray-800 dark:text-gray-200">
                      <span className="font-medium"><MathText text={s.step} /></span>
                      {s.note && <span className="text-gray-500 dark:text-gray-400"> — <MathText text={s.note} /></span>}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        );
      })}
      {hasSol && leaves.map(k => {
        const sol = solutions!.by_leaf[k];
        if (!sol?.solution) return null;
        return (
          <div key={`sol-${k}`} className="rounded-lg border border-indigo-100 dark:border-indigo-900/40 bg-indigo-50/50 dark:bg-indigo-950/20 px-3.5 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
              <BookOpen size={11} className="shrink-0" aria-hidden="true" />
              Model answer{subIds?.length ? ` · ${k}` : ""}
            </p>
            <p className="mt-1 whitespace-pre-line text-xs leading-5 text-gray-700 dark:text-gray-300"><MathText text={sol.solution} /></p>
          </div>
        );
      })}
      {hasAdv && leaves.map(k => {
        const adv = advice!.by_leaf[k];
        if (!adv?.fixes?.length && !adv?.encouragement) return null;
        return (
          <div key={`adv-${k}`} className="rounded-lg border border-amber-100 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20 px-3.5 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
              <Lightbulb size={11} className="shrink-0" aria-hidden="true" />
              Personal fixes{subIds?.length ? ` · ${k}` : ""}
            </p>
            {adv.fixes?.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {adv.fixes.map((f, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-xs leading-5 text-gray-700 dark:text-gray-300">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
                    <MathText text={f} />
                  </li>
                ))}
              </ul>
            )}
            {adv.encouragement && (
              <p className="mt-1.5 text-xs italic leading-5 text-emerald-700 dark:text-emerald-400"><MathText text={adv.encouragement} /></p>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function AdviceSummary({ advice }: { advice: Advice }) {
  const profile = Object.entries(advice.error_profile || {}).filter(([, v]) => v && v.marks_lost > 0) as [ErrorType, { count: number; marks_lost: number }][];
  const mastery = advice.concept_mastery || [];
  const plan = advice.study_plan || [];
  if (!advice.strengths?.length && !advice.focus?.length && !profile.length && !mastery.length && !plan.length) return null;
  const LEVEL_CLS = { strong: "bg-emerald-500", developing: "bg-amber-500", weak: "bg-red-500" } as const;
  return (
    <div className="space-y-3">
      {(profile.length > 0 || (advice.recoverable_marks ?? 0) > 0) && (
        <div className="rounded-2xl border border-gray-200 dark:border-gray-800 px-4 py-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Where marks were lost</p>
          {(advice.recoverable_marks ?? 0) > 0 && (
            <p className="mt-1 text-[13px] text-gray-800 dark:text-gray-200">
              <span className="font-bold text-emerald-700 dark:text-emerald-400">{advice.recoverable_marks} marks</span> were lost to careless errors (slips, missing terms, incomplete steps) — the easiest to win back.
            </p>
          )}
          <ul className="mt-1.5 space-y-1">
            {profile.map(([k, v]) => (
              <li key={k} className="flex items-center justify-between gap-3 text-[13px] text-gray-800 dark:text-gray-200">
                <span>{ERROR_LABEL[k] || k} <span className="text-gray-500">· {v.count} {v.count === 1 ? "answer" : "answers"}</span></span>
                <span className="font-semibold text-red-600 dark:text-red-400">−{v.marks_lost}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {mastery.length > 0 && (
        <div className="rounded-2xl border border-gray-200 dark:border-gray-800 px-4 py-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Concept mastery</p>
          <ul className="mt-2 space-y-2">
            {mastery.map(m => (
              <li key={m.concept} className="text-[13px]">
                <div className="flex items-center justify-between gap-3 text-gray-800 dark:text-gray-200">
                  <span className="min-w-0 truncate">{m.concept} <span className="text-xs text-gray-500">({m.questions.map(q => `Q${q}`).join(", ")})</span></span>
                  <span className="shrink-0 font-semibold">{m.got}/{m.max}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800">
                  <div className={`h-1.5 rounded-full ${LEVEL_CLS[m.level]}`} style={{ width: `${Math.max(4, m.pct)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {advice.strengths.length > 0 && (
        <div className="rounded-2xl border border-emerald-100 dark:border-emerald-900/40 bg-emerald-50/50 dark:bg-emerald-950/20 px-4 py-3.5">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            <Sparkles size={12} className="shrink-0" aria-hidden="true" /> Strengths
          </p>
          <ul className="mt-1.5 space-y-1">
            {advice.strengths.map((s, i) => (
              <li key={i} className="flex items-start gap-2 text-[13px] leading-5 text-gray-800 dark:text-gray-200">
                <Check size={13} className="mt-0.5 shrink-0 text-emerald-500" aria-hidden="true" /> {s}
              </li>
            ))}
          </ul>
        </div>
      )}
      {advice.focus.length > 0 && (
        <div className="rounded-2xl border border-amber-100 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20 px-4 py-3.5">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
            <Lightbulb size={12} className="shrink-0" aria-hidden="true" /> Focus areas
          </p>
          <ul className="mt-1.5 space-y-1">
            {advice.focus.map((f, i) => (
              <li key={i} className="flex items-start gap-2 text-[13px] leading-5 text-gray-800 dark:text-gray-200">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" /> {f}
              </li>
            ))}
          </ul>
        </div>
      )}
      {plan.length > 0 && (
        <div className="rounded-2xl border border-indigo-100 dark:border-indigo-900/40 bg-indigo-50/50 dark:bg-indigo-950/20 px-4 py-3.5">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-400">
            <BookOpen size={12} className="shrink-0" aria-hidden="true" /> Study plan for next week
          </p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5">
            {plan.map((p, i) => (
              <li key={i} className="text-[13px] leading-5 text-gray-800 dark:text-gray-200">
                {p.task}{p.why && <span className="text-gray-500 dark:text-gray-400"> — {p.why}</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {advice.teacher_note && (
        <p className="px-1 text-xs italic leading-5 text-gray-500 dark:text-gray-400">Teacher's view: {advice.teacher_note}</p>
      )}
    </div>
  );
}
