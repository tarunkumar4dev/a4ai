// src/components/checker/CopyChecker.tsx
// "Check Copies" tab of the Test Generator page: list of checks → new check → class list.
// One checker for everything (replaces the separate Test Checker and Assignment Checker pages).

import React, { useEffect, useState } from "react";
import { ClipboardCheck, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/providers/AuthProvider";
import { useBackToClose } from "@/hooks/useBackToClose";
import NewCheckSession from "./NewCheckSession";
import CheckSessionView from "./CheckSessionView";
import ActionsMenu from "./ActionsMenu";
import { deleteCheckSession, renameCheckSession } from "./copyCheckerApi";
import { humanError } from "./checkerFetch";
import { useConfirm } from "./useConfirm";
import { useEditDialog } from "./useEditDialog";
import "./checker.css";

type Row = { id: string; title: string; total_marks: number | null; created_at: string; rubric_status: string; source: string; assignment_id: string | null };
type Counts = Record<string, { total: number; checked: number }>;

export default function CopyChecker({ initialTestId, onConsumeTestId, initialSessionId, onConsumeSessionId }: {
  initialTestId?: string | null;
  onConsumeTestId?: () => void;
  initialSessionId?: string | null;
  onConsumeSessionId?: () => void;
}) {
  const { user } = useAuth();
  const [view, setView] = useState<{ name: "list" } | { name: "new"; testId?: string | null } | { name: "session"; id: string; pickStudents?: boolean }>(
    initialSessionId ? { name: "session", id: initialSessionId } : initialTestId ? { name: "new", testId: initialTestId } : { name: "list" });
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Counts>({});
  const [loading, setLoading] = useState(true);
  const { ask, dialog } = useConfirm();
  const { edit, dialog: editDialog } = useEditDialog();

  useEffect(() => {
    if (initialTestId) { setView({ name: "new", testId: initialTestId }); onConsumeTestId?.(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTestId]);

  useEffect(() => {
    if (initialSessionId) { setView({ name: "session", id: initialSessionId }); onConsumeSessionId?.(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSessionId]);

  // Phone / browser Back inside the checker goes to the list of checks instead of leaving the page.
  // Off while a ?test= deep link is still being consumed (its URL is replaced right after mount).
  useBackToClose(view.name !== "list" && !initialTestId, () => setView({ name: "list" }), "ck-view");

  useEffect(() => {
    if (!user || view.name !== "list") return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const { data } = await supabase.from("check_sessions")
        .select("id, title, total_marks, created_at, rubric_status, source, assignment_id")
        .order("created_at", { ascending: false }).limit(50);
      const list = (data || []) as Row[];
      const c: Counts = {};
      if (list.length) {
        const { data: sh } = await supabase.from("check_sheets").select("session_id, status").in("session_id", list.map(r => r.id));
        (sh || []).forEach(s => {
          c[s.session_id] = c[s.session_id] || { total: 0, checked: 0 };
          c[s.session_id].total++;
          if (s.status === "approved" || s.status === "checked") c[s.session_id].checked++;   // checked = final
        });
      }
      if (!cancelled) { setRows(list); setCounts(c); setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [user, view.name]);

  if (!user) {
    return <p className="py-16 text-center text-sm text-gray-600">Log in to check answer copies.</p>;
  }
  if (view.name === "new") {
    return <NewCheckSession initialTestId={view.testId} onCancel={() => setView({ name: "list" })}
      onCreated={(id, pickStudents) => setView({ name: "session", id, pickStudents })} />;
  }
  if (view.name === "session") {
    return <CheckSessionView sessionId={view.id} startWithPicker={view.pickStudents} onBack={() => setView({ name: "list" })} />;
  }

  const startNew = () => setView({ name: "new" });

  async function rename(r: Row) {
    const v = await edit({ title: "Rename check", fields: [{ name: "title", label: "Name of this check", value: r.title, maxLength: 200, required: true }] });
    if (!v || v.title === r.title) return;
    try {
      await renameCheckSession(r.id, v.title);
    } catch (e) {
      return toast.error(humanError(e));
    }
    setRows(prev => prev.map(x => x.id === r.id ? { ...x, title: v.title } : x));
    toast.success("Renamed");
  }

  async function remove(r: Row) {
    const n = counts[r.id]?.total || 0;
    if (!(await ask({
      title: `Delete “${r.title}”?`,
      description: `${n ? `${n} student${n === 1 ? "" : "s"}, their marks and photos` : "This check"} will be deleted. This cannot be undone.`,
      confirmLabel: "Delete",
      destructive: true,
    }))) return;
    try {
      await deleteCheckSession(r.id);
    } catch (e) {
      return toast.error(humanError(e));
    }
    setRows(prev => prev.filter(x => x.id !== r.id));
    toast.success("Deleted");
  }

  return (
    <div className="ck-view space-y-5 pb-28 sm:space-y-6 sm:pb-8">
      {dialog}
      {editDialog}
      <section className="ck-panel rounded-2xl px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <span aria-hidden="true" className="ck-num hidden h-11 w-11 text-gray-900 sm:inline-flex">
              <Sparkles size={20} />
            </span>
            <div className="max-w-2xl">
              <p className="ck-eyebrow">Check copies</p>
              <h2 className="mt-1 text-lg font-bold tracking-tight text-gray-900 sm:text-xl">Check answer copies with AI</h2>
              <p className="mt-1 text-[13px] leading-5 text-gray-600 sm:text-sm sm:leading-6">
                Pick the paper once, photograph each student's copy and get the scores. Marks follow your marking scheme.
              </p>
            </div>
          </div>
          {/* phones: the same button sits in the bottom bar, under the thumb */}
          <button onClick={startNew}
            className="ck-btn ck-btn-primary hidden min-h-[50px] shrink-0 px-6 text-[15px] sm:inline-flex">
            <Plus size={18} strokeWidth={2.5} aria-hidden="true" /> New check
          </button>
        </div>
      </section>

      <section aria-labelledby="your-checks-title">
        <div className="mb-2.5 flex items-baseline justify-between gap-3 px-1">
          <h3 id="your-checks-title" className="text-[15px] font-bold text-gray-900">Your checks</h3>
          {!loading && rows.length > 0 && <span className="text-xs font-semibold text-gray-500">{rows.length} {rows.length === 1 ? "check" : "checks"}</span>}
        </div>
        {loading ? (
          <div className="ck-panel overflow-hidden rounded-2xl" aria-label="Loading your checks" aria-busy="true">
            {[0, 1, 2].map(index => (
              <div key={index} className="flex items-center gap-3 border-b border-gray-100 px-4 py-4 last:border-0 sm:px-5">
                <div className="ck-skel h-11 w-11 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1 space-y-2"><div className="ck-skel h-3.5 w-2/5" /><div className="ck-skel h-2.5 w-3/5" /></div>
                <div className="ck-skel hidden h-2 w-32 sm:block" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="ck-panel flex flex-col items-center rounded-2xl px-6 py-10 text-center sm:py-12">
            <span aria-hidden="true" className="ck-tint flex h-12 w-12 items-center justify-center rounded-2xl text-gray-700"><ClipboardCheck size={22} /></span>
            <p className="mt-3 text-[15px] font-bold text-gray-900">No checks yet</p>
            <p className="mt-1 max-w-sm text-sm leading-6 text-gray-600">Start with a test from your Test History, or a photo of any question paper.</p>
            <p className="mt-3 text-xs font-semibold text-gray-500 sm:hidden">Tap “New check” below to start.</p>
            <button onClick={startNew} className="ck-btn ck-btn-primary mt-5 hidden min-h-[48px] px-5 text-sm sm:inline-flex">
              <Plus size={17} strokeWidth={2.5} aria-hidden="true" /> New check
            </button>
          </div>
        ) : (
          <ul className="space-y-2">
            {rows.map(r => {
              const c = counts[r.id] || { total: 0, checked: 0 };
              const pct = c.total ? Math.round(c.checked / c.total * 100) : 0;
              return (
                <li key={r.id} className="relative">
                  <button onClick={() => setView({ name: "session", id: r.id })}
                    className={`ck-card group flex w-full items-center gap-3 py-3.5 pl-4 pr-14 text-left sm:gap-4 sm:pl-5 sm:pr-16 ${r.rubric_status === "failed" ? "ck-card--fail" : ""}`}>
                    <span aria-hidden="true" className="ck-num hidden h-11 w-11 text-gray-700 min-[420px]:inline-flex">
                      <ClipboardCheck size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 break-words text-sm font-bold leading-5 text-gray-900 sm:line-clamp-1 sm:text-[15px]" title={r.title}>{r.title}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-gray-600">
                        <span>{[r.total_marks && `${r.total_marks} marks`, `${c.total} students`, new Date(r.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })].filter(Boolean).join(" · ")}</span>
                        {r.rubric_status === "failed" && <span className="ck-chip ck-chip--red">scheme failed</span>}
                      </span>
                      {/* phones: progress under the title */}
                      <span className="mt-2.5 flex items-center gap-2 sm:hidden">
                        <span className="ck-bar h-1.5 flex-1"><span style={{ "--p": pct / 100 } as React.CSSProperties} /></span>
                        <span className="text-xs font-extrabold tabular-nums text-gray-800">{c.checked}/{c.total}</span>
                      </span>
                    </span>
                    {/* larger screens: progress in its own column */}
                    <span className="hidden w-44 shrink-0 sm:block lg:w-56">
                      <span className="flex items-baseline justify-between text-xs">
                        <span className="font-semibold text-gray-600">Checked</span>
                        <span className="font-extrabold tabular-nums text-gray-900">{c.checked}/{c.total}</span>
                      </span>
                      <span className="ck-bar mt-1.5 block h-1.5"><span style={{ "--p": pct / 100 } as React.CSSProperties} /></span>
                    </span>
                  </button>
                  {/* outside the row button (a button can't hold another one) */}
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 sm:right-3">
                    <ActionsMenu label={`Actions for ${r.title}`} actions={[
                      { label: "Rename", icon: Pencil, onSelect: () => void rename(r) },
                      // an assignment link's check belongs to that assignment: delete it there
                      !r.assignment_id && { label: "Delete", icon: Trash2, danger: true, onSelect: () => void remove(r) },
                    ]} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Phones: the main action lives in a bottom bar, in easy reach of the thumb */}
      <div className="fixed inset-x-0 bottom-0 z-40 sm:hidden">
        <div className="ck-dock p-3" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
          <button onClick={startNew} className="ck-btn ck-btn-primary min-h-[54px] w-full rounded-2xl text-[15px]">
            <Plus size={19} strokeWidth={2.5} aria-hidden="true" /> New check
          </button>
        </div>
      </div>
    </div>
  );
}
