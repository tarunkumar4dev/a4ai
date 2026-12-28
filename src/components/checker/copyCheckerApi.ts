// src/components/checker/copyCheckerApi.ts
// Data + calls for "Check Copies". Rows: check_sessions / check_sheets (owner-only RLS, migration 12).
// Files: private bucket "answer-sheets" under <teacher uid>/<session>/… . AI work: the server queue
// (check_jobs, migration 46) builds the marking scheme and checks copies, even with this page closed.

import { isMarkedCopy, markedCopyRefusal } from "./markedCopyGuard";
import { supabase } from "@/lib/supabaseClient";
import { compressImage, MAX_SIDE, QUALITY } from "@/lib/imageCompress";
import { compressPhoto } from "@/lib/uploadLink/compressWorker";
import { UPLOAD_LIMIT_BYTES, mb, shrinkPdf } from "@/lib/pdfCompress";
import {
  UPLOAD_PARALLEL, createGate, isDuplicateUploadError, mapPool, retryTransient, type RetryOptions,
} from "@/lib/uploadPool";
import type { AiResult } from "./AiGradeBreakdown";
import { backendUrl } from "@/lib/apiBase";
import { checkerFetch, humanError } from "./checkerFetch";

export type Strictness = "easy" | "medium" | "hard" | "extreme";
export type ReportLevel = "simple" | "advanced";
export type SheetStatus = "pending" | "uploaded" | "checking" | "checked" | "failed" | "approved";
export type SolutionsStatus = "none" | "building" | "ready" | "failed";
/** "stale" (migration 57): advice that was built for marks the copy no longer has — after a re-check, a
 *  teacher's change, or a question given to the class. It is kept on the row but never drawn on a report. */
export type AdviceStatus = "none" | "building" | "ready" | "failed" | "stale";

export interface RubricPoint {
  id: string; text: string; expected: string; marks: number;
  /** the point that gives marks for a numerical's final answer */
  final_value?: string;
}

/** Phase 3 (CHECKER_KEY_CONFIRM): how far a generated answer can be trusted. Teacher-facing only. */
export type KeyProvenance = "teacher_key" | "generated_agreed" | "generated_tiebreak" | "generated_disputed"
  | "teacher_edited" | "generated_unverified";
export interface KeyCheck {
  status: "ok" | "check" | "teacher_check";
  reasons?: string[];
  /** the competing values: draft (the scheme's first version), a / b (two independent workings), c (tie-break) */
  values?: Record<string, string | null>;
  chosen?: string | null;
  method?: string;
  coverage?: number;
  changed?: { from: string | null; to: string };
  edited?: { from: string | null; to: string };
}
interface KeyLeafFields {
  accepted_options?: string[]; ambiguity?: string;
  answer_type?: string; correct_option?: string; model_answer?: string;
  provenance?: KeyProvenance; key_check?: KeyCheck;
  split_basis?: "teacher_key" | "cbse_convention" | "estimate";
}
export interface RubricSubpart extends KeyLeafFields { sub_id: string; text: string; marks: number; points: RubricPoint[] }
export interface RubricQuestion extends KeyLeafFields {
  q_no: string; question_text: string; marks: number; answer_type?: string;
  scheme_source?: "key" | "estimated" | "adjusted"; or_group?: string | null;
  /** mcq: the key's option letter ("b") */
  correct_option?: string;
  points: RubricPoint[];
  subparts: RubricSubpart[];
}
/** The key the class is graded against: version, and the teacher's decision on it. */
export interface KeyPin {
  version: number; hash: string | null;
  status: "teacher_key" | "generated" | "confirmed" | "skipped" | "edited" | "legacy";
  source?: string | null; confirmed_at?: string | null;
}
export interface Rubric {
  questions: RubricQuestion[];
  total_marks: number;
  total_questions: number;
  marks_mismatch?: string;
  stated_max_marks?: number;
  document_type?: "test" | "assignment" | string;
  /** the paper's total as the teacher typed it; the scheme is built to add up to it */
  teacher_total?: number;
  /** CHECKER_VERIFY: the scheme's marks did not add up after re-reads, so the build was blocked. Holds the
   *  per-question mismatch details for the "check anyway" prompt. Absent once accepted. */
  verify_blocked?: { problems: { kind: "total" | "question"; q_no?: string; printed: number; counted: number }[];
                     message: string };
  /** CHECKER_VERIFY: the teacher accepted the mismatch and chose to check against the scheme as read.
   *  marks_mismatch stays; copies are held for review until the teacher approves each. */
  verify_accepted?: boolean;
  key_pin?: KeyPin;
  answers_from?: "saved_test";
}

