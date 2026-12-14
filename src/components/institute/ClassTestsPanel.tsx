// src/components/institute/ClassTestsPanel.tsx — institute dashboard → "Attendance & Marks": every class test the
// teachers marked on the attendance sheet (migration 49). Filter by class and period; open a test for its full marks
// sheet with ranks, Excel download and "Send to parents" (WhatsApp, TestMarksNotifyModal). Read-only: marks are
// entered / corrected by the teacher on the sheet. Light-only like the rest of /institute.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { formatMarks } from "@/lib/classTests";
import { listClassTests, loadTestSheet, ranks, type RegisterTest, type SheetRow } from "@/lib/classTestRegister";
import TestMarksNotifyModal from "@/components/attendance/TestMarksNotifyModal";

type Range = "30" | "90" | "all";
const RANGES: { key: Range; label: string }[] = [{ key: "30", label: "Last 30 days" }, { key: "90", label: "Last 90 days" }, { key: "all", label: "All time" }];

const isoDaysAgo = (n: number) => {
  const d = new Date(); d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const pctOf = (v: number | null, max: number) => (v == null || max <= 0 ? null : Math.round((v / max) * 1000) / 10);
const pctTone = (p: number | null) => (p == null ? "text-slate-500" : p >= 75 ? "text-emerald-700" : p >= 50 ? "text-amber-700" : "text-red-700");
const errText = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message) || "Something went wrong.";

const BTN = "inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3.5 text-[13px] font-bold disabled:opacity-50";

