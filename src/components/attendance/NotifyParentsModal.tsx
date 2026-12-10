// src/components/attendance/NotifyParentsModal.tsx
// After attendance is saved: notify parents on WhatsApp. The teacher's own WhatsApp sends each message (wa.me
// link, no delivery receipt here). "Sent ✓" is UI state only: nothing is logged, and it resets when the sheet is
// saved again.
//
// Fast path: the big bottom button ("Send to all" → "Next: <name> · N left") opens the next parent's chat on every
// click (Enter does the same on a keyboard). A browser allows one window per click and WhatsApp wants Send pressed
// per chat, so bulk = a guided queue, not a silent mass send.
//
// Rows are listed only for students who have a usable parent number. The rest are named in "Missing Numbers" so
// the teacher knows who was skipped rather than silently losing them.
//
// One layout for every width (rows; the message preview only from sm up), the action bar is pinned to the bottom
// with the phone's safe-area inset, and every message is built once per list change, not once per render.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  buildAttendanceMessage, indianMobile10, maskParentPhone, waLink, WA_WINDOW, type NotifyStatus,
} from "@/lib/parentNotify";

export interface NotifyAttendanceRecord {
  student_id: string;
  student_name: string;
  status: NotifyStatus;
  guardian_phone: string | null;
  guardian_name: string | null;
}

export interface NotifySessionInfo {
  institute_name: string;
  section_name: string;
  subject_name: string | null;
  teacher_name: string;
  date: Date;
}

type Filter = "absent" | "absent_leave" | "all";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "absent_leave", label: "Absent + Leave" },
  { key: "absent", label: "Absent" },
  { key: "all", label: "All" },
];