/** Saves the paper's real total on the scheme; a rebuild (requestRubric force) then makes the marks add up to it. */
export async function setPaperTotal(sessionId: string, rubric: Rubric, total: number): Promise<void> {
  const { error } = await supabase.from("check_sessions").update({ rubric: { ...rubric, teacher_total: total } }).eq("id", sessionId);
  if (error) throw new Error(humanError(error));
}

/** Q16 (i)/(ii)/(iii)/(iv) wrongly stored as "OR" choices by older schemes (mirrors backend repair_roman_subparts):
 *  all parts count. Returns the question's marks with that undone. */
function questionMarks(q: RubricQuestion): number {
  const subs = (q.subparts || []) as (RubricQuestion["subparts"][number] & { or_group?: string | null })[];
  const roman = (g: string) => /^[ivx]+$/i.test(g.replace(q.q_no, "").replace(/^\d+/, "").replace(/[\s().[\]-]/g, ""));
  if (!subs.some(s => s.or_group && roman(String(s.or_group)))) return q.marks;
  const groups = new Map<string, number>();
  let t = 0;
  for (const s of subs) {
    if (s.or_group && !roman(String(s.or_group))) groups.set(s.or_group, Math.max(groups.get(s.or_group) ?? 0, s.marks));
    else t += s.marks;
  }
  for (const v of groups.values()) t += v;
  return t;
}

/** Detect OR alternatives the AI didn't tag and assign or_group (mirrors backend _auto_or_groups). */
function autoOrGroups(questions: RubricQuestion[]): void {
  const byQno = new Map<string, RubricQuestion[]>();
  for (const q of questions) byQno.set(q.q_no, [...(byQno.get(q.q_no) ?? []), q]);

  const orSuffix = /^(.+?)[-\s]*OR$/i;
  for (const q of questions) {
    if (q.or_group) continue;
    const m = q.q_no.match(orSuffix);
    if (!m) continue;
    const base = m[1].trim();
    for (const p of byQno.get(base) ?? []) {
      if (p !== q && !p.or_group) { p.or_group = base; q.or_group = base; }
    }
  }
  for (const [qno, members] of byQno) {
    const ungrouped = members.filter(m => !m.or_group);
    if (ungrouped.length >= 2 && new Set(ungrouped.map(m => m.marks)).size === 1) {
      for (const m of ungrouped) m.or_group = qno;
    }
  }
}

/** Paper total respecting OR groups (each group counted once).
 *  Falls back to stated_max_marks when OR detection can't fully resolve the inflation. */
export function countedTotal(rubric: Rubric): number {
  autoOrGroups(rubric.questions);
  let total = 0;
  const groups = new Map<string, number>();
  for (const q of rubric.questions) {
    const m = questionMarks(q);
    if (q.or_group) {
      groups.set(q.or_group, Math.max(groups.get(q.or_group) ?? 0, m));
    } else {
      total += m;
    }
  }
  for (const v of groups.values()) total += v;
  if (rubric.stated_max_marks && total > rubric.stated_max_marks) return rubric.stated_max_marks;
  return total || rubric.total_marks;
}

export interface CheckSession {
  id: string; title: string; source: "test" | "upload"; test_id: string | null; batch_id: string | null;
  assignment_id?: string | null;
  subject: string | null; class_grade: string | null; strictness: Strictness;
  report_level: ReportLevel;
  qp_paths: string[]; key_paths: string[];
  rubric: Rubric | null; rubric_status: "pending" | "building" | "ready" | "failed"; rubric_error: string | null;
  solutions: Record<string, unknown> | null; solutions_status: SolutionsStatus;
  total_marks: number | null; created_at: string;
}

export interface CheckSheet {
  id: string; session_id: string; student_id: string | null; student_name: string; roll_no: string | null;
  submission_id?: string | null; checked_at?: string | null;
  pages: string[]; status: SheetStatus; ai_result: AiResult | null; ai_marks: number | null; max_marks: number | null;
  final_marks: number | null; feedback: string | null; error: string | null; created_at: string; updated_at: string;
  /** teacher's grace marks on top of the AI's (migration 47; missing before it) */
  grace_marks?: number | null;
  /** Migration 55: the check found something that may make this copy ungradeable (no answer found
   *  anywhere, pages that carry writing but no answers, pages that never reached the grader, a backup
   *  model, a bad scan). The copy stays at "checked" and nothing is shown to a student or parent until
   *  a teacher approves it. Missing on rows written before 55. */
  review_blocked?: boolean | null;
  /** Migration 56: the questions this copy had given to the whole class, with the marks the checking
   *  originally gave so they can be restored exactly. Teacher-side only — the student's report shows no
   *  trace. Missing on rows written before 56. */
  leniency_audit?: { sub_id: string; original_marks: number; adjusted_marks: number; undone_at?: string }[] | null;
  /** Migration 70: a parent link that still worked was taken back because the copy changed after it was shared
   *  (marks, grace, name, roll no, a re-check). Cleared by the server when a new link is made. Missing before 70. */
  parent_link_revoked_at?: string | null;
  parent_link_revoked_reason?: "marks" | "student" | null;
  /** CHECKER_TEACHER_EDIT: a teacher has set at least one question's marks by hand. Missing until that
   *  column's migration is run - the edit itself still lands, so never rely on it being there. */
  teacher_edited?: boolean | null;
  advice: Record<string, unknown> | null; advice_status: AdviceStatus;
}

