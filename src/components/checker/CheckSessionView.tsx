// src/components/checker/CheckSessionView.tsx
// Step 2 of "Check Copies" (phone-first): the class list. Add / tap a student → photograph the copy page by
// page → "Done & next" queues the AI check on the server (check_jobs, migration 46) and opens the next student.
// The marking scheme and the copies are done by the server worker, so the page can be closed meanwhile;
// this view only reads their state (every few seconds while something is pending).
// Checked copies are reviewed point by point and approved; nothing is final until the teacher approves.
// The view has three states:
//   setup    – nothing sent for checking yet: class list + a "leaderboard comes here" placeholder
//   checking – copies are being checked: only the waiting message and an "Add paper" button
//   results  – checking finished: leaderboard with scores (tap a student to review / approve)

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowLeft, MoreHorizontal, Trash2, BarChart3, Camera, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Download, Eye, EyeOff, FileText, FileUp, Gauge, KeyRound, Loader2, Plus, RotateCw, ScanSearch, Sparkles, Trophy, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/providers/AuthProvider";
import { AiQuestionList, effectiveTotal, feedbackFromAi } from "./AiGradeBreakdown";
import {
  enqueueChecks, overrideMarks, removeFiles, requestRubric, sessionJobs, signedUrls, uploadPage,
  MAX_PAGES, STRICTNESS_LABEL, type CheckJob, type CheckSession, type CheckSheet, type SheetStatus,
} from "./copyCheckerApi";
import { exportSessionResults, sheetTotal } from "./checkerExport";
import { humanError } from "./checkerFetch";
import { downloadMarkedCopy, markedCopyPages } from "./markedCopyExport";
import CheckSessionAnalytics, { percentOf } from "./CheckSessionAnalytics";
import StudentPicker from "./StudentPicker";
import CheckSteps, { currentStep } from "./CheckSteps";
import { useConfirm } from "./useConfirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMyScope } from "@/hooks/useMyScope";
import { useBackToClose } from "@/hooks/useBackToClose";

