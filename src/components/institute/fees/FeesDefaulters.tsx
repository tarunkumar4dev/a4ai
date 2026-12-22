// src/components/institute/fees/FeesDefaulters.tsx — students with overdue fees (fee_defaulters), longest overdue
// first, filtered by "overdue for at least N days". Reminders to the selected parents or to all of them (wa.me).
import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fmtDate, formatINR } from "@/lib/fees/format";
import { feeKeys, fetchDefaulters, type DefaulterRow } from "@/lib/fees/feesApi";
import { EmptyState, ErrorState, Loading, OverdueDays, SortHeader, input, label, severityBorder, td, th } from "./parts";
import type { ReminderTarget } from "./ReminderModal";

type Key = "student_name" | "days_overdue" | "overdue_amount" | "total_outstanding";
const PAGE = 50;

export default function FeesDefaulters({ instituteId, onOpenStudent, onRemind }: {
  instituteId: string; onOpenStudent: (id: string) => void; onRemind: (t: ReminderTarget[]) => void;
}) {
  const [minText, setMinText] = useState("1");
  const [minDays, setMinDays] = useState(1);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: "asc" | "desc" }>({ key: "days_overdue", dir: "desc" });
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    const t = setTimeout(() => {
      const n = Number(minText);
      if (Number.isInteger(n) && n >= 0 && n <= 3650) setMinDays(n);
    }, 400);
    return () => clearTimeout(t);
  }, [minText]);

  const list = useQuery({ queryKey: feeKeys.defaulters(instituteId, minDays), queryFn: () => fetchDefaulters(instituteId, minDays) });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const dir = sort.dir === "asc" ? 1 : -1;
    return (list.data ?? [])
      .filter(r => !needle || r.student_name.toLowerCase().includes(needle) || (r.parent_phone ?? "").includes(needle))
      .sort((a, b) => {
        const x = a[sort.key], y = b[sort.key];
        const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
        return c * dir || a.student_name.localeCompare(b.student_name);
      });
  }, [list.data, q, sort]);

  const target = (r: DefaulterRow): ReminderTarget => ({ student_id: r.student_id, student_name: r.student_name, parent_name: r.parent_name,
    parent_phone: r.parent_phone, amount: r.overdue_amount, days_overdue: r.days_overdue });
  const toggle = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = rows.length > 0 && rows.every(r => picked.has(r.student_id));
  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
        <div className="sm:w-56">
          <label className={label} htmlFor="fee-min-days">Overdue for at least (days)</label>
          <input id="fee-min-days" className={input} inputMode="numeric" value={minText} onChange={e => setMinText(e.target.value.replace(/\D/g, "").slice(0, 4))} />
        </div>
        <div className="flex-1">
          <label className={label} htmlFor="fee-def-search">Search</label>
          <input id="fee-def-search" className={input} value={q} onChange={e => setQ(e.target.value)} placeholder="Student name or parent phone" autoComplete="off" />
        </div>
      </div>

      {list.isLoading ? <Loading what="defaulters" rows={6} />
        : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
        : !list.data?.length ? <EmptyState text="No overdue fees. All students are up to date. 🎉" />
        : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-slate-500">
                {rows.length} defaulter{rows.length === 1 ? "" : "s"} · {formatINR(rows.reduce((t, r) => t + r.overdue_amount, 0))} overdue
              </p>
              <div className="flex flex-wrap gap-2">
                <button disabled={picked.size === 0} onClick={() => onRemind(rows.filter(r => picked.has(r.student_id)).map(target))}
                  className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Remind selected{picked.size ? ` (${picked.size})` : ""}</button>
                <button onClick={() => onRemind(rows.map(target))} className="btn-orange px-4 py-2.5 rounded-xl text-[13px] touch-target">Send reminder to all defaulters</button>
              </div>
            </div>
            <div className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-x-auto">
              <table className="w-full min-w-[860px]">
                <thead className="bg-slate-50/70"><tr>
                  <th scope="col" className={`${th} w-10`}>
                    <input type="checkbox" aria-label="Select all defaulters" className="w-5 h-5 accent-[#FF7043]" checked={allPicked}
                      onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map(r => r.student_id)))} />
                  </th>
                  <SortHeader k="student_name" sort={sort} setSort={setSort}>Student</SortHeader>
                  <th scope="col" className={th}>Class</th>
                  <th scope="col" className={th}>Parent phone</th>
                  <SortHeader k="overdue_amount" sort={sort} setSort={setSort} align="right">Overdue amount</SortHeader>
                  <SortHeader k="total_outstanding" sort={sort} setSort={setSort} align="right">Outstanding</SortHeader>
                  <SortHeader k="days_overdue" sort={sort} setSort={setSort} align="right">Overdue</SortHeader>
                  <th scope="col" className={th}>Last payment</th>
                  <th scope="col" className={th}>Last reminder</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {rows.slice(0, shown).map(r => (
                    <tr key={r.student_id} className={`cursor-pointer hover:bg-[#FFF5F2] ${severityBorder(r.days_overdue)}`} onClick={() => onOpenStudent(r.student_id)}>
                      <td className={td} onClick={e => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${r.student_name}`} className="w-5 h-5 accent-[#FF7043]"
                          checked={picked.has(r.student_id)} onChange={() => toggle(r.student_id)} />
                      </td>
                      <td className={`${td} font-bold text-slate-800`}>
                        <button className="text-left hover:text-[#FF7043] min-h-[32px]" onClick={e => { e.stopPropagation(); onOpenStudent(r.student_id); }}>{r.student_name}</button>
                      </td>
                      <td className={td}>{r.class_name ?? "—"}</td>
                      <td className={td}>{r.parent_phone ?? <span className="text-slate-300">—</span>}</td>
                      <td className={`${td} text-right stat-number font-bold text-red-600`}>{formatINR(r.overdue_amount)}</td>
                      <td className={`${td} text-right stat-number`}>{formatINR(r.total_outstanding)}</td>
                      <td className={`${td} text-right`}><OverdueDays days={r.days_overdue} /></td>
                      <td className={td}>{fmtDate(r.last_payment_date)}</td>
                      <td className={td}>{r.last_reminder_date ? fmtDate(r.last_reminder_date) : "Never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > shown && (
              <button onClick={() => setShown(n => n + PAGE)} className="btn-ghost w-full py-3 rounded-xl text-[13px]">Show more ({rows.length - shown} left)</button>
            )}
          </>
        )}
    </div>
  );
}
