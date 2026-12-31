// src/components/attendance/TeacherAttendanceView.tsx
// Mobile-first teacher attendance — session-based schema
// Flow: Date + the day's classes / Manual pick → Attendance sheet → Save via save_class_attendance() RPC
//
// ACCESS (enforced server-side in attendance_access.sql):
//   Teacher → only the (batch, subject) pairs assigned to them (teaching_assignments / timetable_slots)
//   HOD     → + every class in their department     Admin/owner → + every class in the institute
//   Legacy subject-named batches (no section) are hidden in 'full' hierarchy institutes.
//
// SAVE STATE (what the teacher is told must match the server):
//   • A class with no saved marks opens with everyone on Present. That is a starting point, not a record:
//     it says "Not saved yet" and Save is enabled until the server confirms.
//   • If saved marks can't be loaded, the sheet does not open (it would show everyone Present and a save
//     would overwrite the real marks).
//   • A failed save stays on screen until the next save works.
//   • No connection: the marks stay on this device (encrypted) and sync on their own. "Saved on this device" is
//     never shown as saved. If someone else changed the class meanwhile, the teacher chooses (lib/offline/attendanceQueue.ts).
//
// TEST MARKS ("Attendance & Marks", lib/classTests.ts, migration 49): tick "Test on this day", set "Out of", type
//   each student's marks next to P/A/L. One Save sends attendance first, then the marks (save_class_test).
//   Blank + Absent/Leave = absent for the test. Marks need a connection (they are not kept offline). Before 49 is
//   on the database the tick is hidden and the sheet works as before. A failed marks load blocks the sheet too
//   (a save would wipe the saved marks).
//
// HOLIDAY / CANCELLED (lib/classStatus.ts, migration 76): the class then counts for nobody and there is nothing to
//   mark; "Class held" undoes it. Needs a connection. Before 76 is on the database the control is hidden.

import React, { useState, useMemo, useCallback, useEffect, memo, useRef } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/lib/supabaseClient";
import { useAttendanceQueue } from "@/hooks/useAttendanceQueue";
import { HOD_ENABLED, PROCTOR_UI_ENABLED } from "@/config/features";
import {
  attendanceKey, countDifferences, discardQueuedSave, flushAttendanceQueue, getQueuedSave, keepMyMarks,
  queueAttendanceSave, sendAttendance, waitForFlush, type AttendanceSave, type Marks,
} from "@/lib/offline/attendanceQueue";
import type { QueueItem } from "@/lib/offline/secureQueue";
import {
  classTestErrorText, deleteClassTest, formatMarks, loadClassTest, markStats, marksRow, parseMarks, parseMaxMarks,
  saveClassTest, savedInput, DEFAULT_TEST_TITLE, type MarksRow,
} from "@/lib/classTests";
import {
  asVoid, loadClassSession, loadVoidSessions, setClassStatus, VOID_LABEL, type VoidStatus,
} from "@/lib/classStatus";
import { holidaysInMonth, type Holiday } from "@/lib/holidays";
import ClassStatusControl from "./ClassStatusControl";
import NotifyParentsModal, { type NotifyAttendanceRecord } from "./NotifyParentsModal";
import TestMarksNotifyModal from "./TestMarksNotifyModal";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/* ───── TYPES ───── */
type Status = "present" | "absent" | "leave";

interface Student {
  id: string;
  name: string;
  rollNo?: string;
  status: Status;
  /** this month's %, only when the server returned one */
  pct?: number;
  /** students.parent_phone / parent_name — who the "Notify Parents" modal messages */
  parentPhone?: string | null;
  parentName?: string | null;
}

interface SessionTarget {
  batchId: string;
  batchName: string;
  sectionName?: string | null;
  subjectId: string;
  subjectName: string;
  subjectCode?: string;
  timetableSlotId?: string | null;
  sessionId?: string | null;
  studentCount?: number;
  timeSlot?: string;
  room?: string;
  isMarked?: boolean;
  isMine?: boolean;
}

// "ECE-1" or "ECE-1 · Lab A" when the batch is a lab batch of the section
const classLabel = (t: { batchName: string; sectionName?: string | null }) =>
  t.sectionName && t.sectionName !== t.batchName ? `${t.sectionName} · ${t.batchName}` : t.batchName;

/* ───── CONSTANTS ───── */
const STATUS_CFG: Record<Status, { short: string; full: string; on: string; edge: string }> = {
  present: { short: "P", full: "Present", on: "bg-emerald-600 text-white border-emerald-600", edge: "border-l-transparent" },
  absent:  { short: "A", full: "Absent",  on: "bg-red-600 text-white border-red-600",         edge: "border-l-red-500" },
  leave:   { short: "L", full: "Leave",   on: "bg-blue-600 text-white border-blue-600",       edge: "border-l-blue-500" },
};
const STATUSES: Status[] = ["present", "absent", "leave"];

const LOAD_ERROR = "Couldn't load your classes. Check your connection and try again.";
const SHEET_ERROR = "Couldn't load this class. Nothing was changed. Try again.";

function toDateStr(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fromDateStr = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };

const CARD = "rounded-2xl border border-gray-200 bg-white dark:border-white/10 dark:bg-slate-900";
const BTN_PRIMARY = "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#111111] px-4 text-sm font-semibold text-white hover:bg-[#222222] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-[#111111] dark:hover:bg-gray-200";
const BTN_SECONDARY = "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-sm font-semibold text-[#1B1B1B] hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 dark:focus-visible:ring-white";

/* ───── INLINE SVG ICONS ───── */
const Icon = {
  Back: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>,
  ChevL: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>,
  ChevR: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>,
  Check: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>,
  Search: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>,
  Spin: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="animate-spin" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>,
  X: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>,
};

