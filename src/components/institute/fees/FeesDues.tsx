// src/components/institute/fees/FeesDues.tsx — dues of one class (fee_dues_by_class): search, sort, overdue colour
// band, tick students → WhatsApp reminder, tap a row → the student's ledger. 50 rows at a time.
import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fmtDate, formatINR } from "@/lib/fees/format";
import { feeKeys, fetchDues, type DuesRow } from "@/lib/fees/feesApi";
import { EmptyState, ErrorState, Loading, OverdueDays, SortHeader, input, label, severityBorder, td, th } from "./parts";
import type { ReminderTarget } from "./ReminderModal";

type Key = "student_name" | "outstanding" | "days_overdue" | "total_paid";
const PAGE = 50;

interface Props {
  instituteId: string;
  classes: { id: string; name: string }[];
  classId: string;
  onClass: (id: string) => void;
  onOpenStudent: (id: string) => void;
  onRemind: (targets: ReminderTarget[]) => void;
}

export default function FeesDues({ instituteId, classes, classId, onClass, onOpenStudent, onRemind }: Props) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: "asc" | "desc" }>({ key: "outstanding", dir: "desc" });
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [shown, setShown] = useState(PAGE);
  const dues = useQuery({ queryKey: feeKeys.dues(instituteId, classId), queryFn: () => fetchDues(classId), enabled: !!classId });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (dues.data ?? []).filter(r => !needle || r.student_name.toLowerCase().includes(needle)
      || (r.parent_phone ?? "").includes(needle) || (r.roll_no ?? "").toLowerCase() === needle);
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
      return c * dir || a.student_name.localeCompare(b.student_name);
    });
  }, [dues.data, q, sort]);

  const pickedRows = rows.filter(r => picked.has(r.student_id) && r.outstanding > 0);
  const toggle = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const withDues = rows.filter(r => r.outstanding > 0);
  const allPicked = withDues.length > 0 && withDues.every(r => picked.has(r.student_id));
  const target = (r: DuesRow): ReminderTarget => ({ student_id: r.student_id, student_name: r.student_name, parent_name: r.parent_name,
    parent_phone: r.parent_phone, amount: r.outstanding, days_overdue: r.days_overdue });

  if (!classes.length) return <EmptyState text="No classes yet. Create a class first (Classes tab)." />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
        <div className="sm:w-64">
          <label className={label} htmlFor="fee-dues-class">Class</label>
          <select id="fee-dues-class" className={`${input} cursor-pointer`} value={classId}
            onChange={e => { onClass(e.target.value); setPicked(new Set()); setShown(PAGE); }}>
            <option value="" disabled>Choose a class</option>
            {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="flex-1">
          <label className={label} htmlFor="fee-dues-search">Search</label>
          <input id="fee-dues-search" className={input} value={q} onChange={e => setQ(e.target.value)} placeholder="Student name, roll no. or parent phone" autoComplete="off" />
        </div>
      </div>

      {!classId ? <EmptyState text="Choose a class to see its dues." />
        : dues.isLoading ? <Loading what="dues" rows={6} />
        : dues.isError ? <ErrorState error={dues.error} onRetry={() => dues.refetch()} />
        : !dues.data?.length ? <EmptyState text="No active students in this class." />
        : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-slate-500">
                {rows.length} student{rows.length === 1 ? "" : "s"} · {formatINR(rows.reduce((t, r) => t + r.outstanding, 0))} outstanding
              </p>
              <button disabled={pickedRows.length === 0} onClick={() => onRemind(pickedRows.map(target))}
                className="btn-orange px-4 py-2.5 rounded-xl text-[13px] touch-target">
                Send reminder to selected{pickedRows.length ? ` (${pickedRows.length})` : ""}
              </button>
            </div>
            <div className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead className="bg-slate-50/70"><tr>
                  <th scope="col" className={`${th} w-10`}>
                    <input type="checkbox" aria-label="Select everyone with dues" className="w-5 h-5 accent-[#FF7043]" checked={allPicked}
                      onChange={() => setPicked(allPicked ? new Set() : new Set(withDues.map(r => r.student_id)))} />
                  </th>
                  <SortHeader k="student_name" sort={sort} setSort={setSort}>Student</SortHeader>
                  <th scope="col" className={th}>Parent phone</th>
                  <th scope="col" className={`${th} text-right`}>Total due</th>
                  <SortHeader k="total_paid" sort={sort} setSort={setSort} align="right">Paid</SortHeader>
                  <SortHeader k="outstanding" sort={sort} setSort={setSort} align="right">Outstanding</SortHeader>
                  <SortHeader k="days_overdue" sort={sort} setSort={setSort} align="right">Overdue</SortHeader>
                  <th scope="col" className={th}>Last payment</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {rows.slice(0, shown).map(r => (
                    <tr key={r.student_id} className={`cursor-pointer hover:bg-[#FFF5F2] ${severityBorder(r.days_overdue)}`} onClick={() => onOpenStudent(r.student_id)}>
                      <td className={td} onClick={e => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${r.student_name}`} className="w-5 h-5 accent-[#FF7043]"
                          disabled={r.outstanding <= 0} checked={picked.has(r.student_id)} onChange={() => toggle(r.student_id)} />
                      </td>
                      <td className={`${td} font-bold text-slate-800`}>
                        <button className="text-left hover:text-[#FF7043] min-h-[32px]" onClick={e => { e.stopPropagation(); onOpenStudent(r.student_id); }}>
                          {r.student_name}{r.roll_no ? <span className="text-slate-400 font-medium"> · {r.roll_no}</span> : null}
                        </button>
                      </td>
                      <td className={td}>{r.parent_phone ?? <span className="text-slate-300">—</span>}</td>
                      <td className={`${td} text-right stat-number`}>{formatINR(r.total_due)}</td>
                      <td className={`${td} text-right stat-number`}>{formatINR(r.total_paid)}</td>
                      <td className={`${td} text-right stat-number font-bold ${r.outstanding > 0 ? "text-slate-900" : "text-green-600"}`}>
                        {r.outstanding > 0 ? formatINR(r.outstanding) : "Paid up"}
                      </td>
                      <td className={`${td} text-right`}><OverdueDays days={r.days_overdue} /></td>
                      <td className={td}>{fmtDate(r.last_payment_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > shown && (
              <button onClick={() => setShown(n => n + PAGE)} className="btn-ghost w-full py-3 rounded-xl text-[13px]">
                Show more ({rows.length - shown} left)
              </button>
            )}
          </>
        )}
    </div>
  );
}