const STATUS: Record<SheetStatus, { label: string; cls: string; dot: string; tone: string }> = {
  pending:  { label: "No copy",   cls: "bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-200",         dot: "bg-gray-400",    tone: "text-gray-500" },
  uploaded: { label: "Uploaded",  cls: "bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200",          dot: "bg-blue-500",    tone: "text-blue-700" },
  checking: { label: "Checking…", cls: "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200",             dot: "bg-sky-500",     tone: "text-sky-700" },
  checked:  { label: "Checked",   cls: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",       dot: "bg-amber-500",   tone: "text-amber-700" },
  failed:   { label: "Failed",    cls: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-200",             dot: "bg-red-500",     tone: "text-red-700" },
  approved: { label: "Approved",  cls: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200", dot: "bg-emerald-500", tone: "text-emerald-700" },
};
/** Marking scheme card: questions shown before "Show all". */
const SCHEME_PREVIEW = 6;

type Filter = "all" | "todo" | "review" | "done";

/** While the scheme is being prepared or copies are being checked, the server state is re-read this often. */
const POLL_MS = 5_000;
/** Only copies held by the daily limit are left: they run tomorrow, so look rarely. */
const POLL_SLOW_MS = 60_000;
/** A copy "checking" with no server job (checked the old way, from a browser that went away) is stuck:
 *  after this long it is shown as failed with Retry instead of staying locked. */
const STUCK_AFTER_MS = 6 * 60 * 1000;
const STUCK_MESSAGE = "Checking stopped before it finished. Tap Retry.";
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

export default function CheckSessionView({ sessionId, startWithPicker, onBack }: {
  sessionId: string;
  /** just created with a class → open the student picker once, everyone ticked */
  startWithPicker?: boolean;
  onBack: () => void;
}) {
  const { user } = useAuth();
  const scope = useMyScope();
  /** Teacher of an institute (get_my_access returned one) — as opposed to an individual teacher. */
  const inInstitute = !!scope.instituteId;
  /** Institute teacher with assigned classes → students are picked from those classes. */
  const usePicker = !scope.loading && inInstitute && scope.batches.length > 0;
  /** Institute teacher without any assigned class: no way to add students until an admin / HOD assigns one. */
  const noClassAssigned = !scope.loading && inInstitute && scope.batches.length === 0;
  const [picking, setPicking] = useState(false);
  const { ask, dialog } = useConfirm();
  const [pickAll, setPickAll] = useState(false);
  const autoPicked = useRef(false);
  const [session, setSession] = useState<CheckSession | null>(null);
  const [sheets, setSheets] = useState<CheckSheet[]>([]);
  const [loading, setLoading] = useState(true);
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

  // Phone / browser Back closes the open copy / student picker instead of leaving the check.
  useBackToClose(!!openId, () => setOpenId(null), "ck-copy");
  useBackToClose(picking, () => { setPicking(false); setPickAll(false); }, "ck-picker");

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
    const [{ data: s }, { data: sh }, j] = await Promise.all([
      supabase.from("check_sessions").select("*").eq("id", sessionId).single(),
      supabase.from("check_sheets").select("*").eq("session_id", sessionId).order("roll_no", { nullsFirst: false }).order("created_at"),
      readJobs(),
    ]);
    setSession(s as CheckSession);
    setSheets(unstick((sh || []) as CheckSheet[], j));
    setLoading(false);
  }, [sessionId, readJobs]);

  useEffect(() => { load(); }, [load]);

  /** Re-reads what the server may have changed: the scheme while it is not ready, and the copies being checked. */
  const sheetsRef = useRef<CheckSheet[]>([]);
  useEffect(() => { sheetsRef.current = sheets; }, [sheets]);
  const refresh = useCallback(async () => {
    const schemePending = sessionRef.current?.rubric_status !== "ready";
    const ids = sheetsRef.current.filter(s => s.status === "checking").map(s => s.id);
    const [sRes, shRes, j] = await Promise.all([
      schemePending
        ? supabase.from("check_sessions").select("rubric,rubric_status,rubric_error,total_marks").eq("id", sessionId).maybeSingle()
        : Promise.resolve({ data: null }),
      ids.length ? supabase.from("check_sheets").select("*").in("id", ids) : Promise.resolve({ data: null }),
      readJobs(),
    ]);
    if (sRes.data) setSession(prev => prev && { ...prev, ...(sRes.data as Partial<CheckSession>) });
    const fresh = new Map(((shRes.data || []) as CheckSheet[]).map(d => [d.id, d]));
    // only copies still "checking" here are replaced: a copy open in the camera keeps its local pages
    setSheets(prev => unstick(prev.map(s => s.status === "checking" && fresh.has(s.id) ? fresh.get(s.id)! : s), j));
  }, [sessionId, readJobs]);

  /** Copies sent for checking that the server is working on now (not held by the daily limit). */
  const activeWaiting = sheets.filter(s => s.status === "checking" && jobs?.copies.get(s.id)?.state !== "blocked_quota").length;
  const anyChecking = sheets.some(s => s.status === "checking");
  const schemeBuilding = session?.rubric_status === "building";
  const pollEvery = activeWaiting > 0 || schemeBuilding ? POLL_MS : anyChecking ? POLL_SLOW_MS : null;
  useEffect(() => {
    if (!pollEvery) return;
    const tick = () => { if (!document.hidden) void refresh(); };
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
      await enqueueChecks(ids);
      void refresh();
    } catch (e) {
      setSheets(prev => prev.map(s => before.has(s.id) && s.status === "checking" ? before.get(s.id)! : s));
      toast.error(humanError(e));
    }
  }, [refresh]);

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

  async function approveAllClean() {
    const clean = sheets.filter(s => s.status === "checked" && s.ai_result && !(s.ai_result.needs_review_count || 0));
    if (!clean.length) return toast.info("No checked copies without review flags.");
    if (!(await ask({
      title: `Approve AI marks for ${clean.length} student${clean.length > 1 ? "s" : ""}?`,
      description: "Only copies without review flags are approved. You can still change marks afterwards.",
      confirmLabel: "Approve",
    }))) return;
    const now = new Date().toISOString();
    const res = await Promise.all(clean.map(s => supabase.from("check_sheets").update({
      status: "approved", final_marks: effectiveTotal(s.ai_result!), feedback: feedbackFromAi(s.ai_result!), approved_at: now, updated_at: now,
    }).eq("id", s.id)));
    const failed = res.filter(r => r.error).length;
    if (failed) toast.error(`${failed} could not be saved`); else toast.success(`${clean.length} approved`);
    load();
  }

  async function exportResults() {
    if (!session) return;
    const withResult = sheets.filter(s => s.ai_result);
    if (!withResult.length) return toast.info("No checked copies to export yet.");
    const notApproved = withResult.filter(s => s.status !== "approved").length;
    if (notApproved && !(await ask({
      title: "Export with unapproved copies?",
      description: `${notApproved} checked ${notApproved > 1 ? "copies are" : "copy is"} not approved yet — their AI marks will be exported.`,
      confirmLabel: "Export anyway",
    }))) return;
    try {
      await exportSessionResults(session, sheets);
    } catch (e: any) {
      toast.error(`Export failed: ${humanError(e)}`);
    }
  }

  async function deleteSession() {
    if (!session || !(await ask({
      title: `Delete “${session.title}”?`,
      description: "All students, marks and photos in this check are deleted. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    }))) return;
    await removeFiles([...session.qp_paths, ...session.key_paths, ...sheets.flatMap(s => s.pages)]).catch(() => {});
    const { error } = await supabase.from("check_sessions").delete().eq("id", sessionId);
    if (error) return toast.error(humanError(error));
    toast.success("Deleted");
    onBack();
  }

  const counts = useMemo(() => ({
    total: sheets.length,
    todo: sheets.filter(s => s.status === "pending" || s.status === "failed").length,
    review: sheets.filter(s => s.status === "checked").length,
    done: sheets.filter(s => s.status === "approved").length,
    uploaded: sheets.filter(s => s.status === "uploaded").length,
    checking: sheets.filter(s => s.status === "checking").length,
    clean: sheets.filter(s => s.status === "checked" && !(s.ai_result?.needs_review_count || 0)).length,
  }), [sheets]);

  /** Name as shown in this view: "Student N" (position in the class list) while blind grading is on. */
  const nameOf = (s: CheckSheet) => blind ? `Student ${sheets.findIndex(x => x.id === s.id) + 1}` : s.student_name;

  const hasResults = sheets.some(s => !!s.ai_result);

  const visible = sheets.filter(s =>
    filter === "all" ? true
      : filter === "todo" ? (s.status === "pending" || s.status === "failed" || s.status === "uploaded")
      : filter === "review" ? s.status === "checked"
      : s.status === "approved");

  /** Copies sent for checking that the server is working on (activeWaiting) or holds until tomorrow (daily limit). */
  const waiting = activeWaiting;
  const quotaHeld = sheets.filter(s => s.status === "checking" && jobs?.copies.get(s.id)?.state === "blocked_quota").length;
  const scored = sheets.filter(s => (s.status === "checked" || s.status === "approved") && sheetTotal(s) != null).length;
  const phase: "setup" | "checking" | "results" = waiting > 0 ? "checking" : scored > 0 ? "results" : "setup";
  const failedCount = sheets.filter(s => s.status === "failed").length;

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
  const canAddByName = !scope.loading && !inInstitute;
  const rubricReady = session.rubric_status === "ready" && !!session.rubric;
  /** "building" with no scheme job on the server = left over from the old in-browser way: nothing will finish it */
  const rubricStale = session.rubric_status === "building" && !rubricBusy && !!jobs && !jobs.rubric;
  const rubricWorking = rubricBusy || (session.rubric_status === "building" && !rubricStale);

  /** What a copy that is "checking" is waiting for, in a few words (list row) and a sentence (open copy). */
  const checkingState = (s: CheckSheet): { label: string; note: string; held: boolean } => {
    const job = jobs?.copies.get(s.id);
    if (job?.state === "blocked_quota") return { label: "Checks tomorrow", held: true,
      note: job.error || "Today's AI check limit is reached. This copy is checked tomorrow, on its own." };
    if (!rubricReady) return { label: "Waiting for scheme", held: false,
      note: "Waiting for the marking scheme. This copy is checked as soon as it is ready — you can close this page." };
    if (job?.state === "failed_retryable") return { label: "Retrying…", held: false,
      note: "The first try did not finish. The server is trying again — you can close this page." };
    return { label: "Checking…", held: false,
      note: "Being checked on the server. Move on to the next student, or close this page — it keeps going." };
  };

  const filters = [["all", "All", counts.total], ["todo", "To upload", counts.todo + counts.uploaded], ["review", "To review", counts.review], ["done", "Approved", counts.done]] as [Filter, string, number][];
  const stats = [
    { n: counts.total, l: "Students" },
    { n: counts.uploaded + counts.checking, l: "In progress" },
    { n: counts.review, l: "To review" },
    { n: counts.done, l: "Approved" },
  ];

  const rubricWarnings = rubricReady && (!!session.rubric!.marks_mismatch || session.rubric!.questions.some(q => q.scheme_source === "estimated"));
  const schemeNeedsAttention = !rubricReady || rubricWarnings;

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
  const schemeCard = session.rubric_status === "failed" ? (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 sm:p-5" role="alert">
        <p className="flex items-start gap-2 text-sm leading-5 text-red-800"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span><b>Marking scheme failed.</b> {session.rubric_error}</span></p>
        <button disabled={rubricBusy} onClick={retryRubric} className={`ck-btn ck-btn-danger mt-3 min-h-[44px] w-full px-4 text-[13px] ${rubricBusy ? "ck-btn--busy" : ""}`}>
          <RotateCw size={14} className={rubricBusy ? "animate-spin" : ""} aria-hidden="true" /> Retry
        </button>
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
          <span className="ck-chip ck-chip--green">{session.rubric!.total_marks} marks</span>
        </div>
        {session.rubric!.marks_mismatch && <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-5 text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> {session.rubric!.marks_mismatch}</p>}
        {schemeQuestions.some(q => q.scheme_source === "estimated") && (
          <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-5 text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> Some marks splits were estimated by AI (orange) — open the scheme to check them.</p>
        )}
        {showScheme ? (
          <div id="marking-scheme-details" className="ck-reveal mt-3"><SchemeList session={session} /></div>
        ) : (
          <ul className="mt-3.5 space-y-2.5">
            {schemeQuestions.slice(0, SCHEME_PREVIEW).map(q => (
              <li key={q.q_no} className="flex items-start gap-2.5">
                <span className={`ck-tick mt-px h-5 w-5 ${q.scheme_source === "estimated" ? "ck-tick--warn" : ""}`}><Check size={12} strokeWidth={3} aria-hidden="true" /></span>
                <span className="line-clamp-2 min-w-0 flex-1 text-[13.5px] leading-5 text-gray-700">
                  <b className="font-bold text-gray-900">Q{q.q_no}</b> {q.question_text}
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
  const notChecked = sheets.filter(s => !((s.status === "checked" || s.status === "approved") && sheetTotal(s) != null));
  /** whose copy "Add paper" opens next, if someone in the list still has none */
  const nextPaper = nextWithoutCopy();

  /** One student as a card (also used for "Not checked yet" under the leaderboard). */
  const studentRow = (s: CheckSheet) => {
    const review = s.status === "checked" ? (s.ai_result?.needs_review_count || 0) : 0;
    const scored = s.status === "checked" || s.status === "approved";
    const wait = s.status === "checking" ? checkingState(s) : null;
    const accent = s.status === "failed" ? "ck-card--fail" : review || wait?.held ? "ck-card--warn" : wait ? "ck-card--busy" : "";
    return (
      <li key={s.id}>
        <button onClick={() => setOpenId(s.id)} className={`ck-card ${accent} flex min-h-[70px] w-full items-center gap-3 px-3.5 py-3 text-left sm:px-4`}>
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
            {review > 0 && <span className="ck-chip ck-chip--amber"><Eye size={12} aria-hidden="true" /> {review} to review</span>}
            {scored && (
              <span className={`ck-chip font-bold ${s.status === "approved" ? "ck-chip--green" : ""}`}>
                {s.status === "approved" ? s.final_marks : s.ai_result ? effectiveTotal(s.ai_result) : s.ai_marks}/{s.max_marks}
              </span>
            )}
          </span>
          <ChevronRight size={16} aria-hidden="true" className="ck-chev hidden shrink-0 sm:block" />
        </button>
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
  const meta = [session.class_grade && `Class ${session.class_grade}`, session.subject, session.total_marks && `${session.total_marks} marks`].filter(Boolean).join(" · ");

  return (
    <div className="ck-view space-y-4 pb-40 sm:space-y-5 sm:pb-32 lg:pb-12">
      {dialog}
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
        {/* rare + destructive → behind "⋯". modal={false} and the setTimeout let the menu close before the
            confirm dialog opens (otherwise Radix can leave focus / pointer-events stuck). */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button aria-label="More actions" className="ck-icon-btn h-10 w-10">
              <MoreHorizontal size={18} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[13rem] rounded-xl p-1">
            {/* phones: Export lives here (the header button is hidden to keep the title readable) */}
            <DropdownMenuItem disabled={!hasResults} onSelect={() => setTimeout(() => { void exportResults(); }, 0)} className="min-h-[44px] gap-2 rounded-lg font-semibold sm:hidden">
              <Download size={14} /> {hasResults ? "Export Results" : "Export Results (check a copy first)"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTimeout(() => { void deleteSession(); }, 0)} className="min-h-[44px] gap-2 rounded-lg font-semibold text-red-600 focus:text-red-700">
              <Trash2 size={14} /> Delete check
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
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
                <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> Today's AI check limit is reached: {copies(quotaHeld)} will be checked tomorrow, on their own.
              </p>
            )}
            <p className="mt-4 text-xs font-medium text-gray-500">You can close this page — checking continues on the server. Come back any time for the scores.</p>
          </section>
          {adding && addStudentForm}
        </div>
      ) : (
        <>
      {/* Phones: one column in this order — context, status + progress, class list, scheme & settings.
          Desktop: class list on the left, actions / progress / scheme on the right. The column wrappers are
          display:contents on phones so `order` can interleave their children. */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6">
        <div className="contents lg:block lg:min-w-0 lg:space-y-4">
          {/* What is being checked */}
          <section className="ck-panel order-1 rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4">
            <div className="flex items-start gap-3">
              <Sparkles size={18} className="mt-[3px] shrink-0 text-gray-900" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h2 className="break-words text-[15px] font-semibold leading-6 text-gray-900 sm:text-base">
                  {session.title}{meta && <span className="font-normal text-gray-600"> · {meta}</span>}
                </h2>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <span className="ck-chip ck-chip--file"><FileText size={14} className="shrink-0 text-red-500" aria-hidden="true" />
                    {session.source === "test" ? "Paper from Test History" : `Question paper · ${plural(session.qp_paths.length, "photo")}`}
                  </span>
                  {session.key_paths.length > 0 && (
                    <span className="ck-chip ck-chip--file"><KeyRound size={14} className="shrink-0 text-amber-600" aria-hidden="true" />Answer key · {plural(session.key_paths.length, "photo")}</span>
                  )}
                  <span className="ck-chip ck-chip--file hidden sm:inline-flex"><Gauge size={14} className="shrink-0 text-gray-500" aria-hidden="true" />{STRICTNESS_LABEL[session.strictness]} checking</span>
                </div>
              </div>
            </div>
          </section>

          {/* Marking scheme that needs the teacher (failed / not ready / estimated marks): above the list */}
          {schemeNeedsAttention && <div className="order-1">{schemeCard}</div>}

          {/* Class list — replaced by the leaderboard once papers are checked */}
          <div className="order-3 min-w-0 space-y-3">
            {phase === "results" ? (
              <>
                <Leaderboard sheets={sheets} nameOf={nameOf} onOpen={setOpenId} />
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
        </div>

        {/* Side column */}
        <div className="contents lg:block lg:min-w-0 lg:space-y-4">
          {/* Status + main actions (actions: desktop only — phones use the bottom bar and "⋯") */}
          <div className="order-2 space-y-3">
            <div className="px-1">{schemeStatus}</div>
            <div className="hidden flex-col gap-2 lg:flex">
              {counts.uploaded > 0 ? (
                <button onClick={() => enqueue(sheets.filter(s => s.status === "uploaded").map(s => s.id))}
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
              {counts.clean > 0 && (
                <button onClick={approveAllClean} className="ck-btn ck-btn-success min-h-[50px] w-full px-4 text-[15px]">
                  <Check size={17} aria-hidden="true" /> Approve {counts.clean} clean
                </button>
              )}
              <span title={hasResults ? "Download results as Excel" : "Check at least one copy first"} className="block">
                <button onClick={exportResults} disabled={!hasResults} className="ck-btn ck-btn-secondary min-h-[48px] w-full px-4 text-sm">
                  <Download size={16} aria-hidden="true" /> Export results
                </button>
              </span>
            </div>
          </div>
          {/* Progress: under the actions on desktop, under the class list on phones (so the list stays near the top) */}
          <div className="order-4">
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

          <div className="order-5 space-y-4">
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
            {/* Class analytics — once at least 2 copies are approved */}
            {counts.done >= 2 && (
              <div className="ck-panel rounded-2xl p-2">
                <button className="ck-btn ck-btn-ghost w-full justify-between gap-3 px-3 py-2.5 text-left" onClick={() => setShowAnalytics(v => !v)} aria-expanded={showAnalytics} aria-controls="class-analytics-details">
                  <span className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className="ck-num h-9 w-9 text-gray-700"><BarChart3 size={17} /></span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-gray-900">Class analytics</span>
                      <span className="block text-xs font-medium text-gray-600">{counts.done} approved</span>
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
                <span className="flex items-center gap-1.5 text-sm font-bold text-gray-900"><EyeOff size={15} className="shrink-0 text-gray-500" aria-hidden="true" /> Hide student names during review</span>
                <span className="mt-0.5 block text-xs leading-5 text-gray-600">Shows "Student 1, 2…" here only — names stay saved and appear in the Excel export.</span>
              </span>
              <input type="checkbox" role="switch" checked={blind} onChange={toggleBlind} className="ck-switch" aria-label="Hide student names during review" />
            </label>
          </div>
        </div>
      </div>

      {/* Phones / tablets: sticky actions (desktop has them in the side column) */}
      {(counts.uploaded > 0 || counts.clean > 0) && (
        <div className="fixed inset-x-0 bottom-0 z-40 sm:px-4 sm:pb-4 md:px-8 lg:hidden">
          <div className="mx-auto flex max-w-[1216px] justify-end">
          <div className="ck-dock ck-dock--float ck-blur flex w-full flex-col gap-2 p-3 sm:w-auto sm:max-w-full sm:flex-row sm:items-center sm:p-2.5"
            style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
            {counts.uploaded > 0 && !rubricReady && (
              <p className="text-center text-xs font-medium text-gray-600 sm:max-w-[18rem] sm:pl-3 sm:text-left sm:text-[13px]">They wait for the marking scheme, then get checked.</p>
            )}
            <div className="flex gap-2">
              {counts.uploaded > 0 && (
                <button onClick={() => enqueue(sheets.filter(s => s.status === "uploaded").map(s => s.id))}
                  className="ck-btn ck-btn-primary min-h-[52px] flex-1 whitespace-nowrap px-3 text-sm sm:min-w-[220px] sm:px-5">
                  <ScanSearch size={16} aria-hidden="true" /> Check {counts.uploaded} uploaded
                </button>
              )}
              {counts.clean > 0 && (
                <button onClick={approveAllClean} className="ck-btn ck-btn-success min-h-[52px] flex-1 whitespace-nowrap px-3 text-sm sm:min-w-[220px] sm:px-5">
                  <Check size={16} aria-hidden="true" /> Approve {counts.clean} clean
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

      {picking && (
        <StudentPicker
          session={session}
          existing={sheets}
          preselectAll={pickAll}
          onClose={() => { setPicking(false); setPickAll(false); }}
          onAdded={(rows, batchId) => {
            setSheets(prev => [...prev, ...rows]);
            setSession(s => s && { ...s, batch_id: s.batch_id || batchId });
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
          onDeleted={() => { setSheets(prev => prev.filter(s => s.id !== open.id)); setOpenId(null); }}
        />
      )}
    </div>
  );
}

/* ── Leaderboard: checked copies ranked by score (approved marks, else the AI's with the teacher's changes) ── */
const MEDAL: Record<number, string> = {
  1: "!bg-amber-100 !text-amber-900 !border-amber-300",
  2: "!bg-slate-100 !text-slate-700 !border-slate-300",
  3: "!bg-orange-100 !text-orange-900 !border-orange-300",
};
const round1 = (n: number) => Math.round(n * 10) / 10;

function Leaderboard({ sheets, nameOf, onOpen }: {
  sheets: CheckSheet[];
  /** how to show a student (blind mode masks names) */
  nameOf: (s: CheckSheet) => string;
  onOpen: (sheetId: string) => void;
}) {
  const rows = sheets
    .filter(s => s.status === "checked" || s.status === "approved")
    .map(s => ({ s, total: sheetTotal(s), pct: percentOf(s), max: Number(s.max_marks ?? s.ai_result?.max_marks ?? 0) || null, rank: 0 }))
    .filter(r => r.total != null)
    .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.total! - a.total! || nameOf(a.s).localeCompare(nameOf(b.s), undefined, { numeric: true }));
  // equal scores share a rank: 1, 2, 2, 4
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && prev.pct === r.pct && prev.total === r.total ? prev.rank : i + 1;
  });
  const pcts = rows.map(r => r.pct).filter((p): p is number => p != null);
  const avg = pcts.length ? round1(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null;
  const notApproved = rows.filter(r => r.s.status !== "approved").length;

  return (
    <section aria-labelledby="ck-leaderboard-title" className="ck-panel ck-reveal overflow-hidden rounded-2xl">
      <div className="flex items-center gap-3 border-b border-gray-100 px-4 py-3.5 sm:px-5">
        <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-200"><Trophy size={18} /></span>
        <div className="min-w-0 flex-1">
          <h3 id="ck-leaderboard-title" className="text-[15px] font-extrabold tracking-tight text-gray-900">Leaderboard</h3>
          <p className="text-xs font-medium text-gray-600">{rows.length} checked{avg != null && ` · class average ${avg}%`}</p>
        </div>
      </div>
      {notApproved > 0 && (
        <p className="flex items-start gap-1.5 border-b border-gray-100 bg-orange-50/70 px-4 py-2.5 text-xs font-semibold leading-5 text-orange-800 sm:px-5">
          <Eye size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {notApproved} not approved yet, so those scores are the AI's. Tap a student to review and approve.
        </p>
      )}
      <ol className="divide-y divide-gray-100">
        {rows.map(({ s, total, pct, max, rank }) => {
          const review = s.status === "checked" ? (s.ai_result?.needs_review_count || 0) : 0;
          return (
            <li key={s.id}>
              <button onClick={() => onOpen(s.id)} className="ck-row flex min-h-[68px] w-full items-center gap-3 px-3.5 py-3 text-left sm:px-5">
                <span className={`ck-num h-9 w-9 text-sm ${MEDAL[rank] || ""}`}>
                  <span className="sr-only">Rank </span>{rank}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-gray-900">{nameOf(s)}</span>
                  <span className="mt-1.5 flex items-center gap-2">
                    <span className="ck-bar h-1.5 max-w-[11rem] flex-1" aria-hidden="true"><span style={{ "--p": Math.min(1, (pct ?? 0) / 100) } as React.CSSProperties} /></span>
                    {pct != null && <span className="text-[11px] font-bold tabular-nums text-gray-600">{Math.round(pct)}%</span>}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-base font-extrabold tabular-nums leading-tight text-gray-900">
                    {round1(total!)}{max != null && <span className="text-xs font-bold text-gray-500">/{max}</span>}
                  </span>
                  <span className={`block text-[11px] font-bold ${s.status === "approved" ? "text-emerald-700" : review ? "text-orange-700" : "text-gray-500"}`}>
                    {s.status === "approved" ? "Approved" : review ? `${review} to review` : "AI marks"}
                  </span>
                </span>
                <ChevronRight size={16} aria-hidden="true" className="ck-chev hidden shrink-0 sm:block" />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* ── Read-only marking scheme ── */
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
            <ul className="mt-1.5 space-y-1">
              {pts.map(p => (
                <li key={p.id} className="flex gap-2 text-xs leading-5 text-gray-700">
                  <span className="w-6 shrink-0 font-extrabold tabular-nums text-gray-900">{p.marks}</span>
                  <span className="min-w-0">{p.sub && <b>{p.sub}: </b>}{p.expected || p.text}</span>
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
function StudentCopy({ sheet, displayName, blind, session, userId, checkingNote, position, onClose, onPrev, onNext, onNextCopy, nextIsNew, onChange, onCheck, onDeleted }: {
  sheet: CheckSheet; displayName: string; blind: boolean; session: CheckSession; userId: string;
  /** while "checking": what the copy waits for (scheme / server / daily limit) */
  checkingNote: string;
  position: string;
  onClose: () => void; onPrev?: () => void; onNext?: () => void;
  /** after "Done": the next student who has no copy yet, or the "add student" form (nextIsNew);
   *  none → back to the class screen */
  onNextCopy?: () => void;
  nextIsNew?: boolean;
  onChange: (f: Partial<CheckSheet>) => void; onCheck: () => void; onDeleted: () => void;
}) {
  const cam = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(0);
  const [marks, setMarks] = useState<string>(String(sheet.final_marks ?? (sheet.ai_result ? effectiveTotal(sheet.ai_result) : sheet.ai_marks) ?? ""));
  const [feedback, setFeedback] = useState(sheet.feedback || (sheet.ai_result ? feedbackFromAi(sheet.ai_result) : ""));
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState<string | null>(null);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const { ask, dialog } = useConfirm();
  // Phone Back closes the full-screen page viewer first.
  useBackToClose(!!viewer, () => setViewer(null), "ck-viewer");

  useEffect(() => {
    const missing = sheet.pages.filter(p => !urls[p] && !p.endsWith(".pdf"));
    if (missing.length) signedUrls(missing).then(u => setUrls(prev => ({ ...prev, ...u })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet.pages]);

  useEffect(() => {   // AI result arrived while open → prefill
    if (sheet.status === "checked" && sheet.ai_result) {
      setMarks(String(effectiveTotal(sheet.ai_result)));
      setFeedback(feedbackFromAi(sheet.ai_result));
    }
  }, [sheet.status, sheet.ai_result]);

  /** ✎ on a question: backend saves it (audit-logged); the total and untouched feedback follow. */
  async function overrideQuestion(qNo: string, m: number, note: string) {
    const before = sheet.ai_result;
    const { sheet: s } = await overrideMarks(sheet.id, qNo, m, note);
    if (before && feedback === feedbackFromAi(before) && s.ai_result) setFeedback(feedbackFromAi(s.ai_result));
    onChange({ ai_result: s.ai_result, final_marks: s.final_marks, status: s.status });
    if (s.ai_result) setMarks(String(effectiveTotal(s.ai_result)));
  }

  async function downloadMarked() {
    setDownloadBusy(true);
    try {
      await downloadMarkedCopy(session, sheet, { urls, blind });
    } catch (e: any) {
      toast.error(`Download failed: ${humanError(e)}`);
    }
    setDownloadBusy(false);
  }

  const locked = sheet.status === "checking";
  const imagePages = sheet.pages.filter(p => !p.endsWith(".pdf") && urls[p]);
  const viewerIndex = viewer ? imagePages.indexOf(viewer) : -1;

  async function addPages(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const room = MAX_PAGES - sheet.pages.length;
    if (room <= 0) return toast.error(`Max ${MAX_PAGES} pages per copy.`);
    let pages = [...sheet.pages];
    setUploading(n => n + Math.min(files.length, room));
    for (const f of files.slice(0, room)) {
      try {
        const path = await uploadPage(userId, session.id, `sheets/${sheet.id}`, f);
        pages = [...pages, path];
        const local = f.type.startsWith("image/") ? URL.createObjectURL(f) : "";
        if (local) setUrls(prev => ({ ...prev, [path]: local }));
        const status: SheetStatus = sheet.status === "approved" ? "approved" : "uploaded";
        const { error } = await supabase.from("check_sheets").update({ pages, status, updated_at: new Date().toISOString() }).eq("id", sheet.id);
        if (error) throw error;
        onChange({ pages, status });
      } catch (err: any) {
        toast.error(humanError(err, "Upload failed"));
      }
      setUploading(n => n - 1);
    }
  }

  async function removePage(path: string) {
    const pages = sheet.pages.filter(p => p !== path);
    const status: SheetStatus = pages.length ? (sheet.status === "pending" ? "uploaded" : sheet.status) : "pending";
    const { error } = await supabase.from("check_sheets").update({ pages, status }).eq("id", sheet.id);
    if (error) return toast.error(humanError(error));
    removeFiles([path]).catch(() => {});
    onChange({ pages, status });
  }

  /** Queues this copy on the server (it waits there for the marking scheme if needed) and moves on. */
  function doneAndNext() {
    if (!sheet.pages.length) return toast.error("Take at least one photo of the copy.");
    onCheck();
    if (onNextCopy) onNextCopy(); else onClose();
  }

  async function approve() {
    const m = parseFloat(marks);
    if (Number.isNaN(m) || m < 0 || (sheet.max_marks != null && m > Number(sheet.max_marks))) {
      return toast.error(`Marks must be between 0 and ${sheet.max_marks ?? "max"}.`);
    }
    setSaving(true);
    const now = new Date().toISOString();
    const { error } = await supabase.from("check_sheets").update({
      status: "approved", final_marks: m, feedback: feedback.trim() || null, approved_at: now, updated_at: now,
    }).eq("id", sheet.id);
    setSaving(false);
    if (error) return toast.error(humanError(error));
    onChange({ status: "approved", final_marks: m, feedback: feedback.trim() || null });
    toast.success(`${displayName}: ${m}/${sheet.max_marks}`);
    if (onNext) onNext();
  }

  async function deleteStudent() {
    if (!(await ask({
      title: `Remove ${displayName} from this check?`,
      description: "Their photos and marks in this check are deleted.",
      confirmLabel: "Remove",
      destructive: true,
    }))) return;
    await removeFiles(sheet.pages).catch(() => {});
    const { error } = await supabase.from("check_sheets").delete().eq("id", sheet.id);
    if (error) return toast.error(humanError(error));
    onDeleted();
  }

  const r = sheet.ai_result;
  const pageCount = sheet.pages.length;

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
    {/* outside the overlay: portal clicks bubble through React, and the overlay closes the copy on click */}
    {dialog}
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
          <div className="min-w-0 flex-1 text-center">
            <p className="truncate text-[15px] font-extrabold text-gray-900">{displayName}</p>
            <p className="text-xs font-medium text-gray-600">{sheet.roll_no && !blind ? `Roll ${sheet.roll_no} · ` : ""}{position}</p>
          </div>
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
                {pageCount} page{pageCount === 1 ? "" : "s"}{uploading > 0 && ` · uploading ${uploading}…`}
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
                Photograph each page of the copy, or upload a scanned PDF (all pages in one file is fine).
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

        {/* Right: AI result, marks, feedback */}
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
              The AI's marks will show here. Tap Done — the copy is checked on the server.
            </div>
          )}

          {r && (sheet.status === "checked" || sheet.status === "approved") && (
            <>
              <div className="ck-panel rounded-2xl p-4 sm:p-5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-4xl font-extrabold tabular-nums tracking-tight text-gray-900">{effectiveTotal(r)}</span>
                  <span className="text-lg font-bold text-gray-500">/ {r.max_marks}</span>
                  {r.teacher_total != null
                    ? <span className="ml-1 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 ring-1 ring-inset ring-blue-200">with your changes · AI gave {r.total_marks_awarded}</span>
                    : <span className="ml-1 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-bold text-gray-700">AI · {r.percentage}%</span>}
                </div>
                <div className="ck-bar ck-bar--ink mt-3 h-1.5" aria-hidden="true">
                  <span style={{ "--p": r.max_marks ? Math.min(1, effectiveTotal(r) / r.max_marks) : 0 } as React.CSSProperties} />
                </div>
                {r.overall_remarks && <p className="mt-3 text-[13px] leading-5 text-gray-700">{r.overall_remarks}</p>}
                {(r.needs_review_count || 0) > 0 && (
                  <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-orange-50 px-3 py-2 text-xs font-bold leading-5 text-orange-800 ring-1 ring-inset ring-orange-200"><Eye size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {r.needs_review_count} answer(s) marked “Review” — please look before approving.</p>
                )}
              </div>
              <div className="ck-panel overflow-hidden rounded-2xl">
                <AiQuestionList questions={r.graded_questions || []} onOverride={overrideQuestion} />
              </div>
              {markedCopyPages(sheet).length > 0 && (
                <button onClick={downloadMarked} disabled={downloadBusy}
                  className={`ck-btn ck-btn-secondary min-h-[48px] w-full rounded-2xl text-sm ${downloadBusy ? "cursor-progress" : ""}`}>
                  {downloadBusy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />} {downloadBusy ? "Generating PDF…" : "Download marked copy"}
                </button>
              )}
              <div className="ck-panel space-y-3 rounded-2xl p-4 sm:p-5">
                <div>
                  <label htmlFor="final-marks" className="text-[13px] font-semibold text-gray-800">Final marks (edit if needed)</label>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input type="number" inputMode="decimal" step="0.5" min="0" value={marks} onChange={e => setMarks(e.target.value)}
                      id="final-marks" className="ck-input ck-input--score max-w-[10rem]" />
                    {sheet.max_marks != null && <span className="text-base font-bold text-gray-500">/ {sheet.max_marks}</span>}
                  </div>
                </div>
                <div>
                  <label htmlFor="student-feedback" className="text-[13px] font-semibold text-gray-800">Feedback for the student</label>
                  <textarea rows={4} value={feedback} onChange={e => setFeedback(e.target.value)}
                    id="student-feedback" className="ck-input mt-1.5" />
                </div>
              </div>
            </>
          )}

          <button onClick={deleteStudent} className="ck-btn ck-btn-link-danger min-h-[44px] rounded-xl px-2 text-xs"><Trash2 size={14} aria-hidden="true" /> Remove student from this check</button>
        </div>
        </div>

        {/* Bottom action */}
        <div className="ck-dock sticky bottom-0 flex flex-col gap-2 p-3 md:flex-row md:items-center md:justify-end md:gap-4 md:px-5" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
          {sheet.pages.length === 0 && uploading === 0 && (sheet.status === "pending" || sheet.status === "uploaded") && (
            <p className="text-center text-xs font-medium text-gray-600 md:flex-1 md:text-left md:text-[13px]">Take at least one photo of the copy.</p>
          )}
          {sheet.status === "checked" ? (
            <button onClick={approve} disabled={saving} className={`ck-btn ck-btn-success min-h-[52px] w-full rounded-2xl px-6 text-sm md:w-auto md:min-w-[320px] ${saving ? "ck-btn--busy" : ""}`}>
              {saving ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Saving…</> : <><Check size={16} aria-hidden="true" /> {`Approve ${marks || 0}/${sheet.max_marks}${onNext ? " & next" : ""}`}</>}
            </button>
          ) : sheet.status === "approved" ? (
            <button onClick={approve} disabled={saving} className={`ck-btn ck-btn-primary min-h-[52px] w-full rounded-2xl px-6 text-sm md:w-auto md:min-w-[320px] ${saving ? "ck-btn--busy" : ""}`}>
              {saving ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Saving…</> : "Save changes"}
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