// The teacher dashboard's own header is sticky below 1024 px (TeacherDashboardPage <main> > … > <header>).
// The sheet header sticks just under it instead of sliding behind it. 0 when that header isn't sticky or isn't found.
function useStickyOffset(ref: React.RefObject<HTMLElement>, active: boolean) {
  const [top, setTop] = useState(0);
  useEffect(() => {
    if (!active) return;
    const header = ref.current?.closest("main")?.querySelector("header") as HTMLElement | null;
    if (!header) return;
    const update = () => setTop(getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(header);
    window.addEventListener("resize", update);
    return () => { ro.disconnect(); window.removeEventListener("resize", update); };
  }, [ref, active]);
  return top;
}

// Enter in a marks box jumps to the next student's box (fast entry down the list)
function focusNextMarks(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const boxes = Array.from(document.querySelectorAll<HTMLInputElement>("input[data-marks-input]"));
  const next = boxes[boxes.indexOf(e.currentTarget) + 1];
  if (next) { next.focus(); next.select(); }
}

/* ───── STUDENT ROW ───── */
const StudentRow = memo(({ s, n, onMark, testOn, maxMarks, marks, onMarks }: {
  s: Student; n: number; onMark: (id: string, st: Status) => void;
  /** "Test on this day" is ticked: show the marks box */
  testOn: boolean; maxMarks: number | null; marks: string; onMarks: (id: string, v: string) => void;
}) => {
  const err = testOn ? parseMarks(marks, maxMarks).error : null;
  return (
  <li className={`flex items-center gap-3 border-l-4 px-3 py-2.5 sm:px-4 ${STATUS_CFG[s.status].edge}`}>
    <span className={`w-6 shrink-0 text-right text-xs font-medium tabular-nums text-gray-400 ${testOn ? "hidden sm:block" : ""}`}>{n}</span>
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-semibold text-[#1B1B1B] dark:text-white">{s.name}</p>
      <p className="truncate text-xs text-gray-500 dark:text-slate-400">
        {err ? <span className="font-semibold text-red-700 dark:text-red-300">{err}</span> : <>
          {s.rollNo || "No roll no."}
          {s.pct !== undefined && <> · {s.pct}% this month</>}
        </>}
      </p>
    </div>
    <div role="group" aria-label={`Attendance for ${s.name}`} className="flex shrink-0 gap-1">
      {STATUSES.map(st => {
        const c = STATUS_CFG[st];
        const active = s.status === st;
        return (
          <button key={st} type="button" onClick={() => onMark(s.id, st)} aria-pressed={active} aria-label={c.full}
            className={`h-11 min-w-[44px] rounded-lg border px-2 text-sm font-semibold touch-manipulation select-none sm:min-w-[76px] ${FOCUS} ${
              active ? c.on : "border-gray-200 bg-white text-gray-500 hover:bg-gray-50 dark:border-white/10 dark:bg-slate-900 dark:text-slate-400"
            }`}>
            <span className="sm:hidden">{c.short}</span>
            <span className="hidden sm:inline">{c.full}</span>
          </button>
        );
      })}
    </div>
    {testOn && (
      <input type="text" inputMode="decimal" autoComplete="off" data-marks-input
        value={marks} onChange={e => onMarks(s.id, e.target.value.replace(/[^\d.]/g, ""))} onKeyDown={focusNextMarks}
        placeholder={s.status === "present" ? "—" : "Abs"} aria-invalid={!!err}
        aria-label={`Marks for ${s.name}${maxMarks ? ` out of ${formatMarks(maxMarks)}` : ""}${s.status !== "present" && !marks ? " (absent)" : ""}`}
        className={`h-11 w-14 shrink-0 rounded-lg border px-1 text-center text-sm font-semibold tabular-nums placeholder:font-normal placeholder:text-gray-400 sm:w-20 ${FOCUS} ${
          err ? "border-red-500 bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200" : "border-gray-300 bg-white text-[#1B1B1B] dark:border-white/20 dark:bg-slate-900 dark:text-white"
        }`} />
    )}
  </li>
  );
});
StudentRow.displayName = "StudentRow";

/* ───── SAVES STILL ON THIS DEVICE ───── */
function PendingSaves({ items, onSync, onKeepMine, onDiscard }: {
  items: QueueItem<AttendanceSave>[];
  onSync: () => void;
  onKeepMine: (item: QueueItem<AttendanceSave>) => void;
  onDiscard: (item: QueueItem<AttendanceSave>) => void;
}) {
  if (!items.length) return null;
  return (
    <section className={`${CARD} p-3 sm:p-4`} aria-labelledby="att-pending-title" data-testid="pending-saves">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <h3 id="att-pending-title" className="text-base font-bold">Saved on this device</h3>
        {items.some(i => i.body.state === "pending") && (
          <button type="button" onClick={onSync} className={`${BTN_SECONDARY} shrink-0 ${FOCUS}`}>Sync now</button>
        )}
      </div>
      <ul className="divide-y divide-gray-100 dark:divide-white/5">
        {items.map(item => {
          const s = item.body;
          const when = fromDateStr(s.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
          const diff = s.serverMarks ? countDifferences(s.serverMarks, s.marks) : 0;
          return (
            <li key={item.id} className="px-1 py-3">
              <p className="truncate text-sm font-semibold">{s.subjectName} · {s.classLabel} · {when}</p>
              {s.state === "pending" && <p className="mt-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">Not on the server yet. It will sync when the connection is back.</p>}
              {s.state === "conflict" && (
                <>
                  <p className="mt-0.5 text-xs font-medium text-red-700 dark:text-red-300">
                    Someone else changed this class after you marked it. {diff} mark{diff === 1 ? "" : "s"} differ from yours. Nothing was overwritten.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" onClick={() => onDiscard(item)} className={`${BTN_SECONDARY} ${FOCUS}`}>Use their marks</button>
                    <button type="button" onClick={() => onKeepMine(item)} className={`${BTN_PRIMARY} ${FOCUS}`}>Keep my marks</button>
                  </div>
                </>
              )}
              {s.state === "rejected" && (
                <>
                  <p className="mt-0.5 text-xs font-medium text-red-700 dark:text-red-300">Not saved: {s.note || "The server refused this save."}</p>
                  <button type="button" onClick={() => onDiscard(item)} className={`${BTN_SECONDARY} mt-2 ${FOCUS}`}>Remove from this device</button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════
   MAIN
═══════════════════════════════════════════════════════════ */
export default function TeacherAttendanceView() {
  const { user } = useAuth();
  const name = user?.user_metadata?.full_name || user?.email?.split("@")[0] || "Teacher";

  const [selected, setSelected] = useState<SessionTarget | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [original, setOriginal] = useState<Student[]>([]);
  const [date, setDate] = useState(() => new Date());

  const [confirm, setConfirm] = useState<{
    title: string; msg: string; ok: string; askReason?: boolean;
    /** holiday only: the Indian calendar's holidays of this month, to pick from */
    suggest?: Holiday[];
    fn: (reason?: string) => void;
  } | null>(null);
  const [reasonDraft, setReasonDraft] = useState("");
  /** migration 76 is on the database (else no Holiday / Cancelled) */
  const [statusAvail, setStatusAvail] = useState(false);
  /** the open class is a holiday / cancelled */
  const [voided, setVoided] = useState<{ status: VoidStatus; note: string } | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  /** session id → holiday / cancelled, for the day's class list */
  const [voidDay, setVoidDay] = useState<Record<string, VoidStatus>>({});
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Status | "all">("all");
  const [saving, setSaving] = useState(false);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  /** the server has marks for this class + date */
  const [hasSaved, setHasSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  /** the current marks are on this device, not on the server yet */
  const [queuedLocal, setQueuedLocal] = useState(false);
  const queued = useAttendanceQueue(user?.id);
  /** the server's marks when this class was opened: what a later sync compares against */
  const baseMarks = useRef<Marks>({});
  const queuedMarks = useRef<Marks>({});
  const seenQueued = useRef(false);
  // Attendance exactly as the server holds it — what "Notify Parents" messages about, so editing the sheet
  // afterwards can't send a parent a status the server doesn't have.
  const [savedSheet, setSavedSheet] = useState<Student[] | null>(null);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [instName, setInstName] = useState("");

  // ── Test marks of this class + day (lib/classTests.ts) ──
  /** migration 49 is on the database (else the tick is hidden) */
  const [testAvail, setTestAvail] = useState(false);
  const [testOn, setTestOn] = useState(false);
  const [testTitle, setTestTitle] = useState("");
  const [testMax, setTestMax] = useState("");
  /** student id → the marks box text */
  const [marksIn, setMarksIn] = useState<Record<string, string>>({});
  /** what the server holds (id null = no test saved for this class + day) */
  const [testSaved, setTestSaved] = useState<{
    id: string | null; title: string; max: string; marks: Record<string, string>;
    /** saved as absent for the test (the box shows blank) — what "Send marks to parents" tells */
    absent: Record<string, boolean>;
  }>({ id: null, title: "", max: "", marks: {}, absent: {} });
  const [marksNotifyOpen, setMarksNotifyOpen] = useState(false);
  const maxInputRef = useRef<HTMLInputElement>(null);

  const [instId, setInstId] = useState<string | null>(null);
  const [noInstitute, setNoInstitute] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionTarget[]>([]);
  const [assigns, setAssigns] = useState<SessionTarget[]>([]);
  // batch_id → class teacher (proctor) name, so the teacher knows who receives the marks
  const [classTeachers, setClassTeachers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [pickBatch, setPickBatch] = useState("");
  const [pickSubj, setPickSubj] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const stickyTop = useStickyOffset(sheetRef, !!selected);

  // ── Load data (scope decided by the server from the caller's role) ──
  const load = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    setLoadError(null);
    try {
      let targetInstId: string | null = null;

      const { data: mem, error: memErr } = await supabase.from("institute_members")
        .select("institute_id")
        .eq("user_id", user.id)
        .eq("status", "active")
        .limit(1)
        .maybeSingle();
      if (memErr) throw memErr;

      if (mem?.institute_id) {
        targetInstId = mem.institute_id;
      } else {
        const { data: ownedInst, error: ownErr } = await supabase.from("institutes")
          .select("id").eq("owner_id", user.id).limit(1).maybeSingle();
        if (ownErr) throw ownErr;
        targetInstId = ownedInst?.id ?? null;
      }

      setNoInstitute(!targetInstId);
      if (!targetInstId) { setSessions([]); setAssigns([]); setLoading(false); return; }
      setInstId(targetInstId);
      // Signs the parent message. Optional: the modal falls back to a generic name.
      supabase.from("institutes").select("name").eq("id", targetInstId).maybeSingle()
        .then(({ data }) => setInstName(data?.name || ""));
      const ds = toDateStr(date);

      const [sessRes, tgtRes, ctRes, voids] = await Promise.all([
        // 1. My timetable sessions for the selected date (server auto-generates them)
        supabase.rpc("get_teacher_day_sessions", { p_institute_id: targetInstId, p_date: ds }),
        // 2. Classes I'm allowed to mark (manual pick)
        supabase.rpc("get_my_teaching_targets", { p_institute_id: targetInstId }),
        // 3. Who is the class teacher (proctor) of each of my classes — proctor_dashboard.sql
        supabase.rpc("get_my_class_teachers", { p_institute_id: targetInstId }),
        loadVoidSessions(targetInstId, ds),
      ]);
      setVoidDay(voids);
      // An empty list after a failed call would read as "no classes assigned"; show the failure instead.
      if (sessRes.error) throw sessRes.error;
      if (tgtRes.error) throw tgtRes.error;
      if (ctRes.error) console.error("get_my_class_teachers:", ctRes.error); // names only; the page works without them
      const ct: Record<string, string> = {};
      (ctRes.data || []).forEach((r: any) => {
        if (r.proctor_user_id) ct[r.batch_id] = r.proctor_user_id === user.id ? "you" : (r.proctor_name || "—");
      });
      setClassTeachers(ct);

      setSessions((sessRes.data || []).map((r: any): SessionTarget => ({
        batchId: r.batch_id, batchName: r.batch_name, sectionName: r.section_name,
        subjectId: r.subject_id, subjectName: r.subject_name, subjectCode: r.subject_code || undefined,
        timetableSlotId: r.timetable_slot_id, sessionId: r.session_id,
        studentCount: Number(r.student_count) || 0,
        timeSlot: r.start_time ? String(r.start_time).slice(0, 5) : undefined,
        room: r.room || undefined, isMarked: r.is_marked, isMine: true,
      })));

      setAssigns((tgtRes.data || []).map((r: any): SessionTarget => ({
        batchId: r.batch_id, batchName: r.batch_name, sectionName: r.section_name,
        subjectId: r.subject_id, subjectName: r.subject_name, subjectCode: r.subject_code || undefined,
        studentCount: Number(r.student_count) || 0, isMine: !!r.is_mine,
      })));
    } catch (e) {
      console.error("attendance load:", e);
      setLoadError(LOAD_ERROR);
    }
    setLoading(false);
  }, [user?.id, date]);

  useEffect(() => { load(); }, [load]);

  const batches = useMemo(() => {
    const m = new Map<string, { nm: string; mine: boolean }>();
    assigns.forEach(a => {
      const cur = m.get(a.batchId);
      if (!cur) m.set(a.batchId, { nm: classLabel(a), mine: !!a.isMine });
      else if (a.isMine) cur.mine = true;
    });
    return Array.from(m, ([id, v]) => ({ id, ...v }));
  }, [assigns]);
  const myBatches = useMemo(() => batches.filter(b => b.mine), [batches]);
  const otherBatches = useMemo(() => batches.filter(b => !b.mine), [batches]);
  const todayStr = toDateStr(new Date());
  const isToday = toDateStr(date) === todayStr;
  const isFuture = toDateStr(date) > todayStr;
  const myCount = useMemo(() => assigns.filter(a => a.isMine).length, [assigns]);

  const subjects = useMemo(() => assigns.filter(a => a.batchId === pickBatch), [assigns, pickBatch]);

  // Auto-select subject if batch only has one subject
  useEffect(() => {
    if (pickBatch && subjects.length === 1 && (!pickSubj || pickSubj !== subjects[0].subjectId)) {
      setPickSubj(subjects[0].subjectId);
    }
  }, [pickBatch, subjects, pickSubj]);

  // ── Open session ──
  const open = useCallback(async (t: SessionTarget) => {
    setSelected(t); setStudents([]); setOriginal([]); setDirty(false); setSearch(""); setFilter("all");
    setLastSaved(null); setSaveError(null); setSheetError(null); setHasSaved(false);
    setSavedSheet(null); setNotifyOpen(false); setMarksNotifyOpen(false); setLoadingSheet(true);
    setQueuedLocal(false); seenQueued.current = false; baseMarks.current = {};
    setStatusAvail(false); setVoided(null);
    setTestAvail(false); setTestOn(false); setTestTitle(""); setTestMax(""); setMarksIn({});
    setTestSaved({ id: null, title: "", max: "", marks: {}, absent: {} });
    try {
      const ds = toDateStr(date);
      // Every member of the batch (student_batches = main + lab + extra batches, migration 33) — the same list
      // get_class_roster / save_class_attendance use since 34. students.batch_id alone misses extra-batch students.
      const { data: stuRows, error: stuErr } = await supabase.from("students")
        .select("id, name, roll_no, parent_phone, parent_name, student_batches!inner(batch_id)")
        .eq("student_batches.batch_id", t.batchId).eq("is_active", true).order("roll_no");
      if (stuErr) throw stuErr;
      const stu = (stuRows || []).map(({ student_batches: _sb, ...s }) => s);
      if (!stu?.length) { setLoadingSheet(false); return; }

      const cs = await loadClassSession(t.batchId, t.subjectId, ds, { sessionId: t.sessionId, slotId: t.timetableSlotId, userId: user?.id });
      const sid = cs.session?.id ?? t.sessionId ?? null;
      const off = asVoid(cs.session?.status);
      setStatusAvail(cs.available);
      setVoided(off ? { status: off, note: cs.session?.status_note || "" } : null);
      const saved: Record<string, Status> = {};
      if (sid) {
        // must succeed: without the saved marks everyone would show as Present, and a save would overwrite them
        const { data: recs, error: recErr } = await supabase.from("attendance_records").select("student_id, status").eq("session_id", sid);
        if (recErr) throw recErr;
        recs?.forEach((r: any) => { saved[r.student_id] = r.status as Status; });
      }

      // this month's %: optional, shown only when the server returns it
      const pctMap: Record<string, number> = {};
      try {
        const { data: mon } = await supabase.rpc("get_monthly_attendance", {
          p_batch_id: t.batchId, p_month: date.getMonth() + 1, p_year: date.getFullYear(), p_subject_id: t.subjectId,
        });
        mon?.forEach((m: any) => {
          // the RPC returns 0.00 when no class was held this month: that is "no data", not 0%
          const held = Number(m.total_held), p = Number(m.percentage);
          if (held > 0 && m.percentage !== null && Number.isFinite(p)) pctMap[m.student_id] = Math.round(p);
        });
      } catch { /* the sheet works without it */ }

      // the day's test: must load too (a save after a failed load would wipe the saved marks); missing tables = feature off
      const ct = await loadClassTest(t.batchId, t.subjectId, ds);
      if (ct.available) {
        const savedTest = {
          id: ct.test?.id ?? null, title: ct.test?.title ?? "", max: ct.test ? formatMarks(ct.test.maxMarks) : "",
          marks: Object.fromEntries(stu.map((s: any) => [s.id, savedInput(ct.results[s.id])])) as Record<string, string>,
          absent: Object.fromEntries(stu.map((s: any) => [s.id, !!ct.results[s.id]?.absent])) as Record<string, boolean>,
        };
        setTestAvail(true); setTestSaved(savedTest);
        setTestOn(!!savedTest.id); setTestTitle(savedTest.title); setTestMax(savedTest.max); setMarksIn(savedTest.marks);
      }

      // marks still waiting on this device win over the server's, and keep the starting point they were made from
      const local = user?.id ? await getQueuedSave(user.id, attendanceKey(t.batchId, t.subjectId, ds, t.timetableSlotId)) : null;
      const waiting = !off && local?.body.state === "pending" ? local.body : null;

      const loaded: Student[] = stu.map((s: any) => ({
        id: s.id, name: s.name, rollNo: s.roll_no || undefined,
        status: waiting?.marks[s.id] || saved[s.id] || "present", pct: pctMap[s.id],
        parentPhone: s.parent_phone, parentName: s.parent_name,
      }));
      setStudents(loaded); setOriginal(loaded.map(s => ({ ...s })));
      setHasSaved(Object.keys(saved).length > 0);
      baseMarks.current = waiting ? waiting.base : saved;
      if (waiting) { queuedMarks.current = waiting.marks; setQueuedLocal(true); }
      // Marks the server already holds can be notified without re-saving (Save is disabled when nothing changed).
      // "Notify Parents" uses the server's marks only — never marks still waiting on this device.
      if (Object.keys(saved).length) setSavedSheet(loaded.map(s => ({ ...s, status: saved[s.id] || "present" })));
      if (sid) setSelected(prev => (prev ? { ...prev, sessionId: sid } : prev));
    } catch (e) {
      console.error("attendance sheet:", e);
      setStudents([]);
      setSheetError(SHEET_ERROR);
    }
    setLoadingSheet(false);
  }, [date, user?.id]);

  const openManual = useCallback(() => {
    const t = assigns.find(a => a.batchId === pickBatch && a.subjectId === pickSubj);
    if (!t) { toast.info("Pick a class and a subject first"); return; }
    open(t);
  }, [assigns, pickBatch, pickSubj, open]);

  // ── Test marks: what changed, what's wrong ──
  const maxParsed = useMemo(() => parseMaxMarks(testMax), [testMax]);
  const maxValue = testOn ? maxParsed.value : null;
  const marksChanged = useMemo(
    () => students.some(s => (marksIn[s.id] ?? "").trim() !== (testSaved.marks[s.id] ?? "").trim()),
    [students, marksIn, testSaved.marks]);
  const testDirty = testAvail && (testOn !== !!testSaved.id
    || (testOn && (testTitle.trim() !== testSaved.title || testMax.trim() !== testSaved.max || marksChanged)));
  /** why the marks can't be saved as they are (null = fine) */
  const testProblem = !testOn ? null
    : maxParsed.error ? maxParsed.error
    : students.some(s => parseMarks(marksIn[s.id] ?? "", maxValue).error) ? "Fix the marks shown in red"
    : null;
  const stats = useMemo(() => (testOn ? markStats(students, marksIn, maxValue) : null), [testOn, students, marksIn, maxValue]);

  const attUnsaved = !voided && (dirty || (!hasSaved && !queuedLocal && students.length > 0 && !sheetError));
  const unsaved = attUnsaved || testDirty;
  const back = useCallback(() => {
    if (unsaved && !isFuture) {
      setConfirm({
        title: "Leave without saving?",
        msg: attUnsaved
          ? `Attendance${testDirty ? " and test marks" : ""} for this class ${testDirty ? "are" : "is"} not saved. If you leave now, nothing is recorded.`
          : "The test marks are not saved. If you leave now, they are lost.",
        ok: "Leave without saving",
        fn: () => { setSelected(null); setDirty(false); load(); },
      });
    } else { setSelected(null); load(); }
  }, [unsaved, attUnsaved, testDirty, isFuture, load]);

  const mark = useCallback((id: string, st: Status) => { setStudents(p => p.map(s => s.id === id ? { ...s, status: st } : s)); setDirty(true); }, []);
  const setMark = useCallback((id: string, v: string) => setMarksIn(p => (p[id] === v ? p : { ...p, [id]: v })), []);

  const markAll = useCallback(() => {
    setConfirm({ title: "Mark everyone present?", msg: `All ${students.length} students will be set to Present. You still need to save.`, ok: "Mark all present",
      fn: () => { setStudents(p => p.map(s => ({ ...s, status: "present" as Status }))); setDirty(true); }
    });
  }, [students.length]);

  // Tick = this day had a test. Unticking a SAVED test asks first; it is deleted only on Save.
  const toggleTest = useCallback(() => {
    if (testOn) {
      if (testSaved.id) {
        const n = Object.values(testSaved.marks).filter(Boolean).length;
        setConfirm({
          title: "Remove this test?",
          msg: `"${testSaved.title}"${n ? ` and its ${n} mark${n === 1 ? "" : "s"}` : ""} will be deleted when you save. Ticked off by mistake? Tick it again before saving.`,
          ok: "Remove test",
          fn: () => setTestOn(false),
        });
      } else setTestOn(false);
      return;
    }
    setTestOn(true);
    if (!testTitle.trim()) setTestTitle(`${date.toLocaleDateString("en-IN", { weekday: "long" })} test`);
    if (!testMax.trim()) setTimeout(() => maxInputRef.current?.focus(), 0);
  }, [testOn, testSaved, testTitle, testMax, date]);

  const undo = useCallback(() => {
    if (original.length) { setStudents(original.map(s => ({ ...s }))); setDirty(false); }
    setTestOn(!!testSaved.id); setTestTitle(testSaved.title); setTestMax(testSaved.max); setMarksIn(testSaved.marks);
  }, [original, testSaved]);

  const canSave = !!selected && students.length > 0 && !saving && !isFuture && !sheetError && !testProblem && !voided && !statusBusy
    && (dirty || (!hasSaved && !queuedLocal) || testDirty);

  const save = useCallback(async () => {
    if (!selected || !instId || !user?.id) return;
    if (isFuture) { setSaveError("You can't mark attendance for a future date."); return; }
    if (testProblem) { setSaveError(testProblem); return; }
    const needAtt = dirty || (!hasSaved && !queuedLocal);
    // a blank marks box means "absent" only for Absent / Leave students, so an attendance change re-sends the marks
    const needTest = testDirty || (testAvail && testOn && dirty);
    setSaving(true);
    setSaveError(null);
    const ds = toDateStr(date);
    const done: string[] = [];
    let attOnServer = !needAtt;

    if (needAtt) {
      const marks: Marks = {};
      students.forEach(s => { marks[s.id] = s.status; });
      const draft: AttendanceSave = {
        key: attendanceKey(selected.batchId, selected.subjectId, ds, selected.timetableSlotId),
        instituteId: instId, batchId: selected.batchId, subjectId: selected.subjectId, date: ds,
        slotId: selected.timetableSlotId ?? null, sessionId: selected.sessionId ?? null,
        marks, base: baseMarks.current,
        subjectName: selected.subjectName, classLabel: classLabel(selected), state: "pending",
      };

      await waitForFlush();
      const res = navigator.onLine ? await sendAttendance(draft) : { kind: "retry" as const, message: "No internet connection" };

      if (res.kind === "ok") {
        // this save was made on top of what the server has now, so it replaces anything waiting for this class
        const old = await getQueuedSave(user.id, draft.key);
        if (old) await discardQueuedSave(old.id);
        baseMarks.current = marks; seenQueued.current = false; setQueuedLocal(false);
        setSelected(prev => (prev ? { ...prev, sessionId: res.sessionId, isMarked: true } : prev));
        setOriginal(students.map(s => ({ ...s }))); setDirty(false); setHasSaved(true);
        setSavedSheet(students.map(s => ({ ...s })));
        attOnServer = true;
        done.push("attendance");
      } else if (res.kind === "retry") {
        try {
          await queueAttendanceSave(user.id, draft);
          queuedMarks.current = marks; seenQueued.current = false; setQueuedLocal(true);
          setOriginal(students.map(s => ({ ...s }))); setDirty(false);
          toast.info("No connection. Attendance saved on this device, it will sync on its own.");
        } catch {
          // no IndexedDB / WebCrypto / space: say it plainly rather than keep the marks unencrypted
          setSaveError(`${res.message}. This browser can't keep it offline, keep this page open`);
          toast.error("Attendance not saved");
          setSaving(false);
          return;
        }
      } else {
        setSaveError(res.message || "Save failed");
        toast.error("Attendance not saved");
        setSaving(false);
        return;
      }
    }

    if (needTest) {
      if (!attOnServer) {
        // attendance went to this device (no connection): marks aren't kept offline, they stay on screen
        setSaveError("Test marks need an internet connection. They are still here: tap Save again when you're online");
      } else {
        try {
          if (testOn && maxValue != null) {
            const rows = students.map(s => marksRow(s.id, marksIn[s.id] ?? "", s.status, maxValue)).filter((r): r is MarksRow => !!r);
            const title = testTitle.trim() || DEFAULT_TEST_TITLE;
            const id = await saveClassTest({
              instituteId: instId, batchId: selected.batchId, subjectId: selected.subjectId, date: ds,
              title, maxMarks: maxValue, rows,
            });
            // what the server now holds, written the way a reload would show it ("12.50" → "12.5")
            const shown = Object.fromEntries(students.map(s => [s.id, formatMarks(parseMarks(marksIn[s.id] ?? "", maxValue).value)]));
            setTestSaved({ id, title, max: formatMarks(maxValue), marks: shown, absent: Object.fromEntries(rows.map(r => [r.student_id, r.absent])) });
            setTestTitle(title); setTestMax(formatMarks(maxValue)); setMarksIn(shown);
            done.push("marks");
          } else if (!testOn && testSaved.id) {
            await deleteClassTest(testSaved.id);
            setTestSaved({ id: null, title: "", max: "", marks: {}, absent: {} });
            setTestTitle(""); setTestMax(""); setMarksIn({});
            done.push("test removed");
          }
        } catch (e) {
          console.error("class test save:", e);
          const why = classTestErrorText(e);
          setSaveError(done.includes("attendance") ? `Attendance saved, but marks were not: ${why}` : why);
          toast.error("Marks not saved");
        }
      }
    }

    if (done.length) {
      setLastSaved(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }));
      const ctName = PROCTOR_UI_ENABLED && done.includes("attendance") ? classTeachers[selected.batchId] : undefined;
      const what = done.join(" + ");
      toast.success(`Saved${what === "attendance" ? "" : ` ${what}`}: ${selected.subjectName} · ${classLabel(selected)}${ctName && ctName !== "you" ? ` · sent to ${ctName}` : ""}`);
    }
    setSaving(false);
  }, [students, selected, instId, date, isFuture, classTeachers, user?.id, dirty, hasSaved, queuedLocal,
      testProblem, testDirty, testAvail, testOn, maxValue, marksIn, testTitle, testSaved.id]);

  // ── Holiday / Cancelled / back to "Class held" ──
  const applyStatus = useCallback(async (status: VoidStatus | "held", reason?: string) => {
    if (!selected || !instId || !user?.id) return;
    if (!navigator.onLine) { toast.error("Holiday and Cancelled need an internet connection."); return; }
    const ds = toDateStr(date);
    setStatusBusy(true);
    setSaveError(null);
    try {
      await waitForFlush();
      const sid = await setClassStatus({
        instituteId: instId, batchId: selected.batchId, subjectId: selected.subjectId, date: ds, status,
        slotId: selected.timetableSlotId, sessionId: selected.sessionId, note: reason,
      });
      if (status !== "held") {
        // a save still waiting on this device would turn it back into a held class when it syncs
        const old = await getQueuedSave(user.id, attendanceKey(selected.batchId, selected.subjectId, ds, selected.timetableSlotId)).catch(() => null);
        if (old) await discardQueuedSave(old.id);
      }
      toast.success(status === "held" ? "Class is counted again" : `Marked as ${VOID_LABEL[status].toLowerCase()}`);
      await open({ ...selected, sessionId: sid ?? selected.sessionId });
    } catch (e: any) {
      console.error("class status:", e);
      toast.error(`Not changed: ${e?.message || "try again"}`);
    }
    setStatusBusy(false);
  }, [selected, instId, user?.id, date, open]);

  const askVoid = useCallback((status: VoidStatus) => {
    if (!selected) return;
    const label = VOID_LABEL[status];
    const msg = [
      `${selected.subjectName} · ${classLabel(selected)} will not count in anyone's attendance.`,
      !voided && hasSaved ? "The saved marks are set aside; choosing \"Class held\" brings them back." : "",
      queuedLocal ? "The marks waiting on this device will be removed." : dirty ? "Your unsaved changes will be dropped." : "",
      testSaved.id ? "The test saved on this day stays." : "",
    ].filter(Boolean).join(" ");
    // the day's holiday (if the calendar has one) is pre-filled; the teacher can pick another or type their own
    const ds = toDateStr(date);
    setReasonDraft(status === "holiday" ? (holidaysInMonth(ds).find(h => h.date === ds)?.name ?? "") : "");
    setConfirm({ title: `Mark as ${label.toLowerCase()}?`, msg, ok: `Mark as ${label.toLowerCase()}`, askReason: true,
      suggest: status === "holiday" ? holidaysInMonth(ds) : undefined,
      fn: reason => { applyStatus(status, reason); } });
  }, [selected, voided, hasSaved, queuedLocal, dirty, testSaved.id, applyStatus]);

  // The save waiting for the open class has reached the server.
  useEffect(() => {
    if (!queuedLocal || !selected) return;
    const key = attendanceKey(selected.batchId, selected.subjectId, toDateStr(date), selected.timetableSlotId);
    if (queued.some(i => i.body.key === key)) { seenQueued.current = true; return; }
    if (!seenQueued.current) return; // the list hasn't caught up with the new save yet
    baseMarks.current = queuedMarks.current;
    seenQueued.current = false;
    setQueuedLocal(false); setHasSaved(true);
    // the server now holds the synced marks, so "Notify Parents" can use them
    setSavedSheet(students.map(s => ({ ...s, status: queuedMarks.current[s.id] || "present" })));
    setLastSaved(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }));
  }, [queued, queuedLocal, selected, date, students]);

  // The class list's "Marked" badges are stale after a sync.
  const queuedCount = queued.length;
  const prevQueuedCount = useRef(queuedCount);
  useEffect(() => {
    if (queuedCount < prevQueuedCount.current && !selected) load();
    prevQueuedCount.current = queuedCount;
  }, [queuedCount, selected, load]);

  const syncNow = useCallback(() => {
    if (!user?.id) return;
    if (!navigator.onLine) { toast.info("Still no connection. It will sync on its own."); return; }
    flushAttendanceQueue(user.id).then(r => {
      if (r.waiting) toast.info("Couldn't reach the server yet. It will keep trying.");
    });
  }, [user?.id]);

  const keepMine = useCallback((item: QueueItem<AttendanceSave>) => {
    if (!user?.id) return;
    setConfirm({
      title: "Keep your marks?",
      msg: `Your marks will replace what is saved for ${item.body.subjectName} · ${item.body.classLabel}, including the other person's changes. The change is logged.`,
      ok: "Keep my marks",
      fn: () => { keepMyMarks(user.id, item).then(syncNow).catch(() => toast.error("Couldn't update this save. Try again.")); },
    });
  }, [user?.id, syncNow]);

  const discard = useCallback((item: QueueItem<AttendanceSave>) => {
    setConfirm({
      title: "Remove your marks from this device?",
      msg: `Your marks for ${item.body.subjectName} · ${item.body.classLabel} will be deleted. What is on the server stays as it is.`,
      ok: "Remove my marks",
      fn: () => { discardQueuedSave(item.id); },
    });
  }, []);

  // Keyboard shortcuts (not while the confirm dialog is open; it handles its own keys)
  useEffect(() => {
    if (!selected || confirm) return;
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); if (canSave) save(); }
      // defaultPrevented: the dialog already used this Escape to close itself (else it would reopen at once)
      if (e.key === "Escape" && !e.defaultPrevented) back();
      if ((e.ctrlKey || e.metaKey) && e.key === "f") { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [selected, confirm, canSave, save, back]);

  // Filtered students
  const filtered = useMemo(() => {
    let f = students;
    if (filter !== "all") f = f.filter(s => s.status === filter);
    if (search.trim()) { const q = search.toLowerCase(); f = f.filter(s => s.name.toLowerCase().includes(q) || (s.rollNo || "").toLowerCase().includes(q)); }
    return f;
  }, [students, filter, search]);
  const position = useMemo(() => new Map(students.map((s, i) => [s.id, i + 1])), [students]);

  const pCount = useMemo(() => students.filter(s => s.status === "present").length, [students]);
  const aCount = useMemo(() => students.filter(s => s.status === "absent").length, [students]);
  const lCount = useMemo(() => students.filter(s => s.status === "leave").length, [students]);
  const pct = students.length ? Math.round((pCount / students.length) * 100) : 0;
  const changed = useMemo(() => dirty ? students.reduce((a, s, i) => s.status !== original[i]?.status ? a + 1 : a, 0) : 0, [students, original, dirty]);
  // Counted on the saved sheet, not the live one, so the button's N matches what parents would be told.
  const savedAbsent = useMemo(() => (savedSheet || []).filter(s => s.status === "absent").length, [savedSheet]);

  const confirmDialog = (
    <AlertDialog open={!!confirm} onOpenChange={o => { if (!o) setConfirm(null); }}>
      <AlertDialogContent className="max-w-[calc(100vw-32px)] rounded-2xl sm:max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
          <AlertDialogDescription>{confirm?.msg}</AlertDialogDescription>
        </AlertDialogHeader>
        {confirm?.askReason && (
          <div className="space-y-2">
            {confirm.suggest && (
              <select aria-label="Indian calendar holiday"
                value={confirm.suggest.some(h => h.name === reasonDraft) ? reasonDraft : ""}
                onChange={e => { if (e.target.value) setReasonDraft(e.target.value); }}
                className={`min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-slate-900 ${FOCUS}`}>
                <option value="">Pick a holiday from the Indian calendar…</option>
                {confirm.suggest.map(h => (
                  <option key={`${h.date}-${h.name}`} value={h.name}>
                    {new Date(`${h.date}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} · {h.name}{h.isPublic ? "" : " (festival)"}
                  </option>
                ))}
              </select>
            )}
            <input type="text" maxLength={120} aria-label="Reason" value={reasonDraft} onChange={e => setReasonDraft(e.target.value)}
              placeholder={confirm.suggest ? "Or type your own, e.g. Diwali break" : "Reason (optional), e.g. Diwali"}
              className={`min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-slate-900 ${FOCUS}`} />
          </div>
        )}
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="min-h-[44px] rounded-xl">Cancel</AlertDialogCancel>
          <AlertDialogAction className="min-h-[44px] rounded-xl bg-[#111111] text-white hover:bg-[#222222]"
            onClick={() => { const fn = confirm?.fn; setConfirm(null); fn?.(reasonDraft.trim() || undefined); }}>
            {confirm?.ok}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  /* ═══ CLASS LIST ═══ */
  if (!selected) {
    const dateLabel = date.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short", year: "numeric" });
    return (
      <div className="att-root space-y-4 text-[#1B1B1B] dark:text-white">
        {confirmDialog}
        <PendingSaves items={queued} onSync={syncNow} onKeepMine={keepMine} onDiscard={discard} />

        {/* Date */}
        <div className={`${CARD} flex items-center gap-2 p-2 sm:p-3`}>
          <button type="button" onClick={() => setDate(d => addDays(d, -1))} aria-label="Previous day" className={`${BTN_SECONDARY} w-11 shrink-0 px-0 ${FOCUS}`}><Icon.ChevL /></button>
          <label className="min-w-0 flex-1 text-center">
            <span className="block truncate text-sm font-semibold">{isToday ? `Today · ${dateLabel}` : dateLabel}</span>
            <input type="date" value={toDateStr(date)} onChange={e => { if (e.target.value) setDate(fromDateStr(e.target.value)); }}
              aria-label="Attendance date"
              className={`mt-0.5 rounded-md bg-transparent text-center text-xs text-gray-500 dark:text-slate-400 ${FOCUS}`} />
          </label>
          <button type="button" onClick={() => setDate(d => addDays(d, 1))} aria-label="Next day" className={`${BTN_SECONDARY} w-11 shrink-0 px-0 ${FOCUS}`}><Icon.ChevR /></button>
          {!isToday && <button type="button" onClick={() => setDate(new Date())} className={`${BTN_SECONDARY} shrink-0 ${FOCUS}`}>Today</button>}
        </div>

        {loadError ? (
          <div role="alert" className={`${CARD} p-4`}>
            <p className="text-sm font-semibold">{loadError}</p>
            <button type="button" onClick={load} className={`${BTN_PRIMARY} mt-3 ${FOCUS}`}>Try again</button>
          </div>
        ) : noInstitute && !loading ? (
          <div className={`${CARD} p-4`}>
            <p className="text-sm font-semibold">You're not part of an institute yet</p>
            <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">Attendance works for classes in an institute. Join yours with the code from your {HOD_ENABLED ? "admin or HOD" : "admin"}.</p>
            <Link to="/join-institute" className={`${BTN_PRIMARY} mt-3 ${FOCUS}`}>Join an institute</Link>
          </div>
        ) : (
          <>
            {/* The day's classes */}
            <section className={`${CARD} p-3 sm:p-4`} aria-labelledby="att-day-title">
              <div className="mb-2 flex items-baseline justify-between gap-2 px-1">
                <h3 id="att-day-title" className="text-base font-bold">{isToday ? "Today's classes" : "Classes on this day"}</h3>
                {!loading && <span className="text-xs text-gray-500 dark:text-slate-400">{sessions.length} scheduled · {myCount} assigned</span>}
              </div>
              {loading ? <p className="px-1 py-4 text-sm text-gray-500" aria-busy="true">Loading classes…</p>
              : sessions.length === 0 ? (
                <p className="px-1 py-3 text-sm text-gray-500 dark:text-slate-400">
                  No timetable classes on this day.{assigns.length ? " Pick a class below to mark it." : ""}
                </p>
              ) : (
                <ul className="divide-y divide-gray-100 dark:divide-white/5">
                  {sessions.map((s, i) => (
                    <li key={s.sessionId || `${s.batchId}-${s.subjectId}-${i}`}>
                      <button type="button" onClick={() => open(s)}
                        className={`flex w-full items-center gap-3 rounded-xl px-1 py-3 text-left hover:bg-gray-50 dark:hover:bg-slate-800 ${FOCUS}`}>
                        <span className="w-12 shrink-0 text-sm font-semibold tabular-nums text-gray-500 dark:text-slate-400">{s.timeSlot || "—"}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{s.subjectName}</span>
                          <span className="block truncate text-xs text-gray-500 dark:text-slate-400">
                            {classLabel(s)}{s.room ? ` · Room ${s.room}` : ""} · {s.studentCount} students
                            {PROCTOR_UI_ENABLED && classTeachers[s.batchId] ? ` · Class teacher: ${classTeachers[s.batchId]}` : ""}
                          </span>
                        </span>
                        {s.sessionId && voidDay[s.sessionId]
                          ? <span className="shrink-0 rounded-full bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600 dark:bg-slate-800 dark:text-slate-300">{VOID_LABEL[voidDay[s.sessionId]]}</span>
                          : queued.some(q => q.body.key === attendanceKey(s.batchId, s.subjectId, toDateStr(date), s.timetableSlotId))
                          ? <span className="shrink-0 rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">On this device</span>
                          : s.isMarked
                          ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"><Icon.Check />Marked</span>
                          : <span className="shrink-0 rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">Not marked</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Manual pick */}
            <section className={`${CARD} p-3 sm:p-4`} aria-labelledby="att-pick-title">
              <h3 id="att-pick-title" className="px-1 text-base font-bold">Mark another class</h3>
              <p className="mb-3 mt-0.5 px-1 text-sm text-gray-500 dark:text-slate-400">
                {isFuture ? "Future date: you can open a class, but not mark it." : "Only classes you are allowed to mark are listed."}
              </p>
              {!loading && assigns.length === 0 ? (
                <div className="rounded-xl bg-gray-50 px-4 py-4 dark:bg-slate-800">
                  <p className="text-sm font-semibold">No classes assigned to you yet</p>
                  <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">{HOD_ENABLED ? "Ask your HOD to assign you a subject in a section." : "Ask your admin to assign you a batch (Teachers → 📚 Batches)."}</p>
                </div>
              ) : (
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block px-1 text-xs font-semibold text-gray-500 dark:text-slate-400">Class</span>
                  <select value={pickBatch} onChange={e => { setPickBatch(e.target.value); setPickSubj(""); }}
                    className={`min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-slate-900 ${FOCUS}`}>
                    <option value="">Choose a class…</option>
                    {otherBatches.length === 0
                      ? myBatches.map(b => <option key={b.id} value={b.id}>{b.nm}</option>)
                      : <>
                          {myBatches.length > 0 && <optgroup label="My classes">{myBatches.map(b => <option key={b.id} value={b.id}>{b.nm}</option>)}</optgroup>}
                          <optgroup label={HOD_ENABLED ? "Other classes (HOD / admin access)" : "Other classes (admin access)"}>{otherBatches.map(b => <option key={b.id} value={b.id}>{b.nm}</option>)}</optgroup>
                        </>}
                  </select>
                </label>
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block px-1 text-xs font-semibold text-gray-500 dark:text-slate-400">Subject</span>
                  <select value={pickSubj} onChange={e => setPickSubj(e.target.value)} disabled={!pickBatch}
                    className={`min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3 text-sm disabled:opacity-50 dark:border-white/10 dark:bg-slate-900 ${FOCUS}`}>
                    <option value="">Choose a subject…</option>
                    {subjects.map(s => <option key={s.subjectId} value={s.subjectId}>{s.subjectName}{s.subjectCode ? ` (${s.subjectCode})` : ""}</option>)}
                  </select>
                </label>
                <button type="button" onClick={openManual} disabled={!pickBatch || !pickSubj} className={`${BTN_PRIMARY} shrink-0 ${FOCUS}`}>
                  Open class
                </button>
              </div>
              )}
            </section>
          </>
        )}
      </div>
    );
  }

  /* ═══ ATTENDANCE SHEET ═══ */
  const statusLine = saving ? { text: "Saving…", tone: "text-amber-700 dark:text-amber-300" }
    : saveError ? { text: `Not saved: ${saveError.replace(/\.+$/, "")}. Try Save again.`, tone: "text-red-700 dark:text-red-300" }
    : isFuture ? { text: "Future date: view only.", tone: "text-gray-500" }
    : dirty ? { text: `${changed} change${changed === 1 ? "" : "s"} not saved yet${testDirty ? " (+ test marks)" : ""}`, tone: "text-amber-700 dark:text-amber-300" }
    : testDirty && (hasSaved || queuedLocal) ? {
        text: testProblem ? `Marks can't be saved yet: ${testProblem}.` : testOn ? "Test marks not saved yet." : "The test will be removed when you save.",
        tone: testProblem ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300" }
    : queuedLocal ? (queued.some(q => q.body.key === attendanceKey(selected.batchId, selected.subjectId, toDateStr(date), selected.timetableSlotId) && q.body.state !== "pending")
        ? { text: "This save couldn't sync. Go back to your classes to sort it out.", tone: "text-red-700 dark:text-red-300" }
        : { text: "Saved on this device, not on the server yet. It will sync when the connection is back.", tone: "text-amber-700 dark:text-amber-300" })
    : !hasSaved ? { text: "Not saved yet. Everyone starts as Present: mark who is absent or on leave, then Save.", tone: "text-amber-700 dark:text-amber-300" }
    : lastSaved ? { text: `Saved at ${lastSaved}`, tone: "text-emerald-700 dark:text-emerald-300" }
    : { text: "Saved earlier. Change marks and save to update.", tone: "text-emerald-700 dark:text-emerald-300" };

  return (
    <>
      {confirmDialog}
      {notifyOpen && savedSheet && (
        <NotifyParentsModal
          onClose={() => setNotifyOpen(false)}
          attendanceRecords={savedSheet.map((s): NotifyAttendanceRecord => ({
            student_id: s.id,
            student_name: s.name,
            status: s.status,
            guardian_phone: s.parentPhone ?? null,
            guardian_name: s.parentName ?? null,
          }))}
          sessionInfo={{
            institute_name: instName || "your institute",
            section_name: classLabel(selected),
            subject_name: selected.subjectName,
            teacher_name: name,
            date,
          }}
        />
      )}
      {marksNotifyOpen && testSaved.id && (
        <TestMarksNotifyModal
          onClose={() => setMarksNotifyOpen(false)}
          rows={students.map(s => {
            const v = parseMarks(testSaved.marks[s.id] ?? "", null).value;
            return {
              student_id: s.id, student_name: s.name, guardian_phone: s.parentPhone ?? null, guardian_name: s.parentName ?? null,
              marks: v, absent: v == null && !!testSaved.absent[s.id],
            };
          })}
          info={{
            institute_name: instName || "your institute", class_name: classLabel(selected), subject_name: selected.subjectName,
            test_title: testSaved.title, date: toDateStr(date), max_marks: Number(testSaved.max), teacher_name: name,
          }}
        />
      )}
      {/* att-sheet: index.css hides the help bubble while this is open (it sat on the P/A/L buttons) */}
      <div ref={sheetRef} className="att-root att-sheet space-y-3 text-[#1B1B1B] dark:text-white">
        {/* Header — sticky at every width so Save stays in reach after scrolling a long class */}
        <div style={{ top: stickyTop }} className="sticky z-20 -mx-2 border-b border-gray-200 bg-white px-2 py-2 dark:border-white/10 dark:bg-slate-950 sm:mx-0 sm:rounded-2xl sm:border sm:p-4 dark:sm:bg-slate-900">
          <div className="flex items-start gap-2">
            <button type="button" onClick={back} aria-label="Back to classes" className={`${BTN_SECONDARY} w-11 shrink-0 px-0 ${FOCUS}`}><Icon.Back /></button>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-bold sm:text-lg">
                {selected.subjectName} <span className="font-semibold text-gray-500 dark:text-slate-400">· {classLabel(selected)}</span>
              </h2>
              <p className="truncate text-xs text-gray-500 dark:text-slate-400">
                {date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} · {students.length} students
                {selected.timeSlot && ` · ${selected.timeSlot}`}
                {PROCTOR_UI_ENABLED && classTeachers[selected.batchId] && ` · Class teacher: ${classTeachers[selected.batchId]}`}
              </p>
            </div>
          </div>
          {students.length > 0 && statusAvail && !isFuture && !sheetError && (
            <ClassStatusControl current={voided?.status ?? null} note={voided?.note ?? ""} busy={statusBusy || saving}
              onPick={askVoid} onUndo={() => applyStatus("held")} />
          )}
          {students.length > 0 && !voided && (
            <>
              <div className="mt-2 sm:flex sm:items-center sm:gap-2">
                <p className="text-sm tabular-nums sm:mr-auto" aria-label={`${pCount} present, ${aCount} absent, ${lCount} on leave, ${pct} percent present`}>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">{pCount} P</span>
                  <span className="text-gray-300"> · </span>
                  <span className="font-semibold text-red-700 dark:text-red-300">{aCount} A</span>
                  <span className="text-gray-300"> · </span>
                  <span className="font-semibold text-blue-700 dark:text-blue-300">{lCount} L</span>
                  <span className="text-gray-500 dark:text-slate-400"> · {pct}% present</span>
                </p>
                <div className="mt-2 grid grid-cols-3 gap-2 sm:mt-0 sm:flex">
                  <button type="button" onClick={undo} disabled={!dirty && !testDirty} className={`${BTN_SECONDARY} ${FOCUS}`}>Undo</button>
                  <button type="button" onClick={markAll} disabled={isFuture} className={`${BTN_SECONDARY} ${FOCUS}`}>All present</button>
                  <button type="button" onClick={save} disabled={!canSave} className={`${BTN_PRIMARY} ${FOCUS}`}>
                    {saving && <Icon.Spin />}{saving ? "Saving…" : "Save"}
                  </button>
                </div>
              </div>
              <p role="status" aria-live="polite" className={`mt-1.5 text-xs font-medium ${statusLine.tone}`}>{statusLine.text}</p>
              {testAvail && (
                <div className="mt-2 rounded-xl border border-gray-200 bg-gray-50 px-2.5 py-1.5 dark:border-white/10 dark:bg-slate-800/60" data-testid="test-bar">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <label className="flex min-h-[40px] cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={testOn} onChange={toggleTest} disabled={isFuture}
                        className={`h-5 w-5 shrink-0 cursor-pointer rounded accent-[#111111] disabled:cursor-not-allowed dark:accent-white ${FOCUS}`} />
                      <span className="text-sm font-semibold">Test on this day</span>
                    </label>
                    {testOn && stats && (
                      <span className="ml-auto text-xs tabular-nums text-gray-500 dark:text-slate-400" aria-live="polite">
                        {stats.entered}/{stats.expected} marks entered{stats.avg != null && maxValue ? ` · avg ${formatMarks(stats.avg)}/${formatMarks(maxValue)}` : ""}
                      </span>
                    )}
                  </div>
                  {testOn && (
                    <>
                      <div className="mb-1 mt-1 flex gap-2">
                        <label className="min-w-0 flex-1">
                          <span className="mb-0.5 block text-[11px] font-semibold text-gray-500 dark:text-slate-400">Test name</span>
                          <input type="text" value={testTitle} maxLength={80} onChange={e => setTestTitle(e.target.value)} placeholder="e.g. Sunday test"
                            className={`min-h-[40px] w-full rounded-lg border border-gray-200 bg-white px-2.5 text-sm dark:border-white/10 dark:bg-slate-900 ${FOCUS}`} />
                        </label>
                        <label className="w-24 shrink-0">
                          <span className="mb-0.5 block text-[11px] font-semibold text-gray-500 dark:text-slate-400">Out of</span>
                          <input ref={maxInputRef} type="text" inputMode="decimal" autoComplete="off" value={testMax} placeholder="20"
                            onChange={e => setTestMax(e.target.value.replace(/[^\d.]/g, ""))} aria-invalid={!!maxParsed.error && testMax !== ""}
                            className={`min-h-[40px] w-full rounded-lg border bg-white px-2.5 text-center text-sm font-semibold tabular-nums dark:bg-slate-900 ${FOCUS} ${
                              maxParsed.error && testMax !== "" ? "border-red-500" : "border-gray-200 dark:border-white/10"}`} />
                        </label>
                      </div>
                      {maxParsed.error && <p className="text-xs font-medium text-red-700 dark:text-red-300">{maxParsed.error}</p>}
                      <p className="text-[11px] text-gray-500 dark:text-slate-400">Type marks next to each student. Leave it blank for Absent / Leave students: they're saved as absent for the test.</p>
                    </>
                  )}
                </div>
              )}
              {/* Offered only on what the server already holds: after a save, before any further edit. */}
              {savedSheet && !dirty && !saving && savedAbsent > 0 && (
                <button type="button" onClick={() => setNotifyOpen(true)}
                  className={`${BTN_SECONDARY} mt-2 w-full border-[#25D366] text-[#128C4A] sm:w-auto ${FOCUS}`}>
                  📱 Notify Parents (Absent: {savedAbsent})
                </button>
              )}
              {/* saved marks only: the boxes may hold unsaved edits */}
              {testSaved.id && !testDirty && !saving && (
                <button type="button" onClick={() => setMarksNotifyOpen(true)} data-testid="send-marks"
                  className={`${BTN_SECONDARY} mt-2 w-full border-[#25D366] text-[#128C4A] sm:ml-2 sm:w-auto ${FOCUS}`}>
                  📱 Send marks to parents
                </button>
              )}
            </>
          )}
        </div>

        {loadingSheet ? <p className="py-8 text-center text-sm text-gray-500" aria-busy="true">Loading students…</p>
        : sheetError ? (
          <div role="alert" className={`${CARD} p-4`}>
            <p className="text-sm font-semibold">{sheetError}</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => open(selected)} className={`${BTN_PRIMARY} ${FOCUS}`}>Try again</button>
              <button type="button" onClick={() => { setSelected(null); load(); }} className={`${BTN_SECONDARY} ${FOCUS}`}>Back to classes</button>
            </div>
          </div>
        ) : students.length === 0 ? (
          <div className={`${CARD} p-4`}>
            {HOD_ENABLED ? (
              <>
                <p className="text-sm font-semibold">This class has no active students</p>
                <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">Students are added by your HOD or admin.</p>
              </>
            ) : (
              <p className="text-sm font-semibold">This batch has no students yet. Ask your admin to add them.</p>
            )}
          </div>
        ) : voided ? null : (
          <>
            {/* Search + filter */}
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 dark:border-white/10 dark:bg-slate-900`}>
                <span className="text-gray-400"><Icon.Search /></span>
                <input ref={searchRef} type="search" placeholder="Search by name or roll no." aria-label="Search students" value={search} onChange={e => setSearch(e.target.value)}
                  className="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-gray-400" />
                {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className={`rounded p-1 text-gray-400 ${FOCUS}`}><Icon.X /></button>}
              </label>
              <div role="group" aria-label="Show" className="flex gap-1 overflow-x-auto">
                {(["all", "present", "absent", "leave"] as const).map(f => (
                  <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
                    className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-xl border px-3 text-sm font-semibold ${FOCUS} ${
                      filter === f ? "border-[#111111] bg-[#111111] text-white dark:border-white dark:bg-white dark:text-[#111111]" : "border-gray-200 bg-white text-gray-600 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300"
                    }`}>
                    {f === "all" ? `All ${students.length}` : `${STATUS_CFG[f].full} ${f === "present" ? pCount : f === "absent" ? aCount : lCount}`}
                  </button>
                ))}
              </div>
            </div>

            {/* Student list */}
            {filtered.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-500">No students match. Clear the search or filter.</p>
            ) : (
              <ul className={`${CARD} divide-y divide-gray-100 overflow-hidden dark:divide-white/5`} aria-label="Students">
                {filtered.map(s => <StudentRow key={s.id} s={s} n={position.get(s.id) || 0} onMark={mark}
                  testOn={testOn} maxMarks={maxValue} marks={marksIn[s.id] ?? ""} onMarks={setMark} />)}
              </ul>
            )}
          </>
        )}
      </div>
    </>
  );
}