export const STRICTNESS_LABEL: Record<Strictness, string> = {
  easy: "Lenient", medium: "Standard", hard: "Strict", extreme: "Very strict",
};
export const REPORT_LEVEL_LABEL: Record<ReportLevel, string> = {
  advanced: "Advanced", simple: "Simple",       // Advanced first: it is the default for a new check
};
/** Level a new check starts at. Advanced = same marks + model answers + per-student fixes. */
export const DEFAULT_REPORT_LEVEL: ReportLevel = "advanced";

export const MAX_PAGES = 30;   // backend hard cap; very large photos may still be refused by size (it says how many fit)
export const BUCKET = "answer-sheets";
const API = backendUrl("/v1/copy-checker");

/** Page full answer data in a stable order. One unbounded select silently drops
 * everything past the PostgREST limit, including students in the parent list. */
export async function sessionSheets(sessionId: string): Promise<CheckSheet[]> {
  const rows: CheckSheet[] = [];
  const size = 200;
  for (let start = 0; ; start += size) {
    const { data, error } = await supabase.from("check_sheets").select("*").eq("session_id", sessionId)
      .order("roll_no", { nullsFirst: false }).order("created_at").order("id").range(start, start + size - 1);
    if (error) throw new Error(humanError(error));
    rows.push(...data as CheckSheet[]);
    if (data.length < size) return rows;
  }
}

/** Bound the length of the GET URL even when a whole class finishes together.
 * A failed chunk stays pending for the next poll. */
type AdviceRow = Pick<CheckSheet, "id" | "advice" | "advice_status">;
export function pollSheets(ids: string[], columns: "*"): Promise<CheckSheet[]>;
export function pollSheets(ids: string[], columns: "id,advice,advice_status"): Promise<AdviceRow[]>;
export async function pollSheets(ids: string[], columns: string) {
  const rows: AdviceRow[] = [];
  for (let start = 0; start < ids.length; start += 100) {
    const table = supabase.from("check_sheets");
    const query = columns === "*" ? table.select("*") : table.select("id,advice,advice_status");
    const { data } = await query.in("id", ids.slice(start, start + 100));
    if (data) rows.push(...data as AdviceRow[]);
  }
  return rows;
}

const post = (path: string, body?: unknown) => checkerFetch(`${API}${path}`, "POST", body);
const get = (path: string) => checkerFetch(`${API}${path}`, "GET");

/** What giving one question to the whole class would change, before anything is changed (migration 56).
 *  Counts every copy of this teacher's graded against the same paper and the same marking points —
 *  other batches included, other teachers never. */
/** Mirrors AMBIGUITY_LENIENCY_ENABLED on the server. Both must be on: the server 404s the endpoints when
 *  its own flag is off, and this one keeps the button from appearing at all meanwhile. Off also means the
 *  frontend reads nothing from migration 56, so this code is safe to ship before the migration is applied.
 *  Set VITE_AMBIGUITY_LENIENCY=true (Vercel env, then redeploy) once the migration is in. */
export const LENIENCY_ENABLED =
  String(import.meta.env.VITE_AMBIGUITY_LENIENCY ?? "false").toLowerCase() === "true";

/** Mirrors CHECKER_TEACHER_EDIT on the server, which 404s PATCH /sheets/{id}/edit-marks when its own flag is
 *  off; this one keeps the pencil from appearing meanwhile. Set VITE_TEACHER_EDIT=true (Vercel env, then
 *  redeploy) once the server flag is on. Editing marks does NOT clear review_blocked: the teacher still has to
 *  press Approve afterwards (only approve_checked_copy may clear it). */
export const TEACHER_EDIT_ENABLED =
  String(import.meta.env.VITE_TEACHER_EDIT ?? "false").toLowerCase() === "true";

/** What the server sends back for one edited question (teacher_edit.apply_edit + _edit_marks). */
export type MarkEdit = {
  question_label: string; original_ai_marks: number; teacher_marks: number;
  max_marks: number; new_total: number; teacher_edited: boolean;
};

/** One question's marks, set by the teacher. `reason` is optional and kept with the question.
 *  The server validates: the question must exist (404), marks >= 0, <= that question's max, and in steps
 *  of 0.5 (400 with a sentence to show). */
