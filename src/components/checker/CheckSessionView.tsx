import MathText from "../MathText";
// src/components/checker/CheckSessionView.tsx
// Step 2 of "Check Copies" (phone-first): the class list. Add / tap a student → photograph the copy page by
// page → "Done & next" queues the AI check on the server (check_jobs, migration 46) and opens the next student.
// The marking scheme and the copies are done by the server worker, so the page can be closed meanwhile;
// this view only reads their state (every few seconds while something is pending).
// A checked copy is final at once (migration 47 approves it): the AI's marks are not edited here — the teacher can
// add grace marks on top (the total shows 21; the teacher also sees "19 + 2 grace = 21") or check the copy again.
// The view has three states:
//   setup    – nothing sent for checking yet: class list + a "leaderboard comes here" placeholder
//   checking – copies are being checked: only the waiting message and an "Add paper" button
//   results  – checking finished: leaderboard with scores (tap a student to see the copy)

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowLeft, Trash2, BarChart3, Camera, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CirclePlus, ClipboardList, Download, DownloadCloud, Eye, EyeOff, FileText, FileUp, Gauge, KeyRound, Loader2, MessageCircle, Pencil, Plus, RotateCw, ScanSearch, Send, Sparkles, Trophy, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/providers/AuthProvider";
import { AiQuestionList, AdviceSummary, CopyReliabilitySummary, QuestionAdvice, type Advice, type AiResult, type GradedQuestion, type OverrideFn, type Solutions } from "./AiGradeBreakdown";
import {
  compressedText, deleteCheckSession, enqueueChecks, removeFiles, removeSheetOutputs, renameCheckSession,
  approveCheckedCopy,
  adviceMissingNote, applyLeniency, leniencyPlan, LENIENCY_ENABLED, type LeniencyPlan,
  editQuestionMarks, TEACHER_EDIT_ENABLED,
  requestRubric, sessionJobs, sessionSheets, pollSheets, setGraceMarks, signedUrls, uploadPages, upgradeCheckSession, freshAdvancedParts, setPaperTotal, acceptScheme,
  MAX_PAGES, STRICTNESS_LABEL,
  type CheckJob, type CheckSession, type CheckSheet, type PdfShrinkEvent, type SheetStatus,
  countedTotal, keyConfirmStage, keyVersions, recheckForKey, uploadAnswerKey,
  type KeyStage, type KeyVersion, type Rubric,
} from "./copyCheckerApi";
import { addSheetPages, createSheetPageList } from "./addSheetPages";
import { BLOCK_REASON, blockReasons, exportSessionResults, graceOf, isChecked } from "./checkerExport";
import { copyTotal, finalTotal, graceBreakdown, totalOutOf, totalText } from "./copyTotal";
import { humanError } from "./checkerFetch";
import { downloadMarkedCopy, markedCopyPages } from "./markedCopyExport";
import { downloadAdvancedReport } from "./advancedReportExport";
import { announceDownload, TeacherDownloads, type Delivery, type DownloadTarget } from "./reportDownload";
import CheckSessionAnalytics, { percentOf } from "./CheckSessionAnalytics";
import CheckLeaderboard from "./CheckLeaderboard";
import StudentPicker from "./StudentPicker";
import EmptyClassNotice from "./EmptyClassNotice";
import { classToRecord, emptyClassView, useRosterCounts } from "./classRoster";
import ParentCopiesDialog from "./ParentCopiesDialog";
import type { ParentStatus } from "./useParentProgress";
import CopyChecksPanel from "./CopyChecksPanel";
import KeyReviewDialog from "./KeyReviewDialog";
import { affectedOverrides, keyPin, needsKeyConfirm, shouldGate, showKeyButton, staleCopies } from "./keyReview";
import { isTest } from "./parentCopy";
import { notQueuedNotice } from "./queueNotice";
import { RESEND_TOAST, resendNote } from "./parentResend";
import CheckSteps, { currentStep } from "./CheckSteps";
import { useConfirm } from "./useConfirm";
import { useEditDialog } from "./useEditDialog";
import ActionsMenu, { type Action } from "./ActionsMenu";
import { useMyScope } from "@/hooks/useMyScope";
import { useBackToClose } from "@/hooks/useBackToClose";
import { showBothActions, SEND_BOTH_TOOLTIP } from "./downloadBoth";