const STATUS_BADGE: Record<NotifyStatus, { text: string; cls: string }> = {
  absent: { text: "ABSENT", cls: "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300" },
  leave: { text: "LEAVE", cls: "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" },
  present: { text: "PRESENT", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" },
};

const matches = (f: Filter, st: NotifyStatus) =>
  f === "all" ? true : f === "absent_leave" ? st === "absent" || st === "leave" : st === "absent";

/** The preview sits on one line, so the message's blank lines would read as gaps. */
const preview = (msg: string) => {
  const flat = msg.replace(/\s+/g, " ").trim();
  return flat.length > 70 ? `${flat.slice(0, 70)}...` : flat;
};

export default function NotifyParentsModal({ attendanceRecords, sessionInfo, onClose }: {
  attendanceRecords: NotifyAttendanceRecord[];
  sessionInfo: NotifySessionInfo;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("absent_leave");
  const [sent, setSent] = useState<Set<string>>(new Set());

  // Parent number and the shown/missing split are computed once per record list, then only filtered per tab.
  const prepared = useMemo(
    () => attendanceRecords.map(r => ({ r, ok: indianMobile10(r.guardian_phone) !== null })),
    [attendanceRecords],
  );
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { absent: 0, absent_leave: 0, all: 0 };
    for (const { r } of prepared) {
      (Object.keys(c) as Filter[]).forEach(f => { if (matches(f, r.status)) c[f] += 1; });
    }
    return c;
  }, [prepared]);
  const withNumber = useMemo(() => prepared.filter(p => p.ok && matches(filter, p.r.status)).map(p => p.r), [prepared, filter]);
  const missing = useMemo(() => prepared.filter(p => !p.ok && matches(filter, p.r.status)).map(p => p.r), [prepared, filter]);

  // One message per listed student, rebuilt only when the list or the session changes.
  const messages = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of withNumber) {
      m.set(r.student_id, buildAttendanceMessage({
        guardianName: r.guardian_name,
        instituteName: sessionInfo.institute_name,
        studentName: r.student_name,
        sectionName: sessionInfo.section_name,
        subjectName: sessionInfo.subject_name,
        teacherName: sessionInfo.teacher_name,
        status: r.status,
        date: sessionInfo.date,
      }));
    }
    return m;
  }, [withNumber, sessionInfo]);

  const send = (r: NotifyAttendanceRecord) => {
    const link = waLink(r.guardian_phone, messages.get(r.student_id) ?? "");
    if (!link) return;
    window.open(link, WA_WINDOW);
    setSent(p => (p.has(r.student_id) ? p : new Set(p).add(r.student_id)));
  };

  const pending = useMemo(() => withNumber.filter(r => !sent.has(r.student_id)), [withNumber, sent]);
  const started = withNumber.length > pending.length;
  const sendNext = () => { if (pending[0]) send(pending[0]); };

  // Keyboard: Enter = next parent, Esc = close. Enter on a focused button/link keeps its own meaning, and Esc
  // yields to anything that already handled it.
  const latest = useRef({ sendNext, onClose });
  latest.current = { sendNext, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") { latest.current.onClose(); return; }
      if (e.key === "Enter") {
        const t = e.target as HTMLElement | null;
        if (t && /^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
        e.preventDefault();
        latest.current.sendNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const bulkLabel = pending.length === 0
    ? `All ${withNumber.length} parents done ✓`
    : started
      ? `Next: ${pending[0].student_name} · ${pending.length} left →`
      : `Send to all (${pending.length}) →`;

  // Portal to <body>: the dashboard wraps pages in animated/transformed containers, which would trap a position:fixed overlay inside the content column.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Notify Parents via WhatsApp"
      className="fixed inset-0 z-[300] flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:max-w-2xl sm:rounded-2xl dark:bg-slate-900">

        {/* Header + filters */}
        <div className="border-b border-slate-100 px-4 pb-3 pt-4 sm:px-5 dark:border-white/5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 sm:text-lg dark:text-white">Notify Parents</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                WhatsApp opens with the message ready. Press Send there, then come back.
              </p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close"
              className="-mr-1 -mt-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xl leading-none text-slate-400 touch-manipulation hover:text-slate-700 dark:hover:text-slate-200">×</button>
          </div>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {FILTERS.map(f => (
              <button key={f.key} type="button" onClick={() => setFilter(f.key)}
                aria-pressed={filter === f.key}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold touch-manipulation ${
                  filter === f.key
                    ? "border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}>
                {f.label}
                <span className={`tabular-nums ${filter === f.key ? "opacity-80" : "text-slate-400"}`}>{counts[f.key]}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2 sm:px-5">
          {withNumber.length === 0 && missing.length === 0 && (
            <p className="py-8 text-center text-sm font-medium text-slate-400">No students in this list.</p>
          )}

          {withNumber.length > 0 && (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {withNumber.map(r => {
                const done = sent.has(r.student_id);
                return (
                  <li key={r.student_id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-800 dark:text-white">{r.student_name}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${STATUS_BADGE[r.status].cls}`}>
                          {STATUS_BADGE[r.status].text}
                        </span>
                        <span className="tabular-nums">{maskParentPhone(r.guardian_phone)}</span>
                      </p>
                      <p className="mt-1 hidden truncate text-xs text-slate-400 sm:block">{preview(messages.get(r.student_id) ?? "")}</p>
                    </div>
                    <button type="button" onClick={() => send(r)}
                      className={`inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl px-4 text-xs font-bold touch-manipulation ${
                        done
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                          : "bg-[#25D366] text-white hover:bg-[#1eb558] active:scale-95"
                      }`}>
                      {done ? "Sent ✓" : "Send →"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Missing Numbers */}
          {missing.length > 0 && (
            <div className="mb-2 mt-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/40">
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                Missing Numbers ({missing.length})
              </p>
              <ul className="space-y-1 opacity-70">
                {missing.map(r => (
                  <li key={r.student_id} className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate">{r.student_name}</span>
                    <span className="shrink-0">{STATUS_BADGE[r.status].text}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-slate-400">
                Add numbers in the student profile to notify these parents.
              </p>
            </div>
          )}
        </div>

        {/* Action bar: pinned, thumb-reachable, clear of the phone's home indicator */}
        <div className="border-t border-slate-100 px-4 pt-3 sm:px-5 dark:border-white/5"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          {withNumber.length > 0 && (
            <button type="button" onClick={sendNext} disabled={pending.length === 0}
              className={`inline-flex min-h-[52px] w-full items-center justify-center rounded-2xl px-4 text-sm font-bold touch-manipulation ${
                pending.length === 0
                  ? "cursor-default bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "bg-[#25D366] text-white hover:bg-[#1eb558] active:scale-[0.99]"
              }`}>
              <span className="truncate">{bulkLabel}</span>
            </button>
          )}
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="text-[11px] leading-snug text-slate-400">
              {pending.length > 0 ? "One chat opens per tap (Enter on a keyboard)." : " "}
            </p>
            <button type="button" onClick={onClose}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl px-3 text-xs font-semibold text-slate-600 touch-manipulation hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800">
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
