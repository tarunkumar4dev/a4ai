// src/components/attendance/TestMarksNotifyModal.tsx
// "Send marks to parents": one WhatsApp button per parent with that student's result of ONE class test
// (lib/classTests.buildTestMarksMessage). Same mechanics as NotifyParentsModal: a wa.me link in one reused window,
// the teacher's own WhatsApp sends it, "Sent ✓" is UI state only. Used on the attendance sheet (after the marks are
// saved) and in the institute dashboard's test register — always with SAVED marks, never unsaved boxes.
// The class average goes into the message only when at least 5 students have marks (same rule as the students' view).

import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { indianMobile10, maskParentPhone, waLink, WA_WINDOW } from "@/lib/parentNotify";
import { buildTestMarksMessage, formatMarks } from "@/lib/classTests";

export interface TestMarksNotifyRow {
  student_id: string;
  student_name: string;
  guardian_phone: string | null;
  guardian_name: string | null;
  /** null + absent false = no result for this student (not listed) */
  marks: number | null;
  absent: boolean;
}

export interface TestMarksNotifyInfo {
  institute_name: string;
  class_name: string;
  subject_name: string;
  test_title: string;
  /** YYYY-MM-DD */
  date: string;
  max_marks: number;
  teacher_name: string;
}

type Filter = "all" | "scored" | "absent";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "Everyone" },
  { key: "scored", label: "With marks" },
  { key: "absent", label: "Absent" },
];

const preview = (msg: string) => {
  const flat = msg.replace(/\s+/g, " ").trim();
  return flat.length > 70 ? `${flat.slice(0, 70)}...` : flat;
};

export const CLASS_AVG_MIN = 5;

export default function TestMarksNotifyModal({ rows, info, onClose }: {
  rows: TestMarksNotifyRow[];
  info: TestMarksNotifyInfo;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sent, setSent] = useState<Set<string>>(new Set());

  const withResult = useMemo(() => rows.filter((r) => r.absent || r.marks != null), [rows]);
  const scored = useMemo(() => withResult.filter((r) => !r.absent && r.marks != null), [withResult]);
  const classAvg = scored.length >= CLASS_AVG_MIN
    ? Math.round((scored.reduce((a, r) => a + (r.marks as number), 0) / scored.length) * 10) / 10
    : null;

  const messageFor = (r: TestMarksNotifyRow) => buildTestMarksMessage({
    guardianName: r.guardian_name, instituteName: info.institute_name, studentName: r.student_name,
    className: info.class_name, subjectName: info.subject_name, testTitle: info.test_title, date: info.date,
    marks: r.marks, maxMarks: info.max_marks, absent: r.absent, classAvg, teacherName: info.teacher_name,
  });

  const shown = useMemo(() => withResult.filter((r) => filter === "all" || (filter === "absent" ? r.absent : !r.absent)), [withResult, filter]);
  const withNumber = shown.filter((r) => indianMobile10(r.guardian_phone));
  const missing = shown.filter((r) => !indianMobile10(r.guardian_phone));

  const send = (r: TestMarksNotifyRow) => {
    const link = waLink(r.guardian_phone, messageFor(r));
    if (!link) return;
    window.open(link, WA_WINDOW);
    setSent((p) => new Set(p).add(r.student_id));
  };

  const result = (r: TestMarksNotifyRow) => r.absent
    ? <span className="rounded-md bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700 dark:bg-red-950/40 dark:text-red-300">ABSENT</span>
    : <span className="text-sm font-bold tabular-nums text-slate-800 dark:text-white">{formatMarks(r.marks)}/{formatMarks(info.max_marks)}</span>;

  const waBtn = (r: TestMarksNotifyRow) => {
    const done = sent.has(r.student_id);
    return (
      <button type="button" onClick={() => send(r)} disabled={done} aria-label={`WhatsApp ${r.student_name}'s parent`}
        className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1 rounded-xl px-3 text-xs font-bold touch-manipulation sm:w-auto ${
          done ? "cursor-default bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-[#25D366] text-white hover:bg-[#1eb558]"
        }`}>
        {done ? "Sent ✓" : "WhatsApp →"}
      </button>
    );
  };

  // Portal to <body>: dashboards wrap pages in transformed containers that would trap a fixed overlay.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Send marks to parents"
      className="fixed inset-0 z-[300] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:max-w-3xl sm:rounded-2xl dark:bg-slate-900">
        <div className="border-b border-slate-100 px-4 pb-3 pt-4 sm:px-5 dark:border-white/5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 sm:text-lg dark:text-white">Send marks to parents</h3>
              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                {info.subject_name} · {info.test_title} · out of {formatMarks(info.max_marks)}
                {classAvg != null ? ` · class avg ${formatMarks(classAvg)}` : ""}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Each button opens WhatsApp with the message ready — press Send there.</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close"
              className="shrink-0 rounded-lg px-2 py-1 text-lg leading-none text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">×</button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
                className={`inline-flex min-h-[36px] items-center rounded-full border px-3 text-xs font-semibold ${
                  filter === f.key
                    ? "border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}>
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-y-auto px-4 py-3 sm:px-5">
          {withNumber.length === 0 && missing.length === 0 && (
            <p className="py-8 text-center text-sm font-medium text-slate-400">No students in this list.</p>
          )}
          {withNumber.length > 0 && (
            <ul className="divide-y divide-slate-100 dark:divide-white/5" aria-label="Parents to message">
              {withNumber.map((r) => (
                <li key={r.student_id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                  <div className="min-w-0 sm:w-48">
                    <p className="truncate text-sm font-semibold text-slate-800 dark:text-white">{r.student_name}</p>
                    <p className="flex items-center gap-2 text-[11px] text-slate-500">{result(r)} <span className="tabular-nums">{maskParentPhone(r.guardian_phone)}</span></p>
                  </div>
                  <p className="min-w-0 flex-1 rounded-lg bg-slate-50 p-2 text-[11px] leading-snug text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">{preview(messageFor(r))}</p>
                  <div className="sm:shrink-0">{waBtn(r)}</div>
                </li>
              ))}
            </ul>
          )}
          {missing.length > 0 && (
            <div className="mt-4 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/40">
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">Missing Numbers ({missing.length})</p>
              <ul className="space-y-1 opacity-70">
                {missing.map((r) => (
                  <li key={r.student_id} className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate">{r.student_name}</span>{result(r)}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-slate-400">Add the parent's number in the student profile to message them.</p>
            </div>
          )}
        </div>

        <div className="border-t border-slate-100 px-4 py-3 sm:px-5 dark:border-white/5">
          <button type="button" onClick={onClose}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 sm:w-auto dark:border-white/10 dark:text-white dark:hover:bg-slate-800">
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
