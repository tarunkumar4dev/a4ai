// src/components/checker/StudentPicker.tsx
// "Add students" for institute teachers: pick a class/section the teacher is assigned to (useMyScope →
// get_my_access: teaching_assignments, timetable slots, proctor sections), then tick its students.
// The list comes through the students RLS (only the teacher's own sections), and migration 17 makes the
// database refuse any other student_id, so this is not a UI-only rule.

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Search, X } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { useMyScope } from "@/hooks/useMyScope";
import { humanError } from "./checkerFetch";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";
import EmptyClassNotice from "./EmptyClassNotice";
import { classToRecord, EMPTY_CLASS_LABEL, isEmptyClass, useRosterCounts } from "./classRoster";

type Student = { id: string; name: string; roll_no: string | null };

const byRoll = (a: Student, b: Student) =>
  (a.roll_no || "￿").localeCompare(b.roll_no || "￿", undefined, { numeric: true }) || a.name.localeCompare(b.name);

export default function StudentPicker({ session, existing, preselectAll, onAdded, onClose }: {
  session: CheckSession;
  existing: CheckSheet[];
  /** right after creating a check: everyone starts ticked, the teacher unticks absentees */
  preselectAll?: boolean;
  onAdded: (rows: CheckSheet[], batchId: string) => void;
  onClose: () => void;
}) {
  const scope = useMyScope();
  const rosterCounts = useRosterCounts(scope.batches.map(b => b.id));
  const [selectedId, setBatchId] = useState(session.batch_id || "");
  // A saved class may no longer be assigned. Query the same option the select displays.
  const batchId = scope.batches.find(b => b.id === selectedId)?.id ?? scope.batches[0]?.id ?? "";
  const [students, setStudents] = useState<Student[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const already = useMemo(() => new Set(existing.map(s => s.student_id).filter(Boolean) as string[]), [existing]);

  useEffect(() => {
    if (!batchId) return;
    let cancelled = false;
    setStudents(null);
    setLoadError(null);
    setSaveError(null);
    setQuery("");
    setPicked(new Set());
    // Same membership join as InstituteTeacherPanel. Attendance also includes
    // legacy main/lab students whose student_batches link is missing (34).
    Promise.all([
      supabase.from("student_batches")
        .select("student_id, students!inner(name, roll_no)")
        .eq("batch_id", batchId).not("students.is_active", "is", false),
      supabase.from("students").select("id, name, roll_no")
        .or(`batch_id.eq.${batchId},lab_batch_id.eq.${batchId}`)
        .not("is_active", "is", false),
    ])
      .then(([members, direct]) => {
        if (cancelled) return;
        const error = members.error || direct.error;
        if (error) { setLoadError(humanError(error)); setStudents([]); return; }
        const byId = new Map<string, Student>();
        for (const row of members.data ?? []) {
          const student = Array.isArray(row.students) ? row.students[0] : row.students;
          if (student) byId.set(row.student_id, { id: row.student_id, ...student });
        }
        for (const student of direct.data ?? []) byId.set(student.id, student);
        const list = [...byId.values()].sort(byRoll);
        setStudents(list);
        setPicked(preselectAll ? new Set(list.filter(s => !already.has(s.id)).map(s => s.id)) : new Set());
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchId]);

  const q = query.trim().toLowerCase();
  const visible = (students || []).filter(s => !q || s.name.toLowerCase().includes(q) || (s.roll_no || "").toLowerCase().includes(q));
  const pickable = visible.filter(s => !already.has(s.id));
  const allVisiblePicked = pickable.length > 0 && pickable.every(s => picked.has(s.id));

  const toggle = (id: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = () => setPicked(prev => {
    const next = new Set(prev);
    pickable.forEach(s => (allVisiblePicked ? next.delete(s.id) : next.add(s.id)));
    return next;
  });

  async function add() {
    const chosen = (students || []).filter(s => picked.has(s.id) && !already.has(s.id));
    if (!chosen.length) return;
    setSaving(true);
    setSaveError(null);
    const { data, error } = await supabase.from("check_sheets")
      .insert(chosen.map(s => ({ session_id: session.id, student_id: s.id, student_name: s.name.slice(0, 120), roll_no: s.roll_no })))
      .select("*");
    const record = classToRecord(session.batch_id, existing.length, batchId);
    if (!error && record) {
      // remember the class on the check (links results to the class; migration 17 checks it's the teacher's).
      // It follows the students actually added: a check with no copies yet that switched class gets the new one.
      await supabase.from("check_sessions").update({ batch_id: record }).eq("id", session.id);
    }
    setSaving(false);
    if (error) {
      setSaveError(error.code === "23505" ? "Some of these students are already in this check. Reopen the list and try again." : humanError(error));
      return;
    }
    onAdded((data || []) as CheckSheet[], batchId);
  }

  const n = [...picked].filter(id => !already.has(id)).length;

  // Esc closes (unless the teacher is typing in the search box).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || saving) return;
      if (e.target instanceof HTMLElement && e.target.closest('input:not([type="checkbox"]), textarea, select')) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  // Portal to <body> so the page's sticky header can't cover the sheet.
  return createPortal(
    <div className="ck-overlay ck-blur fixed inset-0 z-[60] flex font-halenoir text-[#1B1B1B] sm:items-center sm:justify-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="student-picker-title"
        className="ck-sheet flex h-full w-full flex-col bg-[#F5F6F8] sm:h-auto sm:max-h-[88vh] sm:max-w-lg sm:overflow-hidden sm:rounded-3xl sm:shadow-[0_40px_80px_-30px_rgba(10,14,23,0.6)]"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-gray-200/80 bg-white px-4 py-3" style={{ paddingTop: "max(12px, env(safe-area-inset-top))" }}>
          <div className="min-w-0 flex-1">
            <p id="student-picker-title" className="text-[15px] font-extrabold text-gray-900">Add students</p>
            <p className="text-xs font-medium text-gray-600">Only the classes you are assigned to are listed.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="ck-icon-btn h-11 w-11"><X size={17} /></button>
        </div>

        <div className="space-y-3 border-b border-gray-200/80 bg-white/70 p-4">
          <div>
            <label htmlFor="student-picker-batch" className="text-[13px] font-semibold text-gray-800">Class / section</label>
            <select value={batchId} onChange={e => setBatchId(e.target.value)} disabled={scope.loading || saving}
              id="student-picker-batch" className="ck-input mt-1.5">
              {scope.batches.map(b => <option key={b.id} value={b.id}>{isEmptyClass(rosterCounts, b.id) ? `${b.name} — ${EMPTY_CLASS_LABEL}` : b.name}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <div className="ck-input ck-search flex min-w-0 flex-1 items-center gap-2 px-3">
              <Search size={15} className="shrink-0 text-gray-500" aria-hidden="true" />
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search name or roll no" aria-label="Search name or roll no"
                className="min-h-[46px] w-full bg-transparent py-2.5 text-base outline-none placeholder:text-gray-400 sm:text-sm" />
            </div>
            <button onClick={toggleAll} disabled={!pickable.length}
              className="ck-btn ck-btn-secondary min-h-[48px] shrink-0 rounded-xl px-3.5 text-[13px]">
              {allVisiblePicked ? "Clear all" : "Select all"}
            </button>
          </div>
        </div>

        <div className="min-h-[200px] flex-1 overflow-y-auto overscroll-contain bg-white" aria-busy={students === null}>
          {students === null ? (
            <div aria-label="Loading students">
              {[0, 1, 2, 3, 4].map(i => (
                <div key={i} className="flex items-center gap-3 border-b border-gray-100 px-4 py-4">
                  <div className="ck-skel h-5 w-5 rounded-md" /><div className="ck-skel h-3 w-8" /><div className="ck-skel h-3 flex-1" />
                </div>
              ))}
              <p className="sr-only">Loading students…</p>
            </div>
          )
            : loadError ? <p className="p-6 text-center text-sm text-red-700" role="alert">{loadError}</p>
            : students.length === 0 ? (
              <div className="p-4">
                <EmptyClassNotice batchName={scope.batches.find(b => b.id === batchId)?.name ?? null}
                  canManageStudents={!!scope.canManageStudents} switchWhere="above"
                  otherClasses={scope.batches.filter(b => b.id !== batchId && !isEmptyClass(rosterCounts, b.id)).length} />
              </div>
            )
            : visible.length === 0 ? <p className="p-6 text-center text-sm text-gray-600">No match.</p>
            : <div className="divide-y divide-gray-100">{visible.map(s => {
              const isIn = already.has(s.id);
              const on = isIn || picked.has(s.id);
              return (
                <label key={s.id} className={`ck-row flex min-h-[56px] items-center gap-3 px-4 py-3 ${isIn ? "cursor-default opacity-60" : "cursor-pointer"} ${on && !isIn ? "bg-gray-50" : ""}`}>
                  <input type="checkbox" className="h-5 w-5 shrink-0 cursor-pointer accent-gray-900 disabled:cursor-default" disabled={isIn}
                    checked={on} onChange={() => toggle(s.id)} />
                  <span className="w-10 shrink-0 text-xs font-extrabold tabular-nums text-gray-600">{s.roll_no || "—"}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-gray-900">{s.name}</span>
                  {isIn && <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-bold text-gray-600">already added</span>}
                </label>
              );
            })}</div>}
        </div>

        <div className="ck-dock space-y-2 p-3" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
          {saveError && <p className="text-xs text-red-700" role="alert">{saveError}</p>}
          <button onClick={add} disabled={!n || saving}
            className={`ck-btn ck-btn-primary min-h-[52px] w-full rounded-2xl text-sm ${saving ? "ck-btn--busy" : ""}`}>
            {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            {saving ? "Adding…" : n ? `Add ${n} student${n > 1 ? "s" : ""}` : "Select students"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