export const editQuestionMarks = (sheetId: string, questionLabel: string, teacherMarks: number, reason?: string) =>
  checkerFetch(`${API}/sheets/${sheetId}/edit-marks`, "PATCH",
    { question_label: questionLabel, teacher_marks: teacherMarks, reason: reason?.trim() || null }) as Promise<MarkEdit>;

export type LeniencyPlan = {
  sub_id: string; copies: number; approved: number; links_dropped: number;
  parents_to_resend: number; skipped_other_hash: number;
  sessions: { session_id: string; title: string | null; copies: number; approved: number; links_dropped: number }[];
};
export const leniencyPlan = (sessionId: string, subId: string) =>
  get(`/sessions/${sessionId}/leniency/${encodeURIComponent(subId)}/plan`) as Promise<{ plan: LeniencyPlan }>;

/** Give the question to the class, or (undo: true) take it back. The marks the marking gave are kept in
 *  check_sheets.leniency_audit, so undo restores them exactly. Applying twice changes nothing. */
/** "This is the right student's copy" when the name written on the sheet differs from the student row
 *  (CHECKER_MAPPING=v2). Until then the copy is not shared with a parent. */
export const confirmSheetName = (sheetId: string) =>
  post(`/sheets/${sheetId}/name-check/confirm`) as Promise<{ ok: boolean; sheet: CheckSheet }>;

/** "Check anyway" (CHECKER_VERIFY): accept a scheme whose marks do not add up and check against it as read.
 *  The marks are not padded; copies stay held for review until the teacher approves each. */
export const acceptScheme = (sessionId: string) =>
  post(`/sessions/${sessionId}/accept-scheme`) as Promise<{ ok: boolean; full_rubric: Rubric }>;

export const applyLeniency = (sessionId: string, subId: string, undo = false) =>
  post(`/sessions/${sessionId}/leniency`, { sub_id: subId, undo }) as
    Promise<{ copies_changed: number; were_approved: number; undone: boolean }>;

// ── The answer key (Phase 3, CHECKER_KEY_CONFIRM; migration 67) ──
/** off: nothing new. generator: keys are checked and versioned, no new screen. button: "Review answer key" in the
 *  check. gate: also asked once before 2+ copies are checked with a generated key. Read from the server (one row,
 *  changed without a deploy); any error, or migration 67 not applied, is "off". */
export type KeyStage = "off" | "generator" | "button" | "gate";
export async function keyConfirmStage(): Promise<KeyStage> {
  const { data, error } = await supabase.rpc("checker_key_confirm_stage");
  if (error) return "off";
  return (["off", "generator", "button", "gate"] as const).includes(data as KeyStage) ? data as KeyStage : "off";
}

export interface KeyVersion {
  version: number; status: KeyPin["status"]; source: string; changed_questions: string[];
  created_at: string; confirmed_at: string | null;
}
/** Every answer-key version of this check (owner-only). [] when it cannot be read. */
export async function keyVersions(sessionId: string): Promise<KeyVersion[]> {
  const { data, error } = await supabase.from("check_key_versions")
    .select("version,status,source,changed_questions,created_at,confirmed_at")
    .eq("session_id", sessionId).order("version");
  return error ? [] : (data as KeyVersion[]);
}

export interface KeyEdit { accepted_options?: string[]; id: string; final_value?: string; final_index?: number; option?: string; points?: { id: string; marks: number }[] }
/** Confirm the generated key, start with it as it is (still pinned for the whole class), or correct it. */
export const saveAnswerKey = (sessionId: string, action: "confirm" | "skip" | "edit" | "restore", baseVersion: number, edits: KeyEdit[] = [], restoreVersion?: number) =>
  post(`/sessions/${sessionId}/key`, { action, base_version: baseVersion, edits, restore_version: restoreVersion }) as
    Promise<{ full_rubric: Rubric; key_pin: KeyPin; changed_questions: string[] }>;

/** "Upload answer key photo instead": the teacher's key goes in the check's folder and the scheme is built again
 *  from it by the usual key path (a new key version, provenance teacher_key). Copies sent meanwhile wait for it. */
export async function uploadAnswerKey(userId: string, sessionId: string, files: File[]): Promise<void> {
  const results = await uploadPages(userId, sessionId, files.map(file => ({ file, folder: "key" })));
  const failed = results.find(r => !r.ok);
  if (failed && !failed.ok) throw failed.error;
  const paths = results.map(r => (r.ok ? r.path : "")).filter(Boolean);
  const { error } = await supabase.from("check_sessions").update({ key_paths: paths }).eq("id", sessionId);
  if (error) throw new Error(humanError(error));
  await requestRubric(sessionId, true);
}

