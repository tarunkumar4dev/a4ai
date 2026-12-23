// src/components/institute/fees/FeesReports.tsx — collection report of one month (fee_collection_summary): total,
// transactions, change vs the month before, mode-wise split, daily bars, class-wise collected / outstanding, and
// the month's payments (fee_payments, RLS) with a CSV export.
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MONTHS, downloadText, fmtDate, formatINR, istToday, modeLabel, toCsv } from "@/lib/fees/format";
import { feeKeys, fetchCollection, fetchMonthPayments } from "@/lib/fees/feesApi";
import { Badge, DayBars, EmptyState, ErrorState, Loading, ModeBadge, StatCard, input, label, td, th } from "./parts";

export default function FeesReports({ instituteId, instituteName }: { instituteId: string; instituteName: string }) {
  const today = istToday();
  const thisYear = Number(today.slice(0, 4));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [year, setYear] = useState(thisYear);
  const report = useQuery({ queryKey: feeKeys.collection(instituteId, month, year), queryFn: () => fetchCollection(instituteId, month, year) });
  const payments = useQuery({ queryKey: feeKeys.monthPayments(instituteId, month, year), queryFn: () => fetchMonthPayments(instituteId, month, year) });
  const r = report.data;
  const maxMode = Math.max(1, ...(r?.modes ?? []).map(m => m.amount));

  const exportCsv = () => {
    const rows = payments.data ?? [];
    downloadText(`${instituteName.replace(/[^\w-]+/g, "_")}_fees_${year}-${String(month).padStart(2, "0")}.csv`, toCsv([
      ["Receipt", "Date", "Student", "Amount (Rs)", "Mode", "Reference", "Status"],
      ...rows.map(p => [p.receipt_number, p.payment_date, p.student_name, p.total_amount, modeLabel(p.payment_mode), p.reference_number ?? "",
        p.is_reversed ? "Reversed" : "Received"]),
    ]));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className={label} htmlFor="fee-rep-month">Month</label>
          <select id="fee-rep-month" className={`${input} cursor-pointer`} value={month} onChange={e => setMonth(Number(e.target.value))}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="fee-rep-year">Year</label>
          <select id="fee-rep-year" className={`${input} cursor-pointer`} value={year} onChange={e => setYear(Number(e.target.value))}>
            {[thisYear, thisYear - 1, thisYear - 2, thisYear - 3].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <button onClick={exportCsv} disabled={!payments.data?.length} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target ml-auto">Export CSV</button>
      </div>

      {report.isLoading ? <Loading what="report" rows={5} /> : report.isError ? <ErrorState error={report.error} onRetry={() => report.refetch()} /> : r && (
        <>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-3 sm:gap-4">
            <StatCard title="Total collected" value={formatINR(r.total_collected)} />
            <StatCard title="Payments" value={r.total_transactions} />
            <StatCard title="vs previous month" value={r.change_percent == null ? "—"
              : <span className={r.change_percent >= 0 ? "text-green-600" : "text-red-600"}>{r.change_percent >= 0 ? "▲" : "▼"} {Math.abs(r.change_percent)}%</span>}
              sub={`${formatINR(r.previous_month_collected)} last month`} />
          </div>

          <div className="bg-white rounded-2xl card-shadow border border-slate-50 p-4 sm:p-6">
            <h3 className="text-[16px] font-bold text-slate-800 mb-4">By payment mode</h3>
            <ul className="space-y-3">
              {r.modes.map(m => (
                <li key={m.mode} className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 text-[13px]">
                  <span className="font-bold text-slate-700">{modeLabel(m.mode)}</span>
                  <div className="progress-bar-bg"><div className="progress-fill" style={{ width: `${(m.amount / maxMode) * 100}%`, background: "#FF7043" }} /></div>
                  <span className="stat-number text-slate-800 font-bold text-right">{formatINR(m.amount)} <span className="text-slate-400 font-medium">· {m.count}</span></span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-white rounded-2xl card-shadow border border-slate-50 p-4 sm:p-6">
            <h3 className="text-[16px] font-bold text-slate-800 mb-4">Daily collection · {MONTHS[month - 1]} {year}</h3>
            <DayBars days={r.days} />
          </div>

          <div className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-hidden">
            <h3 className="text-[16px] font-bold text-slate-800 px-4 sm:px-6 pt-4 pb-3">By class</h3>
            {r.classes.length === 0 ? <p className="px-6 pb-5 text-sm text-slate-500">Nothing collected or pending.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px]">
                  <thead className="bg-slate-50/70"><tr>
                    <th scope="col" className={th}>Class</th><th scope="col" className={`${th} text-right`}>Collected this month</th>
                    <th scope="col" className={`${th} text-right`}>Outstanding now</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-50">
                    {r.classes.map(c => (
                      <tr key={c.class_id ?? "none"}>
                        <td className={`${td} font-bold text-slate-800`}>{c.class_name}</td>
                        <td className={`${td} text-right stat-number`}>{formatINR(c.collected)}</td>
                        <td className={`${td} text-right stat-number`}>{formatINR(c.outstanding)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <div>
        <h3 className="text-[16px] font-bold text-slate-800 mb-3">Payments in {MONTHS[month - 1]} {year}</h3>
        {payments.isLoading ? <Loading what="payments" rows={4} /> : payments.isError ? <ErrorState error={payments.error} onRetry={() => payments.refetch()} />
          : !payments.data?.length ? <EmptyState text="No payments recorded in this month." /> : (
            <div className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-x-auto">
              <table className="w-full min-w-[640px]">
                <thead className="bg-slate-50/70"><tr>
                  <th scope="col" className={th}>Date</th><th scope="col" className={th}>Receipt</th><th scope="col" className={th}>Student</th>
                  <th scope="col" className={`${th} text-right`}>Amount</th><th scope="col" className={th}>Mode</th><th scope="col" className={th}>Status</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {payments.data.map(p => (
                    <tr key={p.receipt_number} className={p.is_reversed ? "bg-red-50/40" : ""}>
                      <td className={td}>{fmtDate(p.payment_date)}</td>
                      <td className={td}>{p.receipt_number}</td>
                      <td className={`${td} font-bold text-slate-800`}>{p.student_name}</td>
                      <td className={`${td} text-right stat-number ${p.is_reversed ? "line-through text-slate-400" : ""}`}>{formatINR(p.total_amount)}</td>
                      <td className={td}><ModeBadge mode={p.payment_mode} /></td>
                      <td className={td}>{p.is_reversed ? <Badge text="Reversed" cls="bg-red-100 text-red-600" /> : <span className="text-green-600 font-bold text-[12px]">Received</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>
    </div>
  );
}