export default function ClassTestsPanel({ instituteId, instituteName, batches, senderName }: {
  instituteId: string; instituteName: string; batches: { id: string; name: string }[]; senderName: string;
}) {
  const [batchId, setBatchId] = useState("");
  const [range, setRange] = useState<Range>("30");
  const [state, setState] = useState<{ loading: boolean; error: string | null; available: boolean; tests: RegisterTest[] }>(
    { loading: true, error: null, available: true, tests: [] });
  const [open, setOpen] = useState<RegisterTest | null>(null);
  const batchName = useMemo(() => new Map(batches.map((b) => [b.id, b.name])), [batches]);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const r = await listClassTests(instituteId, batchId || null, range === "all" ? null : isoDaysAgo(Number(range)));
      setState({ loading: false, error: null, available: r.available, tests: r.tests });
    } catch (e) {
      console.error("class tests:", e);
      setState((s) => ({ ...s, loading: false, error: `Couldn't load the class tests: ${errText(e)}` }));
    }
  }, [instituteId, batchId, range]);
  useEffect(() => { load(); }, [load]);

  if (!state.loading && !state.available) return null;   // migration 49 not on this database yet

  return (
    <section className="rounded-2xl border border-slate-50 bg-white p-4 card-shadow sm:p-6" aria-labelledby="ct-title" data-testid="class-tests-panel">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="ct-title" className="text-[16px] font-bold text-slate-800">Class test marks</h3>
          <p className="mt-0.5 text-[13px] text-slate-500">Tests teachers marked on the attendance sheet. Open one for every student's marks.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select value={batchId} onChange={(e) => setBatchId(e.target.value)} aria-label="Class"
            className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700">
            <option value="">All classes</option>
            {batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Period"
            className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700">
            {RANGES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </div>
      </div>

      {state.error ? (
        <div role="alert" className="rounded-xl bg-red-50 p-4">
          <p className="text-[13px] font-semibold text-red-700">{state.error}</p>
          <button type="button" onClick={load} className={`${BTN} mt-2 bg-slate-900 text-white`}>Try again</button>
        </div>
      ) : state.loading && state.tests.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-slate-500" aria-busy="true">Loading tests…</p>
      ) : state.tests.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-slate-500">
          No class tests in this period. Teachers add them in Attendance &amp; Marks: tick "Test on this day" and type the marks.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100" aria-label="Class tests">
          {state.tests.map((t) => {
            const avgPct = pctOf(t.avg, t.maxMarks);
            return (
              <li key={t.id}>
                <button type="button" onClick={() => setOpen(t)}
                  className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-2 py-3 text-left hover:bg-slate-50">
                  <span className="w-24 shrink-0 text-[12px] font-semibold tabular-nums text-slate-500">{day(t.date)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-bold text-slate-800">{t.subjectName} · {t.title}</span>
                    <span className="block truncate text-[12px] text-slate-500">
                      {batchName.get(t.batchId) ?? "Class"} · out of {formatMarks(t.maxMarks)} · {t.scored} marked{t.absent ? ` · ${t.absent} absent` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`block text-[14px] font-extrabold tabular-nums ${pctTone(avgPct)}`}>
                      {t.avg == null ? "—" : `avg ${formatMarks(t.avg)}`}{avgPct != null ? ` (${avgPct}%)` : ""}
                    </span>
                    {t.highest != null && <span className="block text-[12px] tabular-nums text-slate-500">highest {formatMarks(t.highest)}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {open && (
        <TestSheetDialog test={open} className={batchName.get(open.batchId) ?? "Class"} instituteName={instituteName}
          senderName={senderName} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

function TestSheetDialog({ test, className, instituteName, senderName, onClose }: {
  test: RegisterTest; className: string; instituteName: string; senderName: string; onClose: () => void;
}) {
  const [rows, setRows] = useState<SheetRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notify, setNotify] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(() => {
    setError(null); setRows(null);
    loadTestSheet(test).then(setRows).catch((e) => { console.error("test sheet:", e); setError(`Couldn't load the marks: ${errText(e)}`); });
  }, [test]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !notify) onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose, notify]);

  const rank = useMemo(() => (rows ? ranks(rows) : new Map<string, number>()), [rows]);

  const exportXlsx = async () => {
    if (!rows) return;
    setExporting(true);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((r) => ({
        Roll_No: r.rollNo, Student: r.name,
        Marks: r.absent ? "Absent" : r.marks == null ? "" : r.marks,
        Out_Of: test.maxMarks, Percent: r.absent ? "" : pctOf(r.marks, test.maxMarks) ?? "",
        Rank: rank.get(r.studentId) ?? "", Note: r.inClass ? "" : "No longer in this class",
      }))), "Marks");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
        { Item: "Class", Value: className }, { Item: "Subject", Value: test.subjectName }, { Item: "Test", Value: test.title },
        { Item: "Date", Value: test.date }, { Item: "Out of", Value: test.maxMarks }, { Item: "Marked", Value: test.scored },
        { Item: "Absent", Value: test.absent }, { Item: "Average", Value: test.avg ?? "" }, { Item: "Highest", Value: test.highest ?? "" },
        { Item: "Lowest", Value: test.lowest ?? "" },
      ]), "Summary");
      const safe = `${className}_${test.subjectName}_${test.date}`.replace(/[^\w-]+/g, "_");
      XLSX.writeFile(wb, `a4ai_marks_${safe}.xlsx`);
    } catch (e) {
      console.error("marks export:", e);
      setError("Couldn't create the Excel file. Try again.");
    } finally {
      setExporting(false);
    }
  };

  // the WhatsApp modal sits NEXT to this overlay, not inside it: React clicks bubble through the component tree,
  // so a click on its backdrop would also close this dialog
  return createPortal(
    <>
    <div role="dialog" aria-modal="true" aria-label={`${test.subjectName} · ${test.title}`}
      className="fixed inset-0 z-[250] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:max-w-2xl sm:rounded-2xl">
        <div className="border-b border-slate-100 px-4 pb-3 pt-4 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="truncate text-base font-bold text-slate-900 sm:text-lg">{test.subjectName} · {test.title}</h3>
              <p className="mt-0.5 text-[12px] text-slate-500">
                {className} · {day(test.date)} · out of {formatMarks(test.maxMarks)} · {test.scored} marked{test.absent ? ` · ${test.absent} absent` : ""}
                {test.avg != null && ` · avg ${formatMarks(test.avg)} · highest ${formatMarks(test.highest)}`}
              </p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 rounded-lg px-2 py-1 text-lg leading-none text-slate-400 hover:text-slate-700">×</button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => setNotify(true)} disabled={!rows} className={`${BTN} bg-[#25D366] text-white hover:bg-[#1eb558]`}>📱 Send to parents</button>
            <button type="button" onClick={exportXlsx} disabled={!rows || exporting} className={`${BTN} border border-slate-200 text-slate-700 hover:bg-slate-50`}>
              {exporting ? "Preparing…" : "⬇ Excel"}
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-4 py-2 sm:px-5">
          {error ? (
            <div role="alert" className="my-3 rounded-xl bg-red-50 p-4">
              <p className="text-[13px] font-semibold text-red-700">{error}</p>
              <button type="button" onClick={load} className={`${BTN} mt-2 bg-slate-900 text-white`}>Try again</button>
            </div>
          ) : !rows ? (
            <p className="py-8 text-center text-[13px] text-slate-500" aria-busy="true">Loading marks…</p>
          ) : (
            <table className="w-full text-left" aria-label="Marks">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-400">
                  <th className="py-2 pr-2 font-bold">Roll</th><th className="py-2 pr-2 font-bold">Student</th>
                  <th className="py-2 pr-2 text-right font-bold">Marks</th><th className="py-2 pr-2 text-right font-bold">%</th>
                  <th className="py-2 text-right font-bold">Rank</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const p = r.absent ? null : pctOf(r.marks, test.maxMarks);
                  return (
                    <tr key={r.studentId} className="border-b border-slate-50 last:border-0">
                      <td className="py-2 pr-2 text-[12px] tabular-nums text-slate-500">{r.rollNo || "—"}</td>
                      <td className="py-2 pr-2 text-[13px] font-semibold text-slate-800">
                        {r.name}{!r.inClass && <span className="ml-1 text-[11px] font-normal text-slate-400">(left class)</span>}
                      </td>
                      <td className="py-2 pr-2 text-right text-[13px] font-bold tabular-nums">
                        {r.absent ? <span className="text-red-600">Absent</span> : r.marks == null ? <span className="font-normal text-slate-400">Not entered</span> : formatMarks(r.marks)}
                      </td>
                      <td className={`py-2 pr-2 text-right text-[13px] font-semibold tabular-nums ${pctTone(p)}`}>{p == null ? "" : `${p}%`}</td>
                      <td className="py-2 text-right text-[13px] tabular-nums text-slate-600">{rank.get(r.studentId) ?? ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>

      {notify && rows && (
        <TestMarksNotifyModal onClose={() => setNotify(false)}
          rows={rows.map((r) => ({ student_id: r.studentId, student_name: r.name, guardian_phone: r.parentPhone, guardian_name: r.parentName, marks: r.marks, absent: r.absent }))}
          info={{ institute_name: instituteName, class_name: className, subject_name: test.subjectName, test_title: test.title,
                  date: test.date, max_marks: test.maxMarks, teacher_name: senderName }} />
      )}
    </>,
    document.body,
  );
}