/** Check again the copies graded with an older key. keep: per copy, the changed questions whose override stays. */
export const recheckForKey = (sessionId: string, sheetIds: string[], keep: Record<string, string[]>) =>
  post(`/sessions/${sessionId}/key/recheck`, { sheet_ids: sheetIds, keep }) as Promise<{ queued: number }>;

/** Old direct calls: the browser waits for the result. Used only while the server has no migration 46. */
const buildRubric = (sessionId: string, force = false) =>
  post(`/sessions/${sessionId}/rubric`, { force }) as Promise<{ rubric: { status: string; total_marks: number }; full_rubric: Rubric }>;
// force=true: every check from this page is the teacher's own action ("Check" / "Check again"), which grades fresh;
// the server reuses a stored result (CHECKER_MAPPING=v2) only for calls without it.
const checkSheet = (sheetId: string) =>
  post(`/sheets/${sheetId}/check?force=true`) as Promise<{ sheet: CheckSheet }>;

/** PostgREST: the function is not in the schema cache (migration 46 not run yet). */
const missingRpc = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "PGRST202" || /could not find the function/i.test(e.message || ""));

/** Queues the marking scheme of a check on the server (migration 46) and returns at once: the worker builds
 *  it even if this page is closed. "ready" = it already was. Without 46: the old call, which waits. */
export async function requestRubric(sessionId: string, force = false): Promise<{ status: "ready" | "building" }> {
  const { data, error } = await supabase.rpc("request_check_rubric", { p_session_id: sessionId, p_force: force });
  if (missingRpc(error)) {
    await buildRubric(sessionId, force);
    return { status: "ready" };
  }
  if (error) throw new Error(humanError(error));
  return data as { status: "ready" | "building" };
}

/** Queues copies for checking on the server (one job each, max 200 a call). A copy whose marking scheme is
 *  not ready waits for it there. Without migration 46: this tab checks them the old way, 3 at a time. */
export async function enqueueChecks(sheetIds: string[]): Promise<{ queued: number }> {
  if (!sheetIds.length) return { queued: 0 };
  const { data, error } = await supabase.rpc("enqueue_check_sheets", { p_sheet_ids: sheetIds });
  if (missingRpc(error)) {
    legacyCheck(sheetIds);
    return { queued: sheetIds.length };
  }
  if (error) throw new Error(humanError(error));
  return data as { queued: number };
}

/** The backend writes the result (or the error) on the copy row; the page reads it from there. */
function legacyCheck(ids: string[]) {
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      await checkSheet(id).catch(e => console.warn("[checker] copy check failed", id, humanError(e)));
    }
  };
  for (let i = 0; i < Math.min(3, queue.length); i++) void worker();
}

/** Server queue rows of one check (teachers may read their own jobs, migration 18). */
export interface CheckJob {
  sheet_id: string | null;
  state: "queued" | "running" | "done" | "failed" | "blocked_quota" | "cancelled" | "paused" | "failed_retryable";
  error: string | null;
  idempotency_key: string;
}
/** The copy jobs (copy:<sheet>) and the marking-scheme job (srubric:<session>) of a check. null = could not read. */
export async function sessionJobs(sessionId: string): Promise<CheckJob[] | null> {
  const rows: CheckJob[] = [];
  // Advice jobs have the same sheet_id. They mustn't overwrite an active copy
  // job in the map or crowd it out of the first page for a large class.
  for (let start = 0; ; start += 1000) {
    const { data, error } = await supabase.from("check_jobs")
      .select("sheet_id,state,error,idempotency_key").eq("session_id", sessionId)
      .or("idempotency_key.like.copy:*,idempotency_key.like.srubric:*")
      .order("idempotency_key").range(start, start + 999);
    if (error) return null;
    rows.push(...data as CheckJob[]);
    if (data.length < 1000) return rows;
  }
}

/** Grace marks on top of the AI's (the AI's own marks are not edited). The server (migration 47) keeps
 *  final_marks = AI marks + grace and refuses a total above the maximum. */
type GraceSaved = Pick<CheckSheet, "status" | "final_marks" | "grace_marks" | "parent_link_revoked_at" | "parent_link_revoked_reason">;
export async function setGraceMarks(sheetId: string, grace: number): Promise<GraceSaved> {
  // "*", not a column list: the parent-link columns (migration 70) are read when they exist, and naming them
  // before 70 is applied would fail the save
  const { data, error } = await supabase.from("check_sheets")
    .update({ grace_marks: grace, updated_at: new Date().toISOString() }).eq("id", sheetId)
    .select("*").single();
  if (error) {
    if (/grace_marks/.test(error.message || "") && /column|schema cache/i.test(error.message || "")) {
      throw new Error("Grace marks can't be saved yet — the server update for them is not live. Try again later.");
    }
    throw new Error(humanError(error));
  }
  const row = data as CheckSheet;
  return { status: row.status, final_marks: row.final_marks, grace_marks: row.grace_marks,
    parent_link_revoked_at: row.parent_link_revoked_at, parent_link_revoked_reason: row.parent_link_revoked_reason };
}