const STATUS: Record<SheetStatus, { label: string; cls: string; dot: string; tone: string }> = {
  pending:  { label: "No copy",   cls: "bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-200",         dot: "bg-gray-400",    tone: "text-gray-500" },
  uploaded: { label: "Uploaded",  cls: "bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200",          dot: "bg-blue-500",    tone: "text-blue-700" },
  checking: { label: "Checking…", cls: "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200",             dot: "bg-sky-500",     tone: "text-sky-700" },
  // checked = final (no manual approval): "checked" (before migration 47) and "approved" look the same
  checked:  { label: "Checked",   cls: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200", dot: "bg-emerald-500", tone: "text-emerald-700" },
  failed:   { label: "Failed",    cls: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-200",             dot: "bg-red-500",     tone: "text-red-700" },
  approved: { label: "Checked",   cls: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200", dot: "bg-emerald-500", tone: "text-emerald-700" },
};
/** Marking scheme card: questions shown before "Show all". */
const SCHEME_PREVIEW = 6;

type Filter = "all" | "todo" | "done";

/** While the scheme is being prepared or copies are being checked, the server state is re-read this often. */
const POLL_MS = 5_000;
/** Only copies held by the daily limit are left: they run tomorrow, so look rarely. */
const POLL_SLOW_MS = 60_000;
/** A copy "checking" with no server job (checked the old way, from a browser that went away) is stuck:
 *  after this long it is shown as failed with Retry instead of staying locked. */
const STUCK_AFTER_MS = 6 * 60 * 1000;
const STUCK_MESSAGE = "Checking stopped before it finished. Tap Retry.";
/** Held by the monthly plan limit (job_worker MSG PLAN_LIMIT / PLAN_LOCKED), not by the daily one. */
const isPlanHold = (error?: string | null) => /\bplan\b/i.test(error || "");
/** Job states in which the server still works on a copy (or will, tomorrow). */
const ACTIVE_JOB = new Set<CheckJob["state"]>(["queued", "running", "failed_retryable", "paused", "blocked_quota"]);

/** Copy jobs by sheet id + the marking-scheme job. */
interface Jobs { copies: Map<string, CheckJob>; rubric: CheckJob | null }

function unstick(list: CheckSheet[], jobs: Jobs | null): CheckSheet[] {
  if (!jobs) return list;   // jobs not read (yet): nothing can be called stuck
  const now = Date.now();
  let changed = false;
  const out = list.map(s => {
    const job = jobs.copies.get(s.id);
    if (s.status === "checking" && !(job && ACTIVE_JOB.has(job.state)) && now - Date.parse(s.updated_at) > STUCK_AFTER_MS) {
      changed = true;
      return { ...s, status: "failed" as SheetStatus, error: STUCK_MESSAGE };
    }
    return s;
  });
  return changed ? out : list;
}

function toJobs(rows: CheckJob[]): Jobs {
  const copies = new Map<string, CheckJob>();
  let rubric: CheckJob | null = null;
  for (const j of rows) {
    if (j.idempotency_key.startsWith("srubric:")) rubric = j;
    else if (j.sheet_id) copies.set(j.sheet_id, j);
  }
  return { copies, rubric };
}

/** Blind grading is a per-session, per-browser preference (UI only — names are still saved). */
const blindKey = (sessionId: string) => `a4ai.checker.blind.${sessionId}`;
function readBlind(sessionId: string): boolean {
  try { return localStorage.getItem(blindKey(sessionId)) === "1"; } catch { return false; }
}

type PdfKind = DownloadTarget["kind"];
const pdfLabel = { report: "Download advanced report", marked: "Download checked copy" };
function pdfKinds(session: CheckSession, sheet: CheckSheet): PdfKind[] {
  if (!isChecked(sheet) || !sheet.ai_result || !markedCopyPages(sheet).length) return [];
  // The marked pages and score are available even while personal tips are still being prepared.
  return session.report_level === "advanced" ? ["report", "marked"] : ["marked"];
}

export default function CheckSessionView({ sessionId, startWithPicker, onBack }: {
  sessionId: string;
  /** just created with a class → open the student picker once, everyone ticked */
  startWithPicker?: boolean;
  onBack: () => void;
}) {
  const { user } = useAuth();
  const downloads = useMemo(() => new TeacherDownloads(user?.id, sessionId), [sessionId, user?.id]);
  const [downloading, setDownloading] = useState<Set<string>>(new Set());
  const scope = useMyScope();
  /** Teacher of an institute (get_my_access returned one) — as opposed to an individual teacher. */
  const inInstitute = !!scope.instituteId;
  /** Institute teacher with assigned classes → students are picked from those classes. */
  const usePicker = !scope.loading && inInstitute && scope.batches.length > 0;
  /** Institute teacher without any assigned class: no way to add students until an admin / HOD assigns one. */
  const noClassAssigned = !scope.loading && inInstitute && scope.batches.length === 0;
  const rosterCounts = useRosterCounts(scope.batches.map(b => b.id));
  const [switchTo, setSwitchTo] = useState("");
  const [switchBusy, setSwitchBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [showParents, setShowParents] = useState(false);
  const parentProgress = useRef(new Map<string, ParentStatus>());
  const { ask, dialog } = useConfirm();
  const { edit, dialog: editDialog } = useEditDialog();
  const [pickAll, setPickAll] = useState(false);
  const autoPicked = useRef(false);
  const [session, setSession] = useState<CheckSession | null>(null);
  const [sheets, setSheets] = useState<CheckSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showScheme, setShowScheme] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [blind, setBlind] = useState(() => readBlind(sessionId));

  function toggleBlind() {
    const next = !blind;
    setBlind(next);
    try { localStorage.setItem(blindKey(sessionId), next ? "1" : "0"); } catch { /* private mode: not remembered */ }
  }
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newRoll, setNewRoll] = useState("");
  const [rubricBusy, setRubricBusy] = useState(false);
  /** Phase 3 (CHECKER_KEY_CONFIRM): rollout step for this teacher, the key's versions, and the review screen. */
  const [keyStage, setKeyStage] = useState<KeyStage>("off");
  const [versions, setVersions] = useState<KeyVersion[]>([]);
  const [keyDialog, setKeyDialog] = useState<null | { mode: "gate" | "review"; ids: string[] }>(null);
  const [recheckBusy, setRecheckBusy] = useState(false);

  // Phone / browser Back closes the open copy / student picker instead of leaving the check.
  useBackToClose(!!openId, () => setOpenId(null), "ck-copy");
  useBackToClose(picking, () => { setPicking(false); setPickAll(false); }, "ck-picker");
  useBackToClose(showParents, () => setShowParents(false), "ck-parents");

  /** server queue state of this check; null until read (or when it cannot be read) */
  const [jobs, setJobs] = useState<Jobs | null>(null);
  const jobsRef = useRef<Jobs | null>(null);
  const sessionRef = useRef<CheckSession | null>(null);
  useEffect(() => { sessionRef.current = session; }, [session]);

  const readJobs = useCallback(async () => {
    const rows = await sessionJobs(sessionId);
    const next = rows ? toJobs(rows) : null;
    jobsRef.current = next;
    setJobs(next);
    return next;
  }, [sessionId]);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const [{ data: s }, sh, j] = await Promise.all([
        supabase.from("check_sessions").select("*").eq("id", sessionId).single(),
        sessionSheets(sessionId),
        readJobs(),
      ]);
      if (!s) throw new Error("Check unavailable");
      setSession(s as CheckSession);
      setSheets(unstick(sh, j));
      setLoading(false);
    } catch {
      setLoadFailed(true);
    }
  }, [sessionId, readJobs]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { let live = true; void keyConfirmStage().then(s => { if (live) setKeyStage(s); }); return () => { live = false; }; }, []);
  /** the key's versions: read again whenever the session's key version changes (an edit, a new key photo) */
  const keyVersionNo = session?.rubric?.key_pin?.version ?? 0;
  useEffect(() => {
    if (keyStage === "off") return;
    let live = true;
    void keyVersions(sessionId).then(v => { if (live) setVersions(v); });
    return () => { live = false; };
  }, [keyStage, sessionId, keyVersionNo]);

  /** Re-reads what the server may have changed: the scheme while it is not ready, and the copies being checked. */
  const sheetsRef = useRef<CheckSheet[]>([]);
  useEffect(() => { sheetsRef.current = sheets; }, [sheets]);
  const refresh = useCallback(async () => {
    const cur = sessionRef.current;
    const advanced = cur?.report_level === "advanced";
    const schemePending = cur?.rubric_status !== "ready";
    // Advanced: the model answers (once per check) and each copy's advice arrive AFTER the marks. Without
    // re-reading them here the copy in memory has none, and its download used to fall back to the simple copy.
    const solutionsPending = advanced && cur?.solutions_status !== "ready" && cur?.solutions_status !== "failed";
    const ids = sheetsRef.current.filter(s => s.status === "checking").map(s => s.id);
    const adviceIds = advanced
      ? sheetsRef.current.filter(s => isChecked(s) && s.advice_status === "building").map(s => s.id) : [];
    const sessionCols = [
      ...(schemePending ? ["rubric", "rubric_status", "rubric_error", "total_marks"] : []),
      ...(solutionsPending ? ["solutions", "solutions_status"] : []),
    ];
    const [sRes, shRes, adRes, j] = await Promise.all([
      sessionCols.length
        ? supabase.from("check_sessions").select(sessionCols.join(",")).eq("id", sessionId).maybeSingle()
        : Promise.resolve({ data: null }),
      pollSheets(ids, "*"),
      pollSheets(adviceIds, "id,advice,advice_status"),
      readJobs(),
    ]);
    if (sRes.data) setSession(prev => prev && { ...prev, ...(sRes.data as Partial<CheckSession>) });
    const fresh = new Map(shRes.map(d => [d.id, d]));
    const advice = new Map(adRes.map(d => [d.id, d]));
    // only copies still "checking" are replaced whole: a copy open in the camera keeps its local pages;
    // checked copies only get their advice fields
    setSheets(prev => unstick(prev.map(s => {
      if (s.status === "checking" && fresh.has(s.id)) return fresh.get(s.id)!;
      const a = advice.get(s.id);
      return a ? { ...s, advice: a.advice, advice_status: a.advice_status } : s;
    }), j));
  }, [sessionId, readJobs]);

  /** Copies sent for checking that the server is working on now (not held by the daily limit). */
  const activeWaiting = sheets.filter(s => s.status === "checking" && jobs?.copies.get(s.id)?.state !== "blocked_quota").length;
  const anyChecking = sheets.some(s => s.status === "checking");
  const schemeBuilding = session?.rubric_status === "building";
  /** Advanced check: model answers / a copy's personal fixes are still being prepared after its marks. */
  const advancedPending = session?.report_level === "advanced" && (
    session.solutions_status === "building" || sheets.some(s => isChecked(s) && s.advice_status === "building"));
  const pollEvery = activeWaiting > 0 || schemeBuilding || advancedPending ? POLL_MS : anyChecking ? POLL_SLOW_MS : null;
  useEffect(() => {
    if (!pollEvery) return;
    let running = false;
    const tick = () => {
      if (document.hidden || running) return;
      running = true;
      void refresh().finally(() => { running = false; });
    };
    const t = setInterval(tick, pollEvery);
    // back on the tab (phone unlocked, other app closed): read at once instead of waiting for the next tick
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, [pollEvery, refresh]);

  useEffect(() => {
    if (startWithPicker && usePicker && !loading && !autoPicked.current) {
      autoPicked.current = true;
      setPickAll(true);
      setPicking(true);
    }
  }, [startWithPicker, usePicker, loading]);

  const patchSheet = (id: string, fields: Partial<CheckSheet>) =>
    setSheets(prev => prev.map(s => s.id === id ? { ...s, ...fields } : s));

  /** Sends copies to the server queue. They show "checking" at once; on an error they go back as they were. */
  const enqueue = useCallback(async (ids: string[]) => {
    if (!ids.length) return;
    const before = new Map(sheetsRef.current.filter(s => ids.includes(s.id)).map(s => [s.id, s]));
    const now = new Date().toISOString();   // fresh updated_at: a just-queued copy is never "stuck"
    setSheets(prev => prev.map(s => before.has(s.id) ? { ...s, status: "checking", error: null, updated_at: now } : s));
    try {
      const { queued } = await enqueueChecks(ids);
      const notice = notQueuedNotice(ids.length, queued);
      if (notice) toast.warning(notice, { duration: 10000 });   // the refresh below puts the skipped copies back as they are
      void refresh();
    } catch (e) {
      setSheets(prev => prev.map(s => before.has(s.id) && s.status === "checking" ? before.get(s.id)! : s));
      toast.error(humanError(e));
    }
  }, [refresh]);

  /** "Check N uploaded": with a generated, undecided answer key the teacher is asked once first (2+ copies only —
   *  a single copy is never held up). */
  const startChecks = useCallback((ids: string[]) => {
    if (shouldGate(keyStage, sessionRef.current, ids.length)) setKeyDialog({ mode: "gate", ids });
    else void enqueue(ids);
  }, [keyStage, enqueue]);

  /** Copies graded with an older answer key, and the questions that changed since (teacher view only). */
  const stale = useMemo(() => staleCopies(session, sheets, versions, keyStage), [session, sheets, versions, keyStage]);

  async function recheckStale() {
    if (!session || !stale.size) return;
    const ids = [...stale.keys()];
    const withOverrides = sheets.filter(s => stale.has(s.id) && affectedOverrides(s, stale.get(s.id)!).length);
    let keepOverrides = false;
    if (withOverrides.length) {
      const qs = [...new Set(withOverrides.flatMap(s => affectedOverrides(s, stale.get(s.id)!).map(q => `Q${q.q_no}`)))];
      keepOverrides = await ask({
        title: "Keep the marks you changed?",
        description: `You changed the marks of ${qs.join(", ")} on ${withOverrides.length} cop${withOverrides.length === 1 ? "y" : "ies"}, `
          + "and the answer key for those questions has changed. Keep your marks, or use the new check? "
          + "Your changes on every other question always stay.",
        confirmLabel: "Keep my marks",
      });
    }
    const keep: Record<string, string[]> = {};
    if (withOverrides.length && !keepOverrides && !(await ask({
      title: "Replace your marks on the changed questions?",
      description: "Use the new grades on these questions. Cancel to leave every copy as it is.",
      confirmLabel: "Use new grades",
    }))) return;
    for (const s of withOverrides) keep[s.id] = keepOverrides
      ? affectedOverrides(s, stale.get(s.id)!).map(q => String(q.q_no)) : [];
    setRecheckBusy(true);
    try {
      const { queued } = await recheckForKey(session.id, ids, keep);
      toast.success(`${queued} cop${queued === 1 ? "y is" : "ies are"} being checked again with the new answer key.`);
      const now = new Date().toISOString();
      setSheets(prev => prev.map(s => stale.has(s.id) ? { ...s, status: "checking", updated_at: now } : s));
      void refresh();
    } catch (e) {
      toast.error(humanError(e, "Could not check the copies again"));
    } finally {
      setRecheckBusy(false);
    }
  }

  function keyDecided(rubric: Rubric) {
    setSession(s => s && { ...s, rubric });
  }

  async function keyPhoto(files: File[]) {
    if (!user) return;
    await uploadAnswerKey(user.id, sessionId, files);
    setSession(s => s && { ...s, rubric_status: "building", rubric_error: null });
    await load();
  }

  /** "This paper is out of N marks": saved on the scheme, which is rebuilt to add up to N. */
  const [totalFix, setTotalFix] = useState("");
  async function fixPaperTotal() {
    const n = Number(totalFix);
    if (!session?.rubric || !Number.isFinite(n) || n <= 0 || n > 1000) return;
    try {
      await setPaperTotal(sessionId, session.rubric, n);
      setTotalFix("");
      await retryRubric();
      toast.success(`Rebuilding the marking scheme for ${n} marks. Copies already checked keep their marks — check them again to use it.`);
    } catch (e) {
      toast.error(humanError(e, "Could not save the total"));
    }
  }

  async function retryRubric() {
    setRubricBusy(true);
    setSession(s => s && { ...s, rubric_status: "building", rubric_error: null });
    try {
      await requestRubric(sessionId, true);
      await load();   // copies that failed only for the scheme are queued again: read them too
    } catch (e) {
      setSession(s => s && { ...s, rubric_status: "failed", rubric_error: humanError(e) }); // banner only, no toast
    }
    setRubricBusy(false);
  }

  /** CHECKER_VERIFY: the scheme's marks did not add up and the build was blocked. The teacher accepts the
   *  mismatch and checks against the scheme as read — marks are not padded, and every copy is held for review
   *  until the teacher approves it. Copies that failed only because the scheme was not ready are re-queued. */
  async function acceptSchemeAnyway() {
    const blocked = session?.rubric?.verify_blocked;
    if (!blocked) return;
    if (!(await ask({
      title: "Check against this scheme anyway?",
      description: `The marks don't add up: ${blocked.message} Nothing is adjusted — the scheme is used exactly as read, `
        + "and every copy is held for your review so you can fix the marks before anyone sees them.",
      confirmLabel: "Check anyway",
    }))) return;
    setRubricBusy(true);
    try {
      const { full_rubric } = await acceptScheme(sessionId);
      setSession(s => s && { ...s, rubric: full_rubric, rubric_status: "ready", rubric_error: null });
      const waiting = sheetsRef.current.filter(s => s.status === "failed" && s.pages.length > 0).map(s => s.id);
      if (waiting.length) await enqueueChecks(waiting);
      await load();
      toast.success("Checking against the scheme as read. Each copy waits for your approval before it goes out.");
    } catch (e) {
      toast.error(humanError(e, "Could not accept the scheme"));
    } finally {
      setRubricBusy(false);
    }
  }

  async function addStudent() {
    if (!newName.trim()) return;
    const { data, error } = await supabase.from("check_sheets")
      .insert({ session_id: sessionId, student_name: newName.trim().slice(0, 120), roll_no: newRoll.trim() || null })
      .select("*").single();
    if (error) return toast.error(humanError(error));
    setSheets(prev => [...prev, data as CheckSheet]);
    setNewName(""); setNewRoll("");
    setOpenId((data as CheckSheet).id);   // straight to the camera
    setAdding(false);
  }

  async function exportResults() {
    if (!session) return;
    if (!sheets.some(s => s.ai_result)) return toast.info("No checked copies to export yet.");
    try {
      await exportSessionResults(session, sheets);
    } catch (e: any) {
      toast.error(`Export failed: ${humanError(e)}`);
    }
  }

  async function handleUpgrade() {
    if (!session || session.report_level === "advanced") return;
    try {
      const { advice_queued } = await upgradeCheckSession(sessionId);
      toast.success(advice_queued > 0
        ? `Upgraded to Advanced — preparing fixes for ${advice_queued} ${advice_queued === 1 ? "copy" : "copies"}.`
        : "Upgraded to Advanced.");
    } catch (e: any) {
      toast.error(humanError(e, "Could not upgrade"));
    }
  }

  async function deleteSession() {
    if (!session || !(await ask({
      title: `Delete "${session.title}"?`,
      description: "All students, marks and photos in this check are deleted. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    }))) return;
    try {
      await deleteCheckSession(sessionId);
    } catch (e) {
      return toast.error(humanError(e));
    }
    toast.success("Deleted");
    onBack();
  }

  async function renameSession() {
    if (!session) return;
    const v = await edit({
      title: "Rename check",
      fields: [{ name: "title", label: "Name of this check", value: session.title, maxLength: 200, required: true }],
    });
    if (!v || v.title === session.title) return;
    try {
      await renameCheckSession(sessionId, v.title);
    } catch (e) {
      return toast.error(humanError(e));
    }
    setSession(s => s && { ...s, title: v.title });
    toast.success("Renamed");
  }

  /* ── One student: grace marks, download, edit name / roll, check again, remove ── */
  async function editStudent(s: CheckSheet) {
    const v = await edit({
      title: "Edit student",
      description: s.student_id ? "Changes the name in this check only — your class list stays as it is." : undefined,
      fields: [
        { name: "name", label: "Student name", value: s.student_name, maxLength: 120, required: true },
        { name: "roll", label: "Roll no", value: s.roll_no || "", maxLength: 20 },
      ],
    });
    if (!v) return;
    const fields = { student_name: v.name, roll_no: v.roll || null };
    if (fields.student_name === s.student_name && fields.roll_no === s.roll_no) return;
    // "*": the parent-link columns (migration 70) come back when they exist, without naming them before 70 is live
    const { data, error } = await supabase.from("check_sheets").update(fields).eq("id", s.id).select("*").maybeSingle();
    if (error) return toast.error(humanError(error));
    const saved = data as CheckSheet | null;
    patchSheet(s.id, { ...fields, parent_link_revoked_at: saved?.parent_link_revoked_at, parent_link_revoked_reason: saved?.parent_link_revoked_reason });
    toast.success("Saved");
    if (saved?.parent_link_revoked_at && saved.parent_link_revoked_at !== s.parent_link_revoked_at) toast.info(RESEND_TOAST);
  }

  async function recheckStudent(s: CheckSheet) {
    if (isChecked(s) && !(await ask({
      title: `Check ${nameOf(s)}'s copy again?`,
      description: "Check this copy once more (counts as one more check). The marks are replaced; your grace marks stay.",
      confirmLabel: "Check again",
    }))) return;
    void enqueue([s.id]);
  }

  /** Grace marks on top of the AI's marks (the AI's marks themselves are not edited). */
  async function giveGrace(s: CheckSheet) {
    const max = (session?.rubric ? countedTotal(session.rubric) : null) ?? (Number(s.max_marks ?? s.ai_result?.max_marks ?? 0) || null);
    const base = copyTotal(s, max)?.earned ?? 0;
    const room = Math.min(100, max != null ? Math.max(0, Math.floor((max - base) * 2) / 2) : 100);
    const v = await edit({
      title: `Grace marks · ${nameOf(s)}`,
      description: `Checked marks: ${base}${max != null ? ` / ${max}` : ""}. Grace marks are added to the total, e.g. ${base} + 2 grace = ${base + 2}. Students and parents see only the total.${max != null ? ` At most ${room} here.` : ""} Leave empty for none.`,
      fields: [{ name: "grace", label: "Grace marks", value: graceOf(s) ? String(graceOf(s)) : "", maxLength: 5, inputMode: "decimal", placeholder: "e.g. 2" }],
      validate: ({ grace }) => {
        const t = (grace || "").trim();
        if (!t) return null;
        const g = Number(t);
        if (!Number.isFinite(g) || g < 0) return "Type a number, like 1 or 2.5.";
        if (g * 2 !== Math.trunc(g * 2)) return "Use whole or half marks (like 1 or 1.5).";
        if (g > room) return room ? `At most ${room} — the total can't go above ${max ?? 100}.` : "This copy already has full marks.";
        return null;
      },
    });
    if (!v) return;
    const g = v.grace ? Number(v.grace) : 0;
    if (g === graceOf(s)) return;
    try {
      const row = await setGraceMarks(s.id, g);
      const next = { ...s, grace_marks: Number(row.grace_marks ?? g), final_marks: row.final_marks, status: row.status };
      patchSheet(s.id, { grace_marks: next.grace_marks, final_marks: next.final_marks, status: next.status,
        parent_link_revoked_at: row.parent_link_revoked_at, parent_link_revoked_reason: row.parent_link_revoked_reason });
      toast.success(g ? `${nameOf(s)}: ${totalOutOf(next, max)} (${graceBreakdown(next, max) ?? "no grace counted"})` : `${nameOf(s)}: grace marks removed`);
      if (row.parent_link_revoked_at && row.parent_link_revoked_at !== s.parent_link_revoked_at) toast.info(RESEND_TOAST);
    } catch (e) {
      toast.error(humanError(e));
    }
  }

  /** Release a copy the check held back (migration 55). The marks are not touched: the teacher is saying
   *  they have seen it and it may go to the student and parent. */
  async function approveCopy(s: CheckSheet) {
    if (!(await ask({
      title: `Publish ${nameOf(s)}'s copy?`,
      description: "The checker could not confirm this copy was gradeable, so it is held back from the "
        + "student and parent. Publishing keeps the marks exactly as they are. If the wrong file was "
        + "uploaded, add the right pages and check the copy again instead.",
      confirmLabel: "Publish",
    }))) return;
    try {
      const row = await approveCheckedCopy(s.id);
      if (!row.changed) return toast.success(`${nameOf(s)}: already published`);
      patchSheet(s.id, { status: row.status, review_blocked: false });
      toast.success(`${nameOf(s)}: published`);
    } catch (e) {
      toast.error(humanError(e));
    }
  }

  /** The teacher's own marks for ONE question (server flag CHECKER_TEACHER_EDIT, UI flag VITE_TEACHER_EDIT).
   *
   *  The server keeps the AI's number (marks_awarded, and original_ai_marks from the first edit on), writes the
   *  teacher's to teacher_marks and recomputes ai_result.teacher_total the OR-aware way, so every surface that
   *  goes through copyTotal follows at once. It does NOT clear review_blocked: a held copy still has to be
   *  approved afterwards, which is why editing is offered on copies waiting for review as well.
   *
   *  Errors are rethrown on purpose - the row shows the server's sentence next to the box. */
  async function editMarks(sheetId: string, qNo: string, marks: number, note: string) {
    const out = await editQuestionMarks(sheetId, qNo, marks, note);
    const r = sheetsRef.current.find(x => x.id === sheetId)?.ai_result as AiResult | null | undefined;
    if (r) {
      const qs = (r.graded_questions || []).map(g => g.q_no !== out.question_label ? g : {
        ...g, teacher_marks: out.teacher_marks,
        original_ai_marks: g.original_ai_marks ?? out.original_ai_marks,
        teacher_edit_reason: note.trim() || null,
      });
      patchSheet(sheetId, {
        ai_result: { ...r, graded_questions: qs, teacher_total: out.new_total,
          overridden_questions: qs.filter(g => g.teacher_marks != null).length },
        teacher_edited: true,
      });
    }
    void load();        // the stored row wins (final_marks on an approved copy, and anything the trigger does)
    toast.success(`Q${out.question_label}: ${out.teacher_marks} / ${out.max_marks}`);
  }

  /** Give one question to the whole class, or take it back (migration 56).
   *
   *  The decision is about the QUESTION, so it reaches every copy of this paper the teacher has checked,
   *  other batches included — and no other teacher's, even with a byte-identical paper. The dialog shows
   *  the real counts first, because copies that were already approved go back for review and the parent
   *  links they were sent with stop working. */
  async function giveQuestionToClass(qNo: string, given: boolean) {
    if (!session) return;
    let plan: LeniencyPlan;
    try {
      ({ plan } = await leniencyPlan(session.id, qNo));
    } catch (e) {
      return toast.error(humanError(e));
    }
    if (!given && !plan.copies) return toast.success(`Q${qNo}: every copy already has full marks here`);

    const where = plan.sessions.length > 1
      ? plan.sessions.map(s => `· ${s.title || "Untitled"} — ${s.copies} ${s.copies === 1 ? "copy" : "copies"}`).join("\n")
      : "";
    const consequences = [
      given ? null : `${plan.copies} ${plan.copies === 1 ? "copy" : "copies"} will go to full marks on Q${qNo}.`,
      plan.approved ? `${plan.approved} already approved — ${plan.approved === 1 ? "it goes" : "they go"} back for you to approve again.` : null,
      plan.parents_to_resend ? `${plan.parents_to_resend} parent ${plan.parents_to_resend === 1 ? "link" : "links"} will stop working; send the new result again.` : null,
      plan.skipped_other_hash ? `${plan.skipped_other_hash} left out — you edited this question's marking there.` : null,
      where,
    ].filter(Boolean).join("\n");

    if (!(await ask({
      title: given ? `Take Q${qNo} back from the class?` : `Give everyone full marks on Q${qNo}?`,
      description: given
        ? `Every copy goes back to the marks the checking gave it. ${consequences}`
        : `Anyone who attempted Q${qNo} gets full marks for it. A blank answer stays blank, and no other question changes.\n\n${consequences}`,
      confirmLabel: given ? "Take it back" : "Give the question",
    }))) return;

    try {
      const out = await applyLeniency(session.id, qNo, given);
      await load();
      toast.success(out.copies_changed
        ? `Q${qNo}: ${out.copies_changed} ${out.copies_changed === 1 ? "copy" : "copies"} updated`
        : `Q${qNo}: nothing to change`);
    } catch (e) {
      toast.error(humanError(e));
    }
  }

  async function downloadChecked(s: CheckSheet, kind: PdfKind, urls: Record<string, string> = {}) {
    const key = `${s.id}/${kind}`;
    if (!session || !user || downloading.has(key)) return;
    setDownloading(prev => new Set(prev).add(key));
    const isAdvanced = kind === "report";
    const t = toast.loading(isAdvanced ? `Preparing ${nameOf(s)}'s advanced report…` : `Preparing ${nameOf(s)}'s checked copy…`);
    let note: string | null = null;      // set when the report had to be made without its personal tips
    try {
      let delivery: Delivery;
      if (isAdvanced) {
        const parts = await freshAdvancedParts(session.id, s.id, {
          onWait: () => toast.loading(`Still working on ${nameOf(s)}'s copy — about a minute…`, { id: t }),
        });
        patchSheet(s.id, { advice: parts.advice, advice_status: parts.advice_status });
        setSession(prev => prev && { ...prev, solutions: parts.solutions, solutions_status: parts.solutions_status });
        // The session's copies travel with the report: the class average is computed from them, and
        // shown only once there are enough of them to mean anything (reportSummary.MIN_CLASS_COPIES).
        delivery = await downloadAdvancedReport(session, s, (parts.solutions as unknown as Solutions | null) ?? null,
          (parts.advice as unknown as Advice | null) ?? null, { urls, blind, classSheets: sheets }, downloads);
        note = adviceMissingNote(parts);
      } else {
        delivery = await downloadMarkedCopy(session, s, { urls, blind }, downloads);
      }
      // The report is still downloaded — the marks and the question-wise breakdown do not depend on the tips —
      // but it used to say "Download started" and leave the teacher to find out the tips were missing.
      announceDownload(delivery, { id: t, warning: note });
    } catch (e) {
      toast.error(`Download failed: ${humanError(e)}`, { id: t });
    } finally {
      setDownloading(prev => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  /** "Download both" (advanced checks): the advanced report and the checked copy, one after the other. Each
   *  download reuses downloadChecked, which shows its own progress / failure toast — so if one artifact can't
   *  be made, the other is still downloaded and only the failing one reports an error. */
  async function downloadBoth(s: CheckSheet) {
    if (!session) return;
    await downloadChecked(s, "report");
    await downloadChecked(s, "marked");
  }

  async function removeStudent(s: CheckSheet) {
    if (!(await ask({
      title: `Remove ${nameOf(s)} from this check?`,
      description: `Their photos and marks in this check are deleted.${s.status === "checking" ? " Checking of this copy stops." : ""}`,
      confirmLabel: "Remove",
      destructive: true,
    }))) return;
    const { error } = await supabase.from("check_sheets").delete().eq("id", s.id);   // its queued job goes too (cascade)
    if (error) return toast.error(humanError(error));
    removeFiles(s.pages).catch(() => {});
    if (user) removeSheetOutputs(user.id, sessionId, [s.id]).catch(() => {});
    setSheets(prev => prev.filter(x => x.id !== s.id));
    setOpenId(id => id === s.id ? null : id);
  }

  /** The ⋯ menu of a student (list rows and leaderboard). */
  const studentActions = (s: CheckSheet): (Action | false)[] => {
    const done = isChecked(s) && !!s.ai_result;
    return [
      ...(session ? pdfKinds(session, s) : []).map(kind => ({
        label: pdfLabel[kind], icon: Download, disabled: downloading.has(`${s.id}/${kind}`),
        onSelect: () => void downloadChecked(s, kind),
      })),
      // Advanced checks only (VITE_DOWNLOAD_BOTH=on). The whole check's report_level is "advanced" after an
      // Upgrade to Advanced, so these follow the upgrade automatically. "Download both" reuses the two downloads
      // above; "Send both to parents" is disabled until a function exists that sends BOTH to a parent.
      showBothActions(session?.report_level, done) &&
        { label: "Download both", icon: DownloadCloud,
          disabled: downloading.has(`${s.id}/report`) || downloading.has(`${s.id}/marked`),
          onSelect: () => void downloadBoth(s) },
      showBothActions(session?.report_level, done) &&
        { label: "Send both to parents", icon: Send, disabled: true, title: SEND_BOTH_TOOLTIP, onSelect: () => {} },
      done && { label: graceOf(s) ? `Change grace marks (+${graceOf(s)})` : "Give grace marks", icon: CirclePlus, onSelect: () => void giveGrace(s) },
      { label: "Edit name & roll no", icon: Pencil, onSelect: () => void editStudent(s) },
      s.status === "uploaded" && s.pages.length > 0 && { label: "Check this copy", icon: ScanSearch, onSelect: () => void enqueue([s.id]) },
      (isChecked(s) || s.status === "failed") && s.pages.length > 0 &&
        { label: s.status === "failed" ? "Retry check" : "Check again", icon: RotateCw, onSelect: () => void recheckStudent(s) },
      { label: "Remove from this check", icon: Trash2, danger: true, onSelect: () => void removeStudent(s) },
    ];
  };

  const counts = useMemo(() => ({
    total: sheets.length,
    todo: sheets.filter(s => s.status === "pending" || s.status === "failed").length,
    checked: sheets.filter(isChecked).length,
    failed: sheets.filter(s => s.status === "failed").length,
    uploaded: sheets.filter(s => s.status === "uploaded").length,
    checking: sheets.filter(s => s.status === "checking").length,
  }), [sheets]);

  /** Name as shown in this view: "Student N" (position in the class list) while blind grading is on. */
  const nameOf = (s: CheckSheet) => blind ? `Student ${sheets.findIndex(x => x.id === s.id) + 1}` : s.student_name;

  const hasResults = sheets.some(s => !!s.ai_result);

  const visible = sheets.filter(s =>
    filter === "all" ? true
      : filter === "todo" ? (s.status === "pending" || s.status === "failed" || s.status === "uploaded")
      : isChecked(s));

  /** Copies sent for checking that the server is working on (activeWaiting) or holds until tomorrow (daily limit). */
  const waiting = activeWaiting;
  const planHold = sheets.map(s => s.status === "checking" && jobs?.copies.get(s.id)).find(j => j && j.state === "blocked_quota" && isPlanHold(j.error));
  const quotaHeld = sheets.filter(s => s.status === "checking" && jobs?.copies.get(s.id)?.state === "blocked_quota").length;
  // Questions already given to the whole class, read back from the copies themselves rather than kept
  // in their own state: the ruling lives on the server, and load() after an apply is the single refresh.
  // `leniency_audit` is simply absent from the row until migration 56 is applied, so this reads [] and
  // the flag-off build never depends on the migration being in.
  const givenToClass = useMemo(() => new Set(
    sheets.flatMap(s => (s.leniency_audit || []).filter(e => !e.undone_at).map(e => e.sub_id))), [sheets]);
  const scored = sheets.filter(s => isChecked(s) && finalTotal(s) != null).length;
  const phase: "setup" | "checking" | "results" = waiting > 0 ? "checking" : scored > 0 ? "results" : "setup";
  const failedCount = sheets.filter(s => s.status === "failed").length;
  /** failed copies that a retry can fix (while the scheme itself failed, its own Retry re-queues them) */
  const retryable = session?.rubric_status === "failed" ? [] : sheets.filter(s => s.status === "failed" && s.pages.length > 0);

  /** The next student whose copy is not photographed yet: after `fromIndex`, then from the top. */
  const nextWithoutCopy = (fromIndex = -1) => {
    const noCopy = (s: CheckSheet) => s.status === "pending";
    return sheets.slice(fromIndex + 1).find(noCopy) || sheets.slice(0, Math.max(0, fromIndex)).find(noCopy);
  };
  /** "Add paper": the next student without a copy opens on the camera; otherwise a new student is added. */
  const canAddPaper = !!nextWithoutCopy() || usePicker || (!scope.loading && !inInstitute);
  function addPaper() {
    const next = nextWithoutCopy();
    if (next) setOpenId(next.id);
    else if (usePicker) setPicking(true);
    else setAdding(true);
  }

  if (loadFailed) return (
    <div role="alert" className="space-y-3 py-8 text-center text-sm text-gray-700">
      <p>Couldn’t load the full list of copies. Check your connection and try again.</p>
      <button className="ck-btn ck-btn-secondary mr-2 min-h-11 px-4" onClick={onBack}>Back to checks</button>
      <button className="ck-btn ck-btn-primary min-h-11 px-4" onClick={() => void load()}>Retry</button>
    </div>
  );
  if (loading || !session) return (
    <div className="space-y-4 py-1" aria-label="Loading check session" aria-busy="true">
      <div className="flex items-center gap-3">
        <div className="ck-skel h-11 w-11 shrink-0 rounded-full" />
        <div className="flex-1 space-y-2"><div className="ck-skel h-4 w-2/5 sm:w-1/4" /><div className="ck-skel h-3 w-1/3 sm:w-1/5" /></div>
      </div>
      <div className="ck-skel h-28 rounded-2xl" />
      <div className="ck-skel h-20 rounded-2xl" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="ck-skel h-80 rounded-2xl" />
        <div className="ck-skel hidden h-48 rounded-2xl lg:block" />
      </div>
    </div>
  );

  const open = sheets.find(s => s.id === openId) || null;
  const openIndex = open ? sheets.findIndex(s => s.id === open.id) : -1;
  /** "Done" on a copy goes to the next student who still has no copy; with nobody left, an individual teacher
   *  gets the "add student" form (add → photograph → Done → add the next one), others go back to this screen. */
  const nextCopy = open ? nextWithoutCopy(openIndex) : undefined;
  // Adding a student BY NAME stays for individual teachers only: an institute teacher's copies must belong to real
  // student records (results, parent links, class leaderboard). With an empty class the way on is another class
  // (below) or an admin / HOD adding the students (EmptyClassNotice says which).
  const canAddByName = !scope.loading && !inInstitute;
  /** the class the check names has no students (known, not guessed) — or none of the teacher's classes has any */
  const emptyView = emptyClassView(rosterCounts, scope.batches, session.batch_id, sheets.length);
  const showEmptyClass = usePicker && emptyView.show;
  const noClassHasStudents = emptyView.noClassHasStudents;
  const classesWithStudents = emptyView.withStudents;
  async function switchClass(batchId: string) {
    setSwitchBusy(true);
    const { error } = await supabase.from("check_sessions").update({ batch_id: batchId }).eq("id", session!.id);
    setSwitchBusy(false);
    if (error) { toast.error(humanError(error, "Could not change the class")); return; }
    setSession(s => s && { ...s, batch_id: batchId });
    setPickAll(true);
    setPicking(true);
  }
  const rubricReady = session.rubric_status === "ready" && !!session.rubric;
  /** "building" with no scheme job on the server = left over from the old in-browser way: nothing will finish it */
  const rubricStale = session.rubric_status === "building" && !rubricBusy && !!jobs && !jobs.rubric;
  const rubricWorking = rubricBusy || (session.rubric_status === "building" && !rubricStale);

  /** What a copy that is "checking" is waiting for, in a few words (list row) and a sentence (open copy). */
  const checkingState = (s: CheckSheet): { label: string; note: string; held: boolean } => {
    const job = jobs?.copies.get(s.id);
    if (job?.state === "blocked_quota") return { label: isPlanHold(job.error) ? "Plan limit" : "Checks tomorrow", held: true,
      note: job.error || "Today's check limit is reached. This copy is checked tomorrow, on its own." };
    if (!rubricReady) return { label: "Waiting for scheme", held: false,
      note: "Waiting for the marking scheme. This copy is checked as soon as it is ready — you can close this page." };
    if (job?.state === "failed_retryable") return { label: "Retrying…", held: false,
      note: "The first try did not finish. The server is trying again — you can close this page." };
    return { label: "Checking…", held: false,
      note: "Being checked on the server. Move on to the next student, or close this page — it keeps going." };
  };

  const filters = [["all", "All", counts.total], ["todo", "To upload", counts.todo + counts.uploaded], ["done", "Checked", counts.checked]] as [Filter, string, number][];
  const stats = [
    { n: counts.total, l: "Students" },
    { n: counts.uploaded + counts.checking, l: "In progress" },
    { n: counts.checked, l: "Checked" },
    { n: counts.failed, l: "Failed" },
  ];

  const rubricWarnings = rubricReady && (!!session.rubric!.marks_mismatch || session.rubric!.questions.some(q => q.scheme_source === "estimated"));
  const keyButton = showKeyButton(keyStage, session);
  const keyUndecided = keyButton && needsKeyConfirm(session);
  const schemeNeedsAttention = !rubricReady || rubricWarnings || keyUndecided;
  const pinStatus = keyPin(session.rubric).status;
  /** "Review answer key" (rollout steps 2–4): the teacher's one-time confirm / correction of a generated key. */
  const keyPanel = keyButton ? (
    <div className={`mt-2.5 rounded-xl border p-3 ${keyUndecided ? "border-amber-300 bg-amber-50/70" : "border-gray-200"}`}>
      <p className={`flex items-start gap-1.5 text-xs font-semibold leading-5 ${keyUndecided ? "text-amber-900" : "text-gray-700"}`}>
        <KeyRound size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        {keyUndecided ? "Answer key generated — please confirm. Every copy is marked against it."
          : pinStatus === "skipped" ? "Checking with the generated answer key as it is."
          : pinStatus === "edited" ? "Answer key confirmed with your changes."
          : pinStatus === "confirmed" ? "Answer key confirmed." : "Answer key generated from the question paper."}
      </p>
      <button onClick={() => setKeyDialog({ mode: "review", ids: [] })}
        className={`ck-btn ${keyUndecided ? "ck-btn-primary" : "ck-btn-secondary"} mt-2 min-h-[42px] w-full px-3 text-[13px]`}>
        Review answer key
      </button>
    </div>
  ) : null;

  /** One line on the marking scheme, top of the side column: a green tick once it is ready. */
  const schemeStatus = session.rubric_status === "failed" && !rubricBusy ? (
    <p className="flex items-start gap-2 text-sm font-semibold leading-5 text-red-700"><AlertTriangle size={17} className="mt-px shrink-0" aria-hidden="true" /> Marking scheme failed</p>
  ) : rubricReady ? (
    <p className="flex items-start gap-2 text-sm font-semibold leading-5 text-emerald-700"><CheckCircle2 size={17} className="mt-px shrink-0" aria-hidden="true" /> {session.rubric!.total_questions} question{session.rubric!.total_questions === 1 ? "" : "s"} · marking scheme ready</p>
  ) : (
    <p className="flex items-start gap-2 text-sm font-semibold leading-5 text-gray-600" aria-live="polite">
      {rubricWorking ? <Loader2 size={17} className="mt-px shrink-0 animate-spin" aria-hidden="true" /> : <ClipboardList size={17} className="mt-px shrink-0" aria-hidden="true" />}
      {rubricWorking ? "Preparing the marking scheme in the background" : "Marking scheme not ready yet"}
    </p>
  );

  const schemeQuestions = session.rubric?.questions ?? [];
  const schemeBlocked = session.rubric?.verify_blocked;    // CHECKER_VERIFY: marks don't add up; offer "check anyway"
  const schemeCard = session.rubric_status === "failed" ? (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 sm:p-5" role="alert">
        <p className="flex items-start gap-2 text-sm leading-5 text-red-800"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span><b>{schemeBlocked ? "The marks don't add up." : "Marking scheme failed."}</b> {session.rubric_error}</span></p>
        {schemeBlocked && schemeBlocked.problems.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs leading-5 text-red-700">
            {schemeBlocked.problems.map((pr, i) => (
              <li key={i}>{pr.kind === "total"
                ? `The questions add up to ${pr.counted}, but the paper says ${pr.printed}.`
                : `Q${pr.q_no}: the paper prints ${pr.printed} marks, but its parts add up to ${pr.counted}.`}</li>
            ))}
          </ul>
        )}
        {schemeBlocked ? (
          <div className="mt-3 flex flex-col gap-2">
            <button disabled={rubricBusy} onClick={() => void acceptSchemeAnyway()} className={`ck-btn ck-btn-primary min-h-[44px] w-full px-4 text-[13px] ${rubricBusy ? "ck-btn--busy" : ""}`}>
              Check anyway
            </button>
            <button disabled={rubricBusy} onClick={retryRubric} className="ck-btn ck-btn-secondary min-h-[40px] w-full px-4 text-[13px]">
              <RotateCw size={14} className={rubricBusy ? "animate-spin" : ""} aria-hidden="true" /> Read the paper again
            </button>
            <p className="text-xs leading-5 text-red-700">If you check anyway, nothing is adjusted and every copy waits for your approval before anyone sees it.</p>
          </div>
        ) : (
          <button disabled={rubricBusy} onClick={retryRubric} className={`ck-btn ck-btn-danger mt-3 min-h-[44px] w-full px-4 text-[13px] ${rubricBusy ? "ck-btn--busy" : ""}`}>
            <RotateCw size={14} className={rubricBusy ? "animate-spin" : ""} aria-hidden="true" /> Retry
          </button>
        )}
      </div>
    ) : !rubricReady ? (
      <div className="ck-panel rounded-2xl p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-semibold leading-5 text-gray-800" aria-live="polite">
          {rubricWorking ? <Loader2 size={16} className="shrink-0 animate-spin text-gray-500" aria-hidden="true" /> : <ClipboardList size={16} className="shrink-0 text-gray-500" aria-hidden="true" />}
          {rubricWorking ? "Preparing the marking scheme…" : "Marking scheme not ready yet."}
        </p>
        {rubricWorking ? (
          <p className="mt-1.5 text-[13px] leading-5 text-gray-600">
            This runs on the server and can take a few minutes. Add students and photograph copies meanwhile — they are checked as soon as it is ready, even if you close this page.
          </p>
        ) : (
          <button onClick={retryRubric} className="ck-btn ck-btn-primary mt-3 min-h-[46px] w-full px-4 text-sm">Prepare</button>
        )}
      </div>
    ) : (
      /* Ready: the questions as a checklist (like a list of outcomes), the full points behind "Show" */
      <section className="ck-panel rounded-2xl p-4 sm:p-5" aria-labelledby="ck-scheme-title">
        <div className="flex items-center justify-between gap-2">
          <h3 id="ck-scheme-title" className="ck-eyebrow">Marking scheme</h3>
          <span className="ck-chip ck-chip--green">{countedTotal(session.rubric!)} marks</span>
        </div>
        {keyPanel}
        {session.rubric!.marks_mismatch && <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-5 text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> {session.rubric!.marks_mismatch}</p>}
        {session.source === "upload" && (!session.rubric!.stated_max_marks || session.rubric!.marks_mismatch) && (
          <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <p className="text-xs leading-5 text-amber-900">
              {session.rubric!.stated_max_marks
                ? "Fix the marks: enter the paper's total and the scheme is rebuilt to match it."
                : `The paper doesn't show its total marks, so we read it as ${countedTotal(session.rubric!)}. Is the paper out of a different total?`}
            </p>
            <div className="mt-2 flex gap-2">
              <input inputMode="decimal" value={totalFix} onChange={e => setTotalFix(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder="e.g. 35" aria-label="Total marks of the paper" className="ck-input min-h-[40px] w-24 text-sm"
                onKeyDown={e => e.key === "Enter" && fixPaperTotal()} />
              <button onClick={fixPaperTotal} disabled={rubricBusy || !(Number(totalFix) > 0)}
                className="ck-btn ck-btn-secondary min-h-[40px] flex-1 px-3 text-[13px]">Rebuild for this total</button>
            </div>
          </div>
        )}
        {schemeQuestions.some(q => q.scheme_source === "estimated") && (
          <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-5 text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> Some marks splits were auto-derived (orange) — open the scheme to check them.</p>
        )}
        {showScheme ? (
          <div id="marking-scheme-details" className="ck-reveal mt-3"><SchemeList session={session} /></div>
        ) : (
          <ul className="mt-3.5 space-y-2.5">
            {schemeQuestions.slice(0, SCHEME_PREVIEW).map(q => (
              <li key={q.q_no} className="flex items-start gap-2.5">
                <span className={`ck-tick mt-px h-5 w-5 ${q.scheme_source === "estimated" ? "ck-tick--warn" : ""}`}><Check size={12} strokeWidth={3} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1 break-words text-[13.5px] leading-6 text-gray-700">
                  <b className="font-bold text-gray-900">Q{q.q_no}</b> <MathText text={q.question_text} />
                </span>
                <span className="shrink-0 text-xs font-semibold tabular-nums leading-5 text-gray-500">{q.marks} m</span>
              </li>
            ))}
          </ul>
        )}
        <button className="ck-btn ck-btn-ghost mt-3 min-h-[40px] w-full px-3 text-[13px]" onClick={() => setShowScheme(v => !v)} aria-expanded={showScheme} aria-controls="marking-scheme-details">
          {showScheme ? "Show less" : schemeQuestions.length > SCHEME_PREVIEW ? `Show all ${schemeQuestions.length} with marking points` : "Show marking points"}
          <ChevronDown size={15} aria-hidden="true" className={`ck-rotate shrink-0 ${showScheme ? "rotate-180" : ""}`} />
        </button>
      </section>
    );

  /** Everything not on the leaderboard: no copy yet, uploaded but not sent, or failed. */
  const notChecked = sheets.filter(s => !(isChecked(s) && finalTotal(s) != null));
  /** copies whose parent link was taken back after a change (migration 70): the parent has to be sent them again */
  const resendCount = sheets.filter(s => isChecked(s) && !!resendNote(s)).length;
  /** whose copy "Add paper" opens next, if someone in the list still has none */
  const nextPaper = nextWithoutCopy();

  /** One student as a card (also used for "Not checked yet" under the leaderboard). */
  const studentRow = (s: CheckSheet) => {
    const scored = isChecked(s) && finalTotal(s) != null;
    const wait = s.status === "checking" ? checkingState(s) : null;
    const accent = s.status === "failed" ? "ck-card--fail" : wait?.held ? "ck-card--warn" : wait ? "ck-card--busy" : "";
    return (
      <li key={s.id} className="relative">
        <button onClick={() => setOpenId(s.id)} className={`ck-card ${accent} flex min-h-[70px] w-full items-center gap-3 py-3 pl-3.5 pr-14 text-left sm:pl-4 sm:pr-16`}>
          <span className="ck-num h-10 w-10 text-sm">
            {blind ? sheets.findIndex(x => x.id === s.id) + 1 : s.roll_no || (s.student_name[0] || "?").toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className={`ck-eyebrow flex items-center gap-1.5 truncate ${wait?.held ? "text-amber-700" : STATUS[s.status].tone}`}>
              {wait && !wait.held
                ? <Loader2 size={11} className="shrink-0 animate-spin" aria-hidden="true" />
                : <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${wait?.held ? "bg-amber-500" : STATUS[s.status].dot}`} />}
              {wait ? wait.label : STATUS[s.status].label}
              <span className="text-gray-400">· {s.pages.length ? `${s.pages.length} page${s.pages.length > 1 ? "s" : ""}` : "no pages"}</span>
            </span>
            <span className="mt-0.5 block truncate text-[15px] font-semibold text-gray-900" title={blind ? undefined : s.student_name}>{nameOf(s)}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-1.5">
            {scored && (
              <span className="ck-chip ck-chip--green font-bold tabular-nums"
                title={graceBreakdown(s, session?.rubric ? countedTotal(session.rubric) : null) ?? undefined}>
                {totalOutOf(s, session?.rubric ? countedTotal(session.rubric) : null)}
              </span>
            )}
          </span>
        </button>
        {/* outside the row button (a button can't hold another one) */}
        <div className="absolute right-2 top-1/2 -translate-y-1/2 sm:right-3">
          <ActionsMenu label={`Actions for ${nameOf(s)}`} actions={studentActions(s)} />
        </div>
      </li>
    );
  };

  /** Add a student by name (individual teachers) → straight to the camera. */
  const addStudentForm = (
    <div className="ck-panel ck-reveal space-y-3 rounded-2xl p-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_120px]">
        <input autoFocus value={newName} onChange={e => setNewName(e.target.value)} placeholder="Student name" aria-label="Student name"
          className="ck-input" onKeyDown={e => e.key === "Enter" && addStudent()} />
        <input value={newRoll} onChange={e => setNewRoll(e.target.value)} placeholder="Roll no" aria-label="Roll no"
          className="ck-input" onKeyDown={e => e.key === "Enter" && addStudent()} />
      </div>
      <div className="flex gap-2">
        <button onClick={() => setAdding(false)} className="ck-btn ck-btn-secondary min-h-[48px] flex-1 text-sm">Cancel</button>
        <button onClick={addStudent} disabled={!newName.trim()} className="ck-btn ck-btn-primary min-h-[48px] flex-[2] text-sm"><Camera size={16} aria-hidden="true" /> Add & open camera</button>
      </div>
    </div>
  );

  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const copies = (n: number) => n === 1 ? "1 copy" : `${n} copies`;
  const meta = [session.class_grade && `Class ${session.class_grade}`, session.subject, (session.rubric ? countedTotal(session.rubric) : session.total_marks) && `${session.rubric ? countedTotal(session.rubric) : session.total_marks} marks`].filter(Boolean).join(" · ");

  return (
    <div className="ck-view space-y-4 pb-40 sm:space-y-5 sm:pb-32 lg:pb-12">
      {dialog}
      {editDialog}
      {keyDialog && session && (
        <KeyReviewDialog session={session} versions={versions} mode={keyDialog.mode} pendingCount={keyDialog.ids.length}
          onClose={() => setKeyDialog(null)} onDecided={keyDecided} onUploadKey={keyPhoto}
          onStart={() => void enqueue(keyDialog.ids)} />
      )}
      {/* Header: breadcrumb */}
      <div className="flex items-center gap-2.5 sm:gap-3">
        <button onClick={onBack} className="ck-icon-btn h-10 w-10" aria-label="Back to your checks"><ArrowLeft size={17} /></button>
        <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
          <ol className="flex min-w-0 items-center gap-2 text-sm sm:text-[15px]">
            <li className="hidden shrink-0 sm:block">
              <button onClick={onBack} className="ck-focus rounded-md font-medium text-gray-500 hover:text-gray-900">Check copies</button>
            </li>
            <li aria-hidden="true" className="hidden text-gray-300 sm:block">/</li>
            <li aria-current="page" className="min-w-0 truncate font-bold text-gray-900" title={session.title}>{session.title}</li>
          </ol>
        </nav>
        {/* While papers are being checked the only action is "Add paper" (bottom bar) — export / delete wait. */}
        {phase !== "checking" && <>
        {/* tablets: Export here (desktop has it in the side column, phones in "⋯"). title on a wrapper: disabled
            buttons get no hover tooltip in some browsers */}
        <span title={hasResults ? "Download results as Excel" : "Check at least one copy first"} className="hidden shrink-0 sm:block lg:hidden">
          <button onClick={exportResults} disabled={!hasResults} aria-label="Export Results"
            className="ck-btn ck-btn-secondary min-h-[42px] min-w-[42px] px-3.5 text-[13px]"><Download size={15} aria-hidden="true" /><span className="hidden sm:inline">Export Results</span></button>
        </span>
        {/* rename / retry / delete → behind "⋯" (phones: Export too — the header button is hidden there) */}
        <ActionsMenu label="More actions" actions={[
          { label: "Rename check", icon: Pencil, onSelect: () => void renameSession() },
          // desktop has its own button in the side column
          retryable.length > 0 && { label: `Retry ${retryable.length} failed`, icon: RotateCw, onSelect: () => void enqueue(retryable.map(s => s.id)), className: "lg:hidden" },
          { label: hasResults ? "Export Results" : "Export Results (check a copy first)", icon: Download, disabled: !hasResults,
            onSelect: () => void exportResults(), className: "sm:hidden" },
          session.report_level === "simple" && hasResults && { label: "Upgrade to Advanced", icon: Sparkles, onSelect: () => void handleUpgrade() },
          { label: "Delete check", icon: Trash2, danger: true, onSelect: () => void deleteSession() },
        ]} />
        </>}
      </div>

      {phase === "checking" ? (
        /* ── Papers are being checked: only the waiting message, and "Add paper" (bottom bar) as the one action ── */
        <div className="mx-auto w-full max-w-xl space-y-3">
          <section className="ck-panel flex flex-col items-center rounded-3xl px-5 py-10 text-center sm:px-8 sm:py-14" role="status" aria-live="polite">
            <span aria-hidden="true" className="ck-num h-14 w-14 text-gray-800">
              <Loader2 size={26} className="animate-spin" />
            </span>
            <h3 className="mt-4 text-lg font-extrabold tracking-tight text-gray-900 sm:text-xl">
              {rubricReady ? "The papers are being checked…" : "Preparing the marking scheme…"}
            </h3>
            <p className="mt-1.5 max-w-sm text-sm leading-6 text-gray-600">
              {rubricReady
                ? <><span className="font-bold tabular-nums text-gray-900">{scored} of {scored + waiting}</span> checked. The leaderboard with scores shows up here when all are done.</>
                : <><span className="font-bold tabular-nums text-gray-900">{copies(waiting)}</span> will be checked as soon as it is ready.</>}
            </p>
            <div className="ck-bar ck-bar--ink mt-5 h-2 w-full max-w-xs" aria-hidden="true">
              <span style={{ "--p": scored / (scored + waiting) } as React.CSSProperties} />
            </div>
            {failedCount > 0 && (
              <p className="mt-4 flex items-start gap-1.5 text-left text-xs font-semibold leading-5 text-red-700">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> {failedCount} {failedCount > 1 ? "papers" : "paper"} could not be checked. You can retry once this finishes.
              </p>
            )}
            {quotaHeld > 0 && (
              <p className="mt-4 flex items-start gap-1.5 text-left text-xs font-semibold leading-5 text-amber-800">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> {planHold ? `${copies(quotaHeld)} waiting. ${planHold.error}` : `Today's check limit is reached: ${copies(quotaHeld)} will be checked tomorrow, on their own.`}
              </p>
            )}
            <p className="mt-4 text-xs font-medium text-gray-500">You can close this page — checking continues on the server. Come back any time for the scores.</p>
          </section>
          {adding && addStudentForm}
        </div>
      ) : (
        <>
      {/* Phones: one column in this order — context, leaderboard / class list + "Add student", scheme status,
          a scheme that needs the teacher, progress, settings. Desktop: the same left column (leaderboard before the
          scheme), actions / progress / scheme on the right. The column wrappers are display:contents on phones so
          `order` can interleave their children. */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6">
        <div className="contents lg:block lg:min-w-0 lg:space-y-4">
          {/* What is being checked */}
          <section className="ck-panel order-1 rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4">
            <div className="flex items-start gap-3">
              <Sparkles size={18} className="mt-[3px] shrink-0 text-gray-900" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2">
                  <h2 className="min-w-0 flex-1 break-words text-[15px] font-semibold leading-6 text-gray-900 sm:text-base">
                    {session.title}{meta && <span className="font-normal text-gray-600"> · {meta}</span>}
                  </h2>
                  <button onClick={() => void renameSession()} className="ck-icon-btn -my-1 h-8 w-8 shrink-0" aria-label="Rename check" title="Rename check">
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <span className="ck-chip ck-chip--file"><FileText size={14} className="shrink-0 text-red-500" aria-hidden="true" />
                    {session.source === "test" ? "Paper from Test History" : `Question paper · ${plural(session.qp_paths.length, "photo")}`}
                  </span>
                  {session.key_paths.length > 0 && (
                    <span className="ck-chip ck-chip--file"><KeyRound size={14} className="shrink-0 text-amber-600" aria-hidden="true" />Answer key · {plural(session.key_paths.length, "photo")}</span>
                  )}
                  <span className="ck-chip ck-chip--file hidden sm:inline-flex"><Gauge size={14} className="shrink-0 text-gray-500" aria-hidden="true" />{STRICTNESS_LABEL[session.strictness]} checking</span>
                  {session.report_level === "advanced" && (
                    <span className="ck-chip ck-chip--file"><Sparkles size={14} className="shrink-0 text-indigo-500" aria-hidden="true" />Advanced</span>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Class list — replaced by the leaderboard once papers are checked; comes before the marking scheme */}
          <div className="order-2 min-w-0 space-y-3">
            {phase === "results" ? (
              <>
                {isTest(session) && user && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3">
                    <span className="text-xs font-semibold text-emerald-900">
                      {blind ? "Turn off Hide student names to share results." : "Score & checked answer sheet (PDF)"}
                      {!blind && resendCount > 0 && (
                        <span className="mt-0.5 block font-bold text-amber-800">
                          {resendCount === 1 ? "1 copy changed" : `${resendCount} copies changed`} after it was sent. Send again.
                        </span>
                      )}
                    </span>
                    <button type="button" disabled={blind} onClick={() => setShowParents(true)}
                      className="ck-btn ck-btn-success min-h-11 w-full px-4 text-sm sm:w-auto">
                      <MessageCircle size={16} aria-hidden="true" /> Send to parents
                    </button>
                  </div>
                )}
                <CheckLeaderboard sheets={sheets} paperMax={session?.rubric ? countedTotal(session.rubric) : null} nameOf={nameOf} onOpen={setOpenId} actions={studentActions} checkBatchId={session.batch_id}
                  shareTitle={session.title} shareMeta={[session.class_grade && `Class ${session.class_grade}`, session.subject].filter(Boolean).join(" · ")} />
                {notChecked.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="ck-eyebrow px-1 pt-1">Not checked yet · {notChecked.length}</h3>
                    <ul className="space-y-2">{notChecked.map(studentRow)}</ul>
                  </div>
                )}
              </>
            ) : (
              <>
                {/* Filters */}
                <div className="ck-seg ck-seg--light" role="group" aria-label="Filter students"
                  style={{ "--n": filters.length, "--i": Math.max(0, filters.findIndex(([k]) => k === filter)) } as React.CSSProperties}>
                  <span className="ck-seg-ind" aria-hidden="true" />
                  {filters.map(([k, l, n]) => (
                    <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k}
                      className="ck-seg-btn min-h-[52px] flex-col gap-1 px-1 text-[11.5px] leading-none sm:min-h-[42px] sm:flex-row sm:gap-1.5 sm:text-[13px]">
                      <span className="truncate">{l}</span><span className="ck-count">{n}</span>
                    </button>
                  ))}
                </div>

                {/* Students */}
                {visible.length === 0 ? (
                  <p className="ck-panel rounded-2xl px-6 py-10 text-center text-sm leading-6 text-gray-600">
                    {sheets.length === 0 ? (noClassAssigned ? "No students yet." : "Add your students below, then photograph each copy.") : "Nobody here."}
                  </p>
                ) : (
                  <ul className="space-y-2">{visible.map(studentRow)}</ul>
                )}
              </>
            )}

            {/* Add students — institute teachers pick from their own classes */}
            {noClassAssigned && (
              <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-5 text-amber-900">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> No class is assigned to you yet. Ask your admin to assign one.
              </div>
            )}
            {showEmptyClass && (
              <div className="space-y-2">
                <EmptyClassNotice batchName={scope.batches.find(b => b.id === session.batch_id)?.name ?? null}
                  canManageStudents={scope.canManageStudents} otherClasses={classesWithStudents.length}
                  noClassHasStudents={noClassHasStudents} />
                {classesWithStudents.length > 0 && (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <label htmlFor="switch-class" className="sr-only">Class with students</label>
                    <select id="switch-class" value={switchTo} onChange={e => setSwitchTo(e.target.value)} className="ck-input min-w-0 flex-1">
                      {classesWithStudents.map(b => <option key={b.id} value={b.id}>{b.name} · {rosterCounts?.get(b.id)} students</option>)}
                    </select>
                    <button onClick={() => void switchClass(switchTo || classesWithStudents[0].id)} disabled={switchBusy}
                      className="ck-btn ck-btn-primary min-h-[48px] rounded-xl px-4 text-sm">Use this class</button>
                  </div>
                )}
              </div>
            )}
            {usePicker && (
              <button onClick={() => setPicking(true)} className="ck-btn ck-btn-dashed min-h-[54px] w-full text-sm">
                <UserPlus size={17} aria-hidden="true" /> Add students from your class
              </button>
            )}

            {/* Add student by name — only individual teachers (no institute); institute teachers use their classes */}
            {scope.loading || inInstitute ? null : adding ? addStudentForm : (
              <button onClick={() => setAdding(true)} className="ck-btn ck-btn-dashed min-h-[54px] w-full text-sm">
                <UserPlus size={17} aria-hidden="true" /> Add student
              </button>
            )}
          </div>

          {/* Marking scheme that needs the teacher (failed / being prepared / estimated marks): under the list */}
          {schemeNeedsAttention && <div className="order-4">{schemeCard}</div>}
        </div>

        {/* Side column */}
        <div className="contents lg:block lg:min-w-0 lg:space-y-4">
          {/* Status + main actions (actions: desktop only — phones use the bottom bar and "⋯") */}
          <div className="order-3 space-y-3">
            <div className="px-1">{schemeStatus}</div>
            {stale.size > 0 && (
              <div role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5">
                <p className="flex items-start gap-2 text-[13px] font-semibold leading-5 text-amber-900">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>The answer key changed after {stale.size} cop{stale.size === 1 ? "y was" : "ies were"} checked
                    (changed: Q{[...new Set([...stale.values()].flat())].join(", Q")}). Their marks are from the old key.</span>
                </p>
                <button disabled={recheckBusy} onClick={() => void recheckStale()}
                  className={`ck-btn ck-btn-primary mt-2.5 min-h-[44px] w-full px-3 text-[13px] ${recheckBusy ? "ck-btn--busy" : ""}`}>
                  <RotateCw size={14} className={recheckBusy ? "animate-spin" : ""} aria-hidden="true" /> Re-check affected copies
                </button>
              </div>
            )}
            <div className="hidden flex-col gap-2 lg:flex">
              {counts.uploaded > 0 ? (
                <button onClick={() => startChecks(sheets.filter(s => s.status === "uploaded").map(s => s.id))}
                  className="ck-btn ck-btn-primary min-h-[50px] w-full px-4 text-[15px]">
                  <ScanSearch size={17} aria-hidden="true" /> Check {counts.uploaded} uploaded
                </button>
              ) : canAddPaper && !noClassAssigned ? (
                <button onClick={addPaper} className="ck-btn ck-btn-primary min-h-[50px] w-full px-4 text-[15px]">
                  <Camera size={17} aria-hidden="true" />
                  <span className="min-w-0 truncate">Add paper{nextPaper && <span className="font-semibold opacity-75"> · {nameOf(nextPaper)}</span>}</span>
                </button>
              ) : null}
              {counts.uploaded > 0 && !rubricReady && (
                <p className="px-1 text-xs font-medium text-gray-600">Copies sent now wait for the marking scheme and are checked as soon as it is ready.</p>
              )}
              {retryable.length > 0 && (
                <button onClick={() => void enqueue(retryable.map(s => s.id))} className="ck-btn ck-btn-secondary min-h-[48px] w-full px-4 text-sm">
                  <RotateCw size={16} aria-hidden="true" /> Retry {retryable.length} failed
                </button>
              )}
              <span title={hasResults ? "Download results as Excel" : "Check at least one copy first"} className="block">
                <button onClick={exportResults} disabled={!hasResults} className="ck-btn ck-btn-secondary min-h-[48px] w-full px-4 text-sm">
                  <Download size={16} aria-hidden="true" /> Export results
                </button>
              </span>
              {session.report_level === "simple" && hasResults && (
                <button onClick={handleUpgrade} className="ck-btn ck-btn-secondary min-h-[48px] w-full px-4 text-sm">
                  <Sparkles size={16} aria-hidden="true" /> Upgrade to Advanced
                </button>
              )}
            </div>
          </div>
          {/* Progress: under the actions on desktop, under the class list on phones (so the list stays near the top) */}
          <div className="order-5">
            <CheckSteps step={currentStep(rubricReady || rubricWorking, sheets)}>
              <div className="mt-3 grid grid-cols-4 gap-1.5">
                {stats.map(x => (
                  <div key={x.l} className="ck-tint rounded-xl px-1 py-2 text-center">
                    <p className="text-lg font-extrabold tabular-nums leading-tight text-gray-900">{x.n}</p>
                    <p className="mt-0.5 text-[10.5px] font-semibold leading-tight text-gray-600">{x.l}</p>
                  </div>
                ))}
              </div>
            </CheckSteps>
          </div>

          <div className="order-6 space-y-4">
            {!schemeNeedsAttention && schemeCard}
            {/* Where the leaderboard will be: a waiting note until the first papers are checked */}
            {phase === "setup" && (
              <div className="ck-panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
                <span aria-hidden="true" className="ck-num h-9 w-9 text-gray-500"><Trophy size={17} /></span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-gray-900">Leaderboard</span>
                  <span className="block text-xs leading-5 text-gray-600">Waiting for checked papers. Scores show up here once checking is done.</span>
                </span>
              </div>
            )}
            {/* Class analytics — once at least 2 copies are checked */}
            {counts.checked >= 2 && (
              <div className="ck-panel rounded-2xl p-2">
                <button className="ck-btn ck-btn-ghost w-full justify-between gap-3 px-3 py-2.5 text-left" onClick={() => setShowAnalytics(v => !v)} aria-expanded={showAnalytics} aria-controls="class-analytics-details">
                  <span className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className="ck-num h-9 w-9 text-gray-700"><BarChart3 size={17} /></span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-gray-900">Class analytics</span>
                      <span className="block text-xs font-medium text-gray-600">{counts.checked} checked</span>
                    </span>
                  </span>
                  <ChevronDown size={17} aria-hidden="true" className={`ck-rotate shrink-0 text-gray-500 ${showAnalytics ? "rotate-180" : ""}`} />
                </button>
                {showAnalytics && <div id="class-analytics-details" className="ck-reveal px-3 pb-3"><CheckSessionAnalytics session={session} sheets={sheets} nameOf={nameOf} onOpen={setOpenId} /></div>}
              </div>
            )}

            {/* Blind grading */}
            <label className="ck-panel flex min-h-[72px] cursor-pointer items-center justify-between gap-4 rounded-2xl px-4 py-3.5">
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-bold text-gray-900"><EyeOff size={15} className="shrink-0 text-gray-500" aria-hidden="true" /> Hide student names</span>
                <span className="mt-0.5 block text-xs leading-5 text-gray-600">Shows "Student 1, 2…" here only — names stay saved and appear in the Excel export.</span>
              </span>
              <input type="checkbox" role="switch" checked={blind} onChange={toggleBlind} className="ck-switch" aria-label="Hide student names" />
            </label>
          </div>
        </div>
      </div>

      {/* Phones / tablets: sticky actions (desktop has them in the side column) */}
      {(counts.uploaded > 0 || retryable.length > 0) && (
        <div className="fixed inset-x-0 bottom-0 z-40 sm:px-4 sm:pb-4 md:px-8 lg:hidden">
          <div className="mx-auto flex max-w-[1216px] justify-end">
          <div className="ck-dock ck-dock--float ck-blur flex w-full flex-col gap-2 p-3 sm:w-auto sm:max-w-full sm:flex-row sm:items-center sm:p-2.5"
            style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
            {counts.uploaded > 0 && !rubricReady && (
              <p className="text-center text-xs font-medium text-gray-600 sm:max-w-[18rem] sm:pl-3 sm:text-left sm:text-[13px]">They wait for the marking scheme, then get checked.</p>
            )}
            <div className="flex gap-2">
              {counts.uploaded > 0 && (
                <button onClick={() => startChecks(sheets.filter(s => s.status === "uploaded").map(s => s.id))}
                  className="ck-btn ck-btn-primary min-h-[52px] flex-1 whitespace-nowrap px-3 text-sm sm:min-w-[220px] sm:px-5">
                  <ScanSearch size={16} aria-hidden="true" /> Check {counts.uploaded} uploaded
                </button>
              )}
              {retryable.length > 0 && (
                <button onClick={() => void enqueue(retryable.map(s => s.id))} className="ck-btn ck-btn-secondary min-h-[52px] flex-1 whitespace-nowrap px-3 text-sm sm:min-w-[200px] sm:px-5">
                  <RotateCw size={16} aria-hidden="true" /> Retry {retryable.length} failed
                </button>
              )}
            </div>
          </div>
          </div>
        </div>
      )}
        </>
      )}

      {/* While papers are being checked, "Add paper" is the only action: full-width bar on phones, floating island on larger screens */}
      {phase === "checking" && canAddPaper && !adding && (
        <div className="fixed inset-x-0 bottom-0 z-40 sm:px-4 sm:pb-4 md:px-8">
          <div className="mx-auto flex max-w-[1216px] justify-center">
            <div className="ck-dock ck-dock--float ck-blur flex w-full p-3 sm:w-auto sm:p-2.5" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
              <button onClick={addPaper} className="ck-btn ck-btn-primary min-h-[54px] w-full rounded-2xl px-6 text-[15px] sm:min-w-[300px] sm:max-w-[440px]">
                <Plus size={19} strokeWidth={2.5} aria-hidden="true" />
                <span className="min-w-0 truncate">Add paper{nextPaper && <span className="font-semibold opacity-75"> · {nameOf(nextPaper)}</span>}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showParents && !blind && user && isTest(session) && (
        <ParentCopiesDialog session={session} sheets={sheets} teacherId={user.id} allowManual={canAddByName}
          memory={parentProgress.current} onClose={() => setShowParents(false)} stale={stale}
          onResent={id => setSheets(prev => prev.map(x => x.id === id ? { ...x, parent_link_revoked_at: null, parent_link_revoked_reason: null } : x))} />
      )}

      {picking && (
        <StudentPicker
          session={session}
          existing={sheets}
          preselectAll={pickAll}
          onClose={() => { setPicking(false); setPickAll(false); }}
          onAdded={(rows, batchId) => {
            setSheets(prev => [...prev, ...rows]);
            setSession(s => s && { ...s, batch_id: classToRecord(s.batch_id, sheets.length, batchId) ?? s.batch_id });
            setPicking(false);
            setPickAll(false);
            toast.success(`${rows.length} student${rows.length > 1 ? "s" : ""} added`);
          }}
        />
      )}

      {open && user && (
        <StudentCopy
          key={open.id}
          sheet={open}
          displayName={nameOf(open)}
          blind={blind}
          session={session}
          userId={user.id}
          checkingNote={open.status === "checking" ? checkingState(open).note : ""}
          position={`${openIndex + 1} / ${sheets.length}`}
          onClose={() => setOpenId(null)}
          onPrev={openIndex > 0 ? () => setOpenId(sheets[openIndex - 1].id) : undefined}
          onNext={openIndex < sheets.length - 1 ? () => setOpenId(sheets[openIndex + 1].id) : undefined}
          onNextCopy={nextCopy ? () => setOpenId(nextCopy.id)
            : canAddByName ? () => { setOpenId(null); setAdding(true); } : undefined}
          nextIsNew={!nextCopy && canAddByName}
          onChange={fields => patchSheet(open.id, fields)}
          onCheck={() => void enqueue([open.id])}
          onEdit={() => void editStudent(open)}
          onRecheck={() => void recheckStudent(open)}
          onGrace={() => void giveGrace(open)}
          onApprove={() => void approveCopy(open)}
          onGiveToClass={LENIENCY_ENABLED ? ((qNo, given) => void giveQuestionToClass(qNo, given)) : undefined}
          givenToClass={givenToClass}
          onOverride={TEACHER_EDIT_ENABLED
            ? ((qNo, marks, note) => editMarks(open.id, qNo, marks, note))
            : undefined}
          onDownload={downloadChecked}
          downloading={downloading}
          onRemove={() => void removeStudent(open)}
        />
      )}
    </div>
  );
}

/* ── Read-only marking scheme ── */
/* ── Advanced details: per-question model answer + personal fixes ── */
function AdvancedDetails({ questions, solutions, advice }: {
  questions: GradedQuestion[]; solutions: Solutions | null; advice: Advice | null;
}) {
  const [open, setOpen] = useState(false);
  const hasContent = questions.some(q => {
    const keys = q.has_subparts ? q.subpart_grades.map(s => s.sub_id) : [q.q_no];
    return keys.some(k =>
      (solutions?.by_leaf[k]?.solution) || (advice?.by_leaf[k]?.fixes?.length) || (advice?.by_leaf[k]?.encouragement));
  });
  if (!hasContent) return null;

  return (
    <div className="ck-panel overflow-hidden rounded-2xl">
      <button className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        <Sparkles size={15} className="shrink-0 text-indigo-500" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm font-bold text-gray-900">Model answers & personal fixes</span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-gray-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="space-y-1 border-t border-gray-100 px-3 py-3 sm:px-4">
          {questions.map(q => (
            <QuestionAdvice
              key={q.q_no}
              qNo={q.q_no}
              subIds={q.has_subparts ? q.subpart_grades.map(s => s.sub_id) : undefined}
              solutions={solutions}
              advice={advice}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SchemeList({ session }: { session: CheckSession }) {
  return (
    <div className="mt-1 max-h-96 space-y-2 overflow-y-auto overscroll-contain pr-1">
      {session.rubric!.questions.map(q => {
        const pts = q.subparts.length ? q.subparts.flatMap(s => s.points.map(p => ({ ...p, sub: s.sub_id }))) : q.points.map(p => ({ ...p, sub: "" }));
        return (
          <div key={q.q_no} className="ck-tint rounded-xl px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold text-gray-900">Q{q.q_no}</span>
              <span className="text-[11px] font-semibold text-gray-600">{q.marks} marks</span>
              {q.scheme_source === "estimated" && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">estimated</span>}
              {q.or_group && <span className="rounded-full bg-gray-200 px-1.5 py-0.5 text-[10px] font-bold text-gray-700">OR</span>}
            </div>
            <p className="mt-1 break-words text-sm leading-6"><MathText text={q.question_text} /></p>
            <ul className="mt-1.5 space-y-1">
              {pts.map(p => (
                <li key={p.id} className="flex gap-2 text-xs leading-5 text-gray-700">
                  <span className="w-6 shrink-0 font-extrabold tabular-nums text-gray-900">{p.marks}</span>
                  <span className="min-w-0">{p.sub && <b>{p.sub}: </b>}<MathText text={p.expected || p.text} /></span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/* ── One student's copy: camera → pages → check → review → approve ── */
function StudentCopy({ sheet, displayName, blind, session, userId, checkingNote, position, onClose, onPrev, onNext, onNextCopy, nextIsNew, onChange, onCheck, onEdit, onRecheck, onGrace, onApprove, onRemove, onGiveToClass, givenToClass, onOverride, onDownload, downloading }: {
  sheet: CheckSheet; displayName: string; blind: boolean; session: CheckSession; userId: string;
  /** while "checking": what the copy waits for (scheme / server / daily limit) */
  checkingNote: string;
  position: string;
  onClose: () => void; onPrev?: () => void; onNext?: () => void;
  /** after "Done": the next student who has no copy yet, or the "add student" form (nextIsNew);
   *  none → back to the class screen */
  onNextCopy?: () => void;
  nextIsNew?: boolean;
  onChange: (f: Partial<CheckSheet>) => void; onCheck: () => void;
  /** student actions — the dialogs (confirm / edit) live in the class view */
  onEdit: () => void; onRecheck: () => void; onGrace: () => void; onApprove: () => void; onRemove: () => void;
  /** Give one question to the whole class, or take it back (migration 56). Absent when the flag is off. */
  onGiveToClass?: (qNo: string, given: boolean) => void;
  givenToClass?: Set<string>;
  /** Set this copy's marks question by question (CHECKER_TEACHER_EDIT). Absent when the flag is off. */
  onOverride?: OverrideFn;
  onDownload: (s: CheckSheet, kind: PdfKind, urls: Record<string, string>) => void;
  downloading: Set<string>;
}) {
  const cam = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  /** this copy's page list: every "add pages" call adds to it, through one writer (see addSheetPages.ts) */
  const pageList = useMemo(() => createSheetPageList(
    sheet.pages,
    async pages => {
      // a new page on a checked copy: its score no longer fits it → "uploaded", Done checks it again
      const { error } = await supabase.from("check_sheets")
        .update({ pages, status: "uploaded" satisfies SheetStatus, updated_at: new Date().toISOString() }).eq("id", sheet.id);
      if (error) throw error;
    },
    pages => onChangeRef.current({ pages, status: "uploaded" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [sheet.id]);
  useEffect(() => { pageList.adopt(sheet.pages); }, [pageList, sheet.pages]);
  /** blob: URLs made for the pages just added; released when the copy is closed */
  const localUrls = useRef<string[]>([]);
  useEffect(() => () => { localUrls.current.forEach(u => URL.revokeObjectURL(u)); localUrls.current = []; }, []);
  /** a PDF over 15 MB being compressed in the browser before its upload */
  const [compressing, setCompressing] = useState<{ page: number; pages: number } | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  // Phone Back closes the full-screen page viewer first.
  useBackToClose(!!viewer, () => setViewer(null), "ck-viewer");

  useEffect(() => {
    const missing = sheet.pages.filter(p => !urls[p] && !p.endsWith(".pdf"));
    if (missing.length) signedUrls(missing).then(u => setUrls(prev => ({ ...prev, ...u })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet.pages]);

  const locked = sheet.status === "checking";
  const imagePages = sheet.pages.filter(p => !p.endsWith(".pdf") && urls[p]);
  const viewerIndex = viewer ? imagePages.indexOf(viewer) : -1;

  async function addPages(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const room = MAX_PAGES - pageList.size();
    if (room <= 0) return toast.error(`Max ${MAX_PAGES} pages per copy.`);
    const batch = files.slice(0, room);
    setUploading(n => n + batch.length);
    // Pages are prepared and uploaded a few at a time (addSheetPages) into this copy's one page list, which is saved
    // in as few writes as possible and keeps the order the files were picked in, even when the teacher photographs
    // the next page while the last one is still uploading.
    await addSheetPages({ files: batch, userId, sessionId: session.id, sheetId: sheet.id }, {
      onPdf: ev => {
        if (ev.kind === "progress") return setCompressing({ page: ev.page, pages: ev.pages });
        setCompressing(null);
        toast.success(compressedText(ev));
      },
      onFile: (_i, result) => {
        setCompressing(null);
        setUploading(n => n - 1);
        // the page shows from the small JPEG that was uploaded, not from the 5 MB photo it came from
        if (result.ok && result.prepared.type.startsWith("image/")) {
          const local = URL.createObjectURL(result.prepared.blob);
          localUrls.current.push(local);
          setUrls(prev => ({ ...prev, [result.path]: local }));
        }
      },
      onFileError: err => toast.error(humanError(err, "Upload failed")),
      onSaveError: err => toast.error(`The pages uploaded but could not be saved: ${humanError(err, "try again")}`),
    }, { uploadPages }, pageList);
  }

  async function removePage(path: string) {
    const pages = sheet.pages.filter(p => p !== path);
    const status: SheetStatus = pages.length ? "uploaded" : "pending";   // pages changed: check again with Done
    const { error } = await supabase.from("check_sheets").update({ pages, status }).eq("id", sheet.id);
    if (error) return toast.error(humanError(error));
    removeFiles([path]).catch(() => {});
    pageList.forget(path);
    onChange({ pages, status });
  }

  /** Queues this copy on the server (it waits there for the marking scheme if needed) and moves on. */
  function doneAndNext() {
    if (!sheet.pages.length) return toast.error("Take at least one photo of the copy.");
    onCheck();
    if (onNextCopy) onNextCopy(); else onClose();
  }


  const r = sheet.ai_result;
  const pageCount = sheet.pages.length;
  /** checked = final (no approval step) */
  const done = isChecked(sheet) && !!r;
  const maxMarks = (session.rubric ? countedTotal(session.rubric) : null) ?? (Number(sheet.max_marks ?? r?.max_marks ?? 0) || null);
  /** teacher only: "19 + 2 grace = 21" under the headline total */
  const grace = graceBreakdown(sheet, maxMarks);
  const pct = percentOf(sheet, maxMarks);
  const sessionSolutions = (session.solutions as unknown as Solutions | null) ?? null;
  const sheetAdvice = (sheet.advice as unknown as Advice | null) ?? null;

  // Keyboard: Esc closes the page viewer, then the copy; ← / → turn pages in the viewer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="alertdialog"]')) return;   // a confirm dialog handles its own keys
      // typing in marks / feedback / a question's note: Esc must not throw away unsaved edits
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (viewer) {
        if (e.key === "Escape") setViewer(null);
        else if (e.key === "ArrowLeft" && viewerIndex > 0) setViewer(imagePages[viewerIndex - 1]);
        else if (e.key === "ArrowRight" && viewerIndex < imagePages.length - 1) setViewer(imagePages[viewerIndex + 1]);
        return;
      }
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewer, viewerIndex, imagePages, onClose]);

  return (
    <>
    {/* Portal to <body>: inside the page, the sticky page header (z-50) sat on top of this sheet's top bar. */}
    {createPortal(
    <div className="ck-overlay ck-blur fixed inset-0 z-[60] flex font-halenoir text-[#1B1B1B] sm:items-center sm:justify-center sm:p-4" onClick={onClose}>
      {/* Phone: one scrolling column. Desktop (md+): scan on the left (40%), AI result on the right (60%), each scrolls on its own. */}
      <div role="dialog" aria-modal="true" aria-label={`${displayName} — copy`}
        className="ck-sheet flex h-full w-full flex-col overflow-y-auto overscroll-contain bg-[#F5F6F8] sm:h-auto sm:max-h-[92vh] sm:max-w-xl sm:rounded-3xl sm:shadow-[0_40px_80px_-30px_rgba(10,14,23,0.6)] md:flex md:h-[92vh] md:max-h-none md:max-w-6xl md:flex-col md:overflow-hidden"
        onClick={e => e.stopPropagation()}>
        {/* Top bar */}
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-gray-200/80 bg-white/95 px-3 py-2.5 sm:px-4"
          style={{ paddingTop: "max(10px, env(safe-area-inset-top))" }}>
          <button onClick={onClose} className="ck-icon-btn h-11 w-11" aria-label="Close"><X size={18} /></button>
          {/* tap the name to edit it (and the roll no) */}
          <button type="button" onClick={onEdit} className="ck-focus group min-w-0 flex-1 rounded-xl px-1 py-0.5 text-center" aria-label={`Edit name and roll no of ${displayName}`}>
            <span className="flex items-center justify-center gap-1.5">
              <span className="truncate text-[15px] font-extrabold text-gray-900">{displayName}</span>
              <Pencil size={12} aria-hidden="true" className="shrink-0 text-gray-400 group-hover:text-gray-700" />
            </span>
            <span className="block text-xs font-medium text-gray-600">{sheet.roll_no && !blind ? `Roll ${sheet.roll_no} · ` : ""}{position}</span>
          </button>
          <button disabled={!onPrev} onClick={onPrev} className="ck-icon-btn h-11 w-11" aria-label="Previous student"><ChevronLeft size={18} /></button>
          <button disabled={!onNext} onClick={onNext} className="ck-icon-btn h-11 w-11" aria-label="Next student"><ChevronRight size={18} /></button>
        </div>

        <div className="flex-1 md:grid md:min-h-0 md:grid-cols-[2fr_3fr]">
        {/* Left: the scanned copy (+ its own lightbox on desktop) */}
        <div className="relative md:min-h-0 md:border-r md:border-gray-200">
        <div className="p-4 pb-0 sm:p-5 sm:pb-0 md:h-full md:overflow-y-auto md:overscroll-contain md:pb-5">
          {/* Pages */}
          <div>
            <div className="mb-2.5 flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-gray-900">Copy</h3>
              <p className="text-xs font-medium text-gray-600" aria-live="polite">
                {pageCount} page{pageCount === 1 ? "" : "s"}
                {compressing ? ` · compressing PDF, page ${compressing.page}/${compressing.pages}…` : uploading > 0 && ` · uploading ${uploading}…`}
              </p>
            </div>
            {(pageCount > 0 || uploading > 0) && (
              <div className="grid grid-cols-3 gap-2.5 md:grid-cols-2">
                {sheet.pages.map((p, i) => (
                  <div key={p} className="relative aspect-[3/4] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
                    {p.endsWith(".pdf")
                      ? <div className="flex h-full flex-col items-center justify-center gap-1 text-gray-500"><FileText size={30} aria-hidden="true" /><span className="text-[11px] font-bold">PDF</span></div>
                      : urls[p] ? (
                        <button type="button" onClick={() => setViewer(p)} className="ck-focus block h-full w-full cursor-zoom-in" aria-label={`Open page ${i + 1}`}>
                          <img src={urls[p]} alt={`Page ${i + 1}`} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                        </button>
                      )
                      : <div className="ck-skel h-full w-full rounded-none" aria-label="Loading page" />}
                    <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-extrabold text-white">{i + 1}</span>
                    {!locked && (
                      <button onClick={() => removePage(p)} className="ck-focus absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80" aria-label={`Remove page ${i + 1}`}><X size={14} /></button>
                    )}
                  </div>
                ))}
                {Array.from({ length: uploading }, (_, i) => (
                  <div key={`up-${i}`} className="ck-skel flex aspect-[3/4] items-center justify-center rounded-xl" aria-hidden="true">
                    <Loader2 size={18} className="animate-spin text-gray-400" />
                  </div>
                ))}
              </div>
            )}
            {pageCount === 0 && (
              <p className="mb-3 rounded-xl border border-dashed border-gray-300 bg-white/70 px-3 py-3 text-xs leading-5 text-gray-600">
                Photograph each page of the copy, or upload a scanned PDF (all pages in one file is fine; a PDF over 15 MB is compressed automatically).
              </p>
            )}
            {pageCount < MAX_PAGES && !locked && (
              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <button onClick={() => cam.current?.click()}
                  className="ck-btn ck-tile-dark min-h-[112px] flex-col gap-1.5 rounded-2xl px-2 py-4 text-xs">
                  <Camera size={26} aria-hidden="true" />
                  <span>{pageCount ? "Take next page" : "Take photo"}</span>
                </button>
                <button onClick={() => pick.current?.click()}
                  className="ck-btn ck-btn-secondary min-h-[112px] flex-col gap-1.5 rounded-2xl px-2 py-4 text-xs">
                  <FileUp size={26} aria-hidden="true" />
                  <span>Upload PDF / images</span>
                </button>
              </div>
            )}
            <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={addPages} />
            <input ref={pick} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={addPages} />
          </div>
        </div>

          {/* Page viewer: full screen on phones, inside the left panel on desktop (the result stays visible) */}
          {viewer && urls[viewer] && (
            <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black md:absolute md:z-20 md:bg-black/90"
              role="dialog" aria-label={`Page ${viewerIndex + 1} of ${imagePages.length}`}
              onClick={e => { e.stopPropagation(); setViewer(null); }}>
              <img src={urls[viewer]} alt="Page" className="max-h-full max-w-full object-contain" />
              <div className="absolute inset-x-3 top-3 flex items-center justify-between" style={{ top: "max(12px, env(safe-area-inset-top))" }} onClick={e => e.stopPropagation()}>
                <span className="rounded-full bg-black/60 px-3 py-1.5 text-xs font-bold text-white">
                  Page {viewerIndex + 1} / {imagePages.length}
                </span>
                <button onClick={() => setViewer(null)} className="ck-focus flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80" aria-label="Close"><X size={18} /></button>
              </div>
              {viewerIndex > 0 && (
                <button onClick={e => { e.stopPropagation(); setViewer(imagePages[viewerIndex - 1]); }}
                  className="ck-focus absolute left-3 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80" aria-label="Previous page"><ChevronLeft size={22} /></button>
              )}
              {viewerIndex < imagePages.length - 1 && (
                <button onClick={e => { e.stopPropagation(); setViewer(imagePages[viewerIndex + 1]); }}
                  className="ck-focus absolute right-3 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80" aria-label="Next page"><ChevronRight size={22} /></button>
              )}
            </div>
          )}
        </div>

        {/* Right: AI result, grace marks */}
        <div className="space-y-4 p-4 pb-32 sm:p-5 sm:pb-32 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:pb-6">
          {/* Status / result */}
          {sheet.status === "checking" && (
            <div className="flex items-center gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-5 text-sky-900" role="status">
              <Loader2 size={20} className="shrink-0 animate-spin text-sky-600" aria-hidden="true" />
              {checkingNote}
            </div>
          )}
          {sheet.status === "failed" && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm leading-5 text-red-800" role="alert">
              <p className="flex items-start gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span><b>Check failed.</b> {sheet.error}</span></p>
              <button onClick={onCheck} className="ck-btn ck-btn-danger mt-3 min-h-[44px] rounded-xl px-4 text-[13px]"><RotateCw size={14} aria-hidden="true" /> Retry</button>
            </div>
          )}
          {!r && (sheet.status === "pending" || sheet.status === "uploaded") && (
            <div className="hidden rounded-2xl border border-dashed border-gray-300 bg-white/60 p-6 text-center text-sm leading-6 text-gray-600 md:block">
              <ScanSearch size={22} className="mx-auto mb-2 text-gray-400" aria-hidden="true" />
              The marks will show here. Tap Done — the copy is checked on the server.
            </div>
          )}

          {r && done && (
            <>
              <div className="ck-panel rounded-2xl p-4 sm:p-5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-4xl font-extrabold tabular-nums tracking-tight text-gray-900">{totalText(sheet, maxMarks)}</span>
                  {maxMarks != null && <span className="text-lg font-bold text-gray-500">/ {maxMarks}</span>}
                  <span className="ml-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                    Checked{pct != null && ` · ${Math.round(pct)}%`}
                  </span>
                </div>
                {grace && <p className="mt-1.5 text-xs font-semibold text-gray-600">{grace}</p>}
                <div className="ck-bar ck-bar--ink mt-3 h-1.5" aria-hidden="true">
                  <span style={{ "--p": Math.min(1, (pct ?? 0) / 100) } as React.CSSProperties} />
                </div>
                {r.teacher_total != null && (
                  <p className="mt-2 text-xs leading-5 text-gray-600">Includes question marks changed before marks were locked (checked at {r.total_marks_awarded}).</p>
                )}
                {r.overall_remarks && <p className="mt-3 text-[13px] leading-5 text-gray-700"><MathText text={r.overall_remarks} /></p>}
                {(r.needs_review_count || 0) > 0 && (
                  <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold leading-5 text-amber-800 ring-1 ring-inset ring-amber-200">
                    <Eye size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {r.needs_review_count} answer{r.needs_review_count === 1 ? "" : "s"} to look over (marked below). Have a quick look — add grace marks or re-check the copy if needed.
                  </p>
                )}
                {sheet.review_blocked && (
                  <div className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-xs leading-5 text-red-900 ring-1 ring-inset ring-red-200">
                    <p className="flex items-start gap-1.5 font-bold">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                      Held back from the student and parent until you have seen it.
                    </p>
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-6 font-semibold">
                      {blockReasons(sheet).map(code => (
                        <li key={code}>{BLOCK_REASON[code] ?? code.replace(/_/g, " ")}</li>
                      ))}
                    </ul>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button onClick={onApprove} className="ck-btn ck-btn-secondary min-h-[40px] rounded-xl px-3.5 text-[13px]">
                        <Check size={15} aria-hidden="true" /> Marks are right — publish
                      </button>
                      <button onClick={onRecheck} className="ck-btn ck-btn-secondary min-h-[40px] rounded-xl px-3.5 text-[13px]">
                        <RotateCw size={15} aria-hidden="true" /> Check again
                      </button>
                    </div>
                  </div>
                )}
                <button onClick={onGrace} className="ck-btn ck-btn-secondary mt-3.5 min-h-[44px] w-full rounded-xl px-4 text-[13px] sm:w-auto">
                  <CirclePlus size={15} aria-hidden="true" /> {graceOf(sheet) ? `Change grace marks (+${graceOf(sheet)})` : "Give grace marks"}
                </button>
                <p className="mt-2 text-[11.5px] leading-4 text-gray-500">The checked marks can't be changed. Grace marks are added on top and shown with a *.</p>
              </div>
              {session.report_level === "advanced" && sheet.advice_status === "building" && (
                <div className="flex items-center gap-2.5 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900" role="status">
                  <Loader2 size={16} className="shrink-0 animate-spin text-indigo-500" aria-hidden="true" />
                  Preparing personal fixes…
                </div>
              )}
              {session.report_level === "advanced" && sheet.advice_status === "failed" && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  Personal fixes could not be prepared. The marks are unaffected.
                </div>
              )}
              {sheetAdvice && <AdviceSummary advice={sheetAdvice} />}
              {!blind && <CopyChecksPanel sheet={sheet} onChange={onChange} />}
              <div className="ck-panel overflow-hidden rounded-2xl">
                {r.reliability && <div className="border-b border-gray-100 px-3 py-2.5 sm:px-6"><CopyReliabilitySummary r={r.reliability} /></div>}
                <AiQuestionList questions={r.graded_questions || []}
                  onGiveToClass={onGiveToClass} givenToClass={givenToClass}
                  onOverride={onOverride} halfStep={!!onOverride} showCheckedMarks={!!onOverride} />
              </div>
              {(sessionSolutions || sheetAdvice) && (
                <AdvancedDetails questions={r.graded_questions || []} solutions={sessionSolutions} advice={sheetAdvice} />
              )}
              {pdfKinds(session, sheet).map(kind => {
                const busy = downloading.has(`${sheet.id}/${kind}`);
                return (
                  <button key={kind} onClick={() => onDownload(sheet, kind, urls)} disabled={busy}
                    className={`ck-btn ck-btn-secondary min-h-[48px] w-full rounded-2xl text-sm ${busy ? "cursor-progress" : ""}`}>
                    {busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
                    {busy ? "Generating PDF…" : pdfLabel[kind]}
                  </button>
                );
              })}
            </>
          )}

          {/* Student actions */}
          <div className="flex flex-wrap items-center gap-2 border-t border-gray-200/80 pt-4">
            <button onClick={onEdit} className="ck-btn ck-btn-secondary min-h-[42px] rounded-xl px-3.5 text-xs">
              <Pencil size={14} aria-hidden="true" /> Edit name
            </button>
            {done && sheet.pages.length > 0 && (
              <button onClick={onRecheck} className="ck-btn ck-btn-secondary min-h-[42px] rounded-xl px-3.5 text-xs">
                <RotateCw size={14} aria-hidden="true" /> Check again
              </button>
            )}
            <button onClick={onRemove} className="ck-btn ck-btn-link-danger ml-auto min-h-[42px] rounded-xl px-2 text-xs">
              <Trash2 size={14} aria-hidden="true" /> Remove student
            </button>
          </div>
        </div>
        </div>

        {/* Bottom action */}
        <div className="ck-dock sticky bottom-0 flex flex-col gap-2 p-3 md:flex-row md:items-center md:justify-end md:gap-4 md:px-5" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
          {sheet.pages.length === 0 && uploading === 0 && (sheet.status === "pending" || sheet.status === "uploaded") && (
            <p className="text-center text-xs font-medium text-gray-600 md:flex-1 md:text-left md:text-[13px]">Take at least one photo of the copy.</p>
          )}
          {done ? (
            /* checked = final: nothing to approve, just move on */
            <button onClick={onNext || onClose} className="ck-btn ck-btn-primary min-h-[52px] w-full rounded-2xl px-6 text-sm md:w-auto md:min-w-[320px]">
              {onNext ? <>Next student <ChevronRight size={16} aria-hidden="true" /></> : "Close"}
            </button>
          ) : sheet.status === "failed" ? (
            <button onClick={onCheck} disabled={uploading > 0 || sheet.pages.length === 0}
              className="ck-btn ck-btn-danger min-h-[52px] w-full rounded-2xl px-6 text-sm md:w-auto md:min-w-[320px]">
              <RotateCw size={15} aria-hidden="true" /> Retry check
            </button>
          ) : (
            <button onClick={doneAndNext} disabled={locked || uploading > 0 || sheet.pages.length === 0}
              className={`ck-btn ck-btn-primary min-h-[52px] w-full rounded-2xl px-6 text-sm md:w-auto md:min-w-[320px] ${uploading > 0 || locked ? "ck-btn--busy" : ""}`}>
              {(uploading > 0 || locked) && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              {uploading > 0 ? "Uploading…" : sheet.status === "uploaded" || sheet.status === "pending"
                ? `Done — check this copy${onNextCopy ? (nextIsNew ? " & add next student" : " & next") : ""}` : "Checking…"}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body)}
    </>
  );
}