/** Approve a copy the check held back (migration 55). The marks are not changed — the teacher is saying
 *  they have looked at it and it may be shown to the student and parent. It is the only way to clear
 *  review_blocked: the column is not writable from here, and the server checks that this teacher owns
 *  both the copy and its session. Approving twice is harmless (`changed: false` the second time). */
export async function approveCheckedCopy(sheetId: string): Promise<{ status: SheetStatus; changed: boolean }> {
  const { data, error } = await supabase.rpc("approve_checked_copy", { p_sheet_id: sheetId });
  if (error) throw new Error(humanError(error));
  const row = data as { status?: string; changed?: boolean } | null;
  return { status: (row?.status as SheetStatus) ?? "approved", changed: !!row?.changed };
}

export interface PreparedUpload { blob: Blob; ext: string; type: string; name: string }
export type PdfShrinkEvent =
  | { kind: "progress"; name: string; page: number; pages: number }
  | { kind: "done"; name: string; fromBytes: number; toBytes: number };
export interface PrepareOptions {
  /** most pages a big PDF may have to be made smaller (default MAX_SHRINK_PAGES) */
  maxPdfPages?: number;
  onPdf?: (e: PdfShrinkEvent) => void;
}

/** Toast after a big PDF was compressed, e.g. "Copy.pdf compressed: 38.2 MB → 9.6 MB". */
export const compressedText = (e: { name: string; fromBytes: number; toBytes: number }) =>
  `${e.name} compressed: ${mb(e.fromBytes)} MB → ${mb(e.toBytes)} MB`;

const IMAGE_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const nameExt = (name: string) => (name.split(".").pop() || "").toLowerCase();

/** Photos are re-encoded to ~1600 px JPEG in a Web Worker when the browser has one (the page stays responsive and
 *  several photos prepare while others upload); otherwise on the main thread. Other files pass through unchanged. */
async function compressForUpload(file: File): Promise<{ blob: Blob; ext: string; type: string }> {
  if (!file.type.startsWith("image/")) return compressImage(file);
  const { blob, type } = await compressPhoto(file, MAX_SIDE, QUALITY);
  return { blob, type, ext: IMAGE_EXT[type] ?? (nameExt(file.name) || "jpg") };
}

/** Only one big PDF is rebuilt at a time: it is the one step that is heavy on memory (pdf.js + canvas). */
const pdfShrinkGate = createGate(1);

/** A file ready for the bucket (15 MB limit): photos compressed, a PDF over 15 MB made smaller in the browser
 *  (src/lib/pdfCompress.ts). Throws with a message for the teacher when it can't fit. */
export async function prepareUpload(file: File, opts: PrepareOptions = {}): Promise<PreparedUpload> {
  if (await isMarkedCopy(file)) throw new Error(markedCopyRefusal(file.name));
  let { blob, ext, type } = await compressForUpload(file);
  const pdf = type === "application/pdf" || ext === "pdf";
  if (pdf && blob.size > UPLOAD_LIMIT_BYTES) {
    const fromBytes = blob.size;
    const source = blob;
    blob = await pdfShrinkGate.run(() => shrinkPdf(source, {
      name: file.name, maxPages: opts.maxPdfPages,
      onProgress: (page, pages) => opts.onPdf?.({ kind: "progress", name: file.name, page, pages }),
    }));
    ext = "pdf"; type = "application/pdf";
    opts.onPdf?.({ kind: "done", name: file.name, fromBytes, toBytes: blob.size });
  }
  if (blob.size > UPLOAD_LIMIT_BYTES) throw new Error(`${file.name} is too large (max 15 MB).`);
  return { blob, ext, type, name: file.name };
}

/** Prepares several files at once (order kept). Throws the error of the FIRST file, in file order, that can't be
 *  uploaded — before anything is created, so no half-made check is left behind. */
export async function prepareUploads(files: readonly File[], opts: PrepareOptions = {}): Promise<PreparedUpload[]> {
  const results = await mapPool(files, UPLOAD_PARALLEL, f => prepareUpload(f, opts));
  const bad = results.find(r => !r.ok);
  if (bad) throw bad.error;
  return results.map(r => r.value as PreparedUpload);
}

/** Upload one file into the teacher's private folder (a File is prepared first). Returns the storage path.
 *  A dropped connection or a busy server is retried (2×, growing wait): the path is made once, so a try whose answer
 *  was lost and is repeated finds its own file already there, which counts as done. */
export async function uploadPage(userId: string, sessionId: string, folder: string, file: File | PreparedUpload,
                                 opts: PrepareOptions & { retry?: RetryOptions } = {}): Promise<string> {
  const { blob, ext, type } = file instanceof File ? await prepareUpload(file, opts) : file;
  const path = `${userId}/${sessionId}/${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  try {
    await retryTransient(async attempt => {
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false });
      if (error && !(attempt > 1 && isDuplicateUploadError(error))) throw error;
    }, opts.retry);
  } catch (error) {
    throw new Error(`Upload failed: ${humanError(error)}`);
  }
  return path;
}

export interface UploadJob { file: File | PreparedUpload; folder: string }
export type PageResult =
  | { ok: true; path: string; prepared: PreparedUpload; error?: undefined }
  | { ok: false; error: unknown; path?: undefined; prepared?: undefined };

/**
 * Prepares and uploads many files with a few in flight at once: while one photo is being compressed, others are on
 * the wire. Results are in job order; one failed page does not stop the rest. `onResult` fires as each one finishes
 * (completion order) so the screen can show pages as they arrive.
 */
export async function uploadPages(
  userId: string, sessionId: string, jobs: readonly UploadJob[],
  opts: PrepareOptions & { limit?: number; retry?: RetryOptions; onResult?: (index: number, result: PageResult) => void } = {},
): Promise<PageResult[]> {
  const settled = await mapPool(jobs, opts.limit ?? UPLOAD_PARALLEL, async (job): Promise<PageResult> => {
    const prepared = job.file instanceof File ? await prepareUpload(job.file, opts) : job.file;
    const path = await uploadPage(userId, sessionId, job.folder, prepared, { retry: opts.retry });
    return { ok: true, path, prepared };
  }, (i, r) => opts.onResult?.(i, r.ok ? r.value : { ok: false, error: r.error }));
  return settled.map((r): PageResult => (r.ok ? r.value : { ok: false, error: r.error }));
}

export async function signedUrls(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 3600);
  const out: Record<string, string> = {};
  (data || []).forEach(d => { if (d.path && d.signedUrl) out[d.path] = d.signedUrl; });
  return out;
}

export async function removeFiles(paths: string[]) {
  for (let i = 0; i < paths.length; i += 500) {   // Storage takes at most 1000 paths per call
    await supabase.storage.from(BUCKET).remove(paths.slice(i, i + 500));
  }
}

/** Files the checking made for a copy: the upright pages the red pen draws on (norm/) and downloaded marked
 *  copies (rendered/), under <teacher>/<session>/<sheet>/. Best effort. */
export async function removeSheetOutputs(teacherId: string, sessionId: string, sheetIds: string[]) {
  const folders = sheetIds.flatMap(id => [`${teacherId}/${sessionId}/${id}/norm`, `${teacherId}/${sessionId}/${id}/rendered`]);
  const found: string[] = [];
  for (let i = 0; i < folders.length; i += 8) {
    const lists = await Promise.all(folders.slice(i, i + 8).map(f =>
      supabase.storage.from(BUCKET).list(f, { limit: 1000 }).then(({ data }) => (data || []).filter(o => o.id).map(o => `${f}/${o.name}`))));
    found.push(...lists.flat());
  }
  await removeFiles(found);
}

/** Deletes a whole check: its row (students and queued jobs go with it, FK cascade), then its photos and the
 *  files made from them. */
export async function deleteCheckSession(sessionId: string) {
  const [{ data: s }, { data: sh }] = await Promise.all([
    supabase.from("check_sessions").select("teacher_id, qp_paths, key_paths").eq("id", sessionId).maybeSingle(),
    supabase.from("check_sheets").select("id, pages").eq("session_id", sessionId),
  ]);
  const { error } = await supabase.from("check_sessions").delete().eq("id", sessionId);
  if (error) throw new Error(humanError(error));
  const rows = (sh || []) as { id: string; pages: string[] | null }[];
  const paths = [...(s?.qp_paths || []), ...(s?.key_paths || []), ...rows.flatMap(x => x.pages || [])];
  try {   // the row is gone; a leftover file is only reachable by its owner
    await removeFiles(paths);
    if (s?.teacher_id) await removeSheetOutputs(s.teacher_id, sessionId, rows.map(r => r.id));
  } catch { /* best effort */ }
}

export async function renameCheckSession(sessionId: string, title: string) {
  const { error } = await supabase.from("check_sessions")
    .update({ title: title.slice(0, 200), updated_at: new Date().toISOString() }).eq("id", sessionId);
  if (error) throw new Error(humanError(error));
}

/** Upgrade a simple session to advanced (queues the session's model answers). */
export async function upgradeCheckSession(sessionId: string): Promise<{ status: string; advice_queued: number }> {
  const { data, error } = await supabase.rpc("upgrade_check_session", { p_session_id: sessionId });
  if (error) throw new Error(humanError(error));
  return data as { status: string; advice_queued: number };
}

/** Ask the server to build this copy's advice (migration 54: it is built on demand, not for every copy —
 *  it is the single most expensive part of an advanced check and most reports are never opened).
 *  Idempotent: a copy that already has its advice, or is already building it, costs nothing. */
export async function requestAdvice(sheetId: string): Promise<AdviceStatus> {
  const { data, error } = await supabase.rpc("request_advice", { p_sheet_id: sheetId });
  if (error) throw new Error(humanError(error));
  return ((data as { status?: string } | null)?.status as AdviceStatus) ?? "building";
}

/** What the advanced report of one copy needs, read fresh from the server (the copy's row in memory may be from
 *  before its advice / the session's model answers were ready). */
export interface AdvancedParts {
  solutions: Record<string, unknown> | null; solutions_status: SolutionsStatus;
  advice: Record<string, unknown> | null; advice_status: AdviceStatus;
}

const ADVANCED_POLL_MS = 3_000;
/** Advice usually lands 15–60 s after a copy is checked. */
export const ADVANCED_WAIT_MS = 75_000;

/** Reads the model answers + this copy's advice. Advice is built on demand (migration 54), so a copy whose
 *  advice was never built ("none"), failed, or went stale after its marks changed ("stale", migration 57)
 *  is requested ONCE here — a download is the only thing that ever pays for advice. While either part is
 *  still being prepared it reads again every few seconds, up to `waitMs`; `onWait` is called once when it
 *  starts waiting. Never throws for "not ready": the caller builds the report with whatever is there.
 *
 *  `advice` comes back only when it is ready. A stale or half-rebuilt advice describes marks the copy no
 *  longer has, so drawing it would put the old reasons next to the new marks; the report is better without
 *  it, and adviceMissingNote() tells the teacher so. */
const wantsAdvice = (p: AdvancedParts) =>
  (p.advice_status === "none" && !p.advice) || p.advice_status === "failed" || p.advice_status === "stale";

/** Advice is only ever used once it is ready; see freshAdvancedParts. */
const usable = (p: AdvancedParts): AdvancedParts =>
  p.advice_status === "ready" ? p : { ...p, advice: null };

/** What to tell the teacher when the report was made without advice, or null when it has it.
 *  Teacher-facing (a toast), not report text. */
export function adviceMissingNote(parts: Pick<AdvancedParts, "advice" | "advice_status">): string | null {
  if (parts.advice) return null;
  return parts.advice_status === "failed"
    ? "The personal tips couldn't be prepared, so this report doesn't include them. Try the download again in a minute."
    : "The personal tips aren't ready yet, so this report doesn't include them. Download it again in a minute.";
}

export async function freshAdvancedParts(sessionId: string, sheetId: string,
  opts: { waitMs?: number; onWait?: () => void; sleep?: (ms: number) => Promise<void> } = {}): Promise<AdvancedParts> {
  const waitMs = opts.waitMs ?? ADVANCED_WAIT_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const started = Date.now();
  let waited = false;
  let asked = false;
  for (;;) {
    const [{ data: s, error: se }, { data: sh, error: she }] = await Promise.all([
      supabase.from("check_sessions").select("solutions,solutions_status").eq("id", sessionId).maybeSingle(),
      supabase.from("check_sheets").select("advice,advice_status").eq("id", sheetId).maybeSingle(),
    ]);
    if (se || she) throw new Error(humanError(se || she));
    const parts: AdvancedParts = {
      solutions: (s?.solutions as Record<string, unknown> | null) ?? null,
      solutions_status: (s?.solutions_status as SolutionsStatus) ?? "none",
      advice: (sh?.advice as Record<string, unknown> | null) ?? null,
      advice_status: (sh?.advice_status as AdviceStatus) ?? "none",
    };
    // Nothing usable yet: ask once. "failed" is asked again too — a failed build used to be left alone for
    // ever, so the report silently came out without its tips — but only once per download, so a copy that
    // keeps failing costs one more attempt each time a person asks for the report, never a loop.
    // A server without migration 54 has no request_advice; that is not fatal, the report is still built.
    if (!asked && wantsAdvice(parts)) {
      asked = true;
      try {
        await requestAdvice(sheetId);
      } catch {
        return usable(parts);
      }
      continue;       // read again: the server's answer (ready, because another tab built it first; or building)
    }                 // is what counts, not whatever the status said before the request
    const pending = parts.advice_status === "building" || parts.solutions_status === "building";
    if (!pending || Date.now() - started >= waitMs) return usable(parts);
    if (!waited) { waited = true; opts.onWait?.(); }
    await sleep(ADVANCED_POLL_MS);
  }
}
