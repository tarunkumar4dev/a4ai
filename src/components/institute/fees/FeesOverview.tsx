// src/components/institute/fees/FeesOverview.tsx — landing screen of Fees: this month's collection, outstanding,
// overdue, collection rate (fee_dues_summary for the current academic year + fee_collection_summary for this
// month), the daily collection bars, class-wise status and the latest payments.
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Icons } from "@/pages/institute/dashboardTheme";
import { academicYearOf, fmtDate, formatINR, istToday } from "@/lib/fees/format";
import { feeKeys, fetchCollection, fetchRecent, fetchStructures, fetchSummary } from "@/lib/fees/feesApi";
import { Badge, DayBars, EmptyState, ErrorState, Loading, ModeBadge, StatCard, td, th } from "./parts";
import type { FeeView } from "./FeesTab";

interface Props {
  instituteId: string;
  onNav: (v: FeeView) => void;
  onOpenClass: (classId: string) => void;
  onRecordPayment: () => void;
}

export default function FeesOverview({ instituteId, onNav, onOpenClass, onRecordPayment }: Props) {
  const today = istToday();
  const ay = academicYearOf(today);
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const structures = useQuery({ queryKey: feeKeys.structures(instituteId), queryFn: () => fetchStructures(instituteId) });
  const summary = useQuery({ queryKey: feeKeys.summary(instituteId, ay), queryFn: () => fetchSummary(instituteId, ay) });
  const collection = useQuery({ queryKey: feeKeys.collection(instituteId, month, year), queryFn: () => fetchCollection(instituteId, month, year) });
  const recent = useQuery({ queryKey: feeKeys.recent(instituteId, 10), queryFn: () => fetchRecent(instituteId, 10) });

  if (structures.isLoading) return <Loading what="fees" rows={5} />;
  if (structures.isError) return <ErrorState error={structures.error} onRetry={() => structures.refetch()} />;
  if (!structures.data?.length) {
    return (
      <EmptyState text="No fee structures yet. Create your first fee structure to get started."
        action={<button onClick={() => onNav("settings")} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] mx-auto touch-target"><Icons.Plus /> Create fee structure</button>} />
    );
  }

  const s = summary.data, c = collection.data;
  const change = c?.change_percent;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <button onClick={onRecordPayment} className="btn-orange px-4 py-2.5 rounded-xl text-[13px] touch-target" data-testid="fee-record-payment"><Icons.Plus /> Record payment</button>
        <button onClick={() => onNav("defaulters")} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target"><Icons.Bell /> Send reminders</button>
        <button onClick={() => onNav("defaulters")} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">View defaulters</button>
      </div>

      {summary.isError ? <ErrorState error={summary.error} onRetry={() => summary.refetch()} /> : (
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <StatCard title="Collected this month" icon={<Icons.Chart />} tint="bg-green-100 text-green-600"
            value={c ? formatINR(c.total_collected) : "…"}
            sub={c ? (change == null ? `${c.total_transactions} payments` : `${change >= 0 ? "▲" : "▼"} ${Math.abs(change)}% vs last month`) : null} />
          <StatCard title="Outstanding" icon={<Icons.Layers />} tint="bg-orange-100 text-[#FF7043]"
            value={s ? formatINR(s.total_outstanding) : "…"} sub={s ? `${s.student_count} students with fees · ${ay}` : null} />
          <StatCard title="Overdue" icon={<Icons.Bell />} tint="bg-red-100 text-red-500"
            value={s ? formatINR(s.total_overdue) : "…"} sub={s ? `${s.defaulter_count} defaulter${s.defaulter_count === 1 ? "" : "s"}` : null} />
          <StatCard title="Collection rate" icon={<Icons.Check />} tint="bg-blue-100 text-blue-600"
            value={s ? (s.collection_rate == null ? "—" : `${s.collection_rate}%`) : "…"} sub={s ? `${formatINR(s.total_collected)} of ${formatINR(s.total_due)}` : null} />
        </div>
      )}

      <div className="bg-white rounded-2xl card-shadow border border-slate-50 p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[16px] font-bold text-slate-800">Daily collection · {new Date(year, month - 1, 1).toLocaleString("en-IN", { month: "long" })}</h3>
          <button onClick={() => onNav("reports")} className="text-[12px] font-bold text-[#FF7043] hover:underline min-h-[44px] px-2">Report →</button>
        </div>
        {collection.isError ? <ErrorState error={collection.error} onRetry={() => collection.refetch()} />
          : c ? <DayBars days={c.days} /> : <div className="h-40" />}
      </div>

      <div className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-hidden">
        <h3 className="text-[16px] font-bold text-slate-800 px-4 sm:px-6 pt-4 sm:pt-5 pb-3">Class-wise status · {ay}</h3>
        {summary.isLoading ? <div className="p-4"><Loading what="classes" rows={3} /></div> : s && s.classes.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-slate-500">No fees assigned for {ay} yet. Open Settings → Assign to a class.</p>
        ) : s && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead className="bg-slate-50/70"><tr>
                <th scope="col" className={th}>Class</th><th scope="col" className={`${th} text-right`}>Students</th>
                <th scope="col" className={`${th} text-right`}>Collected</th><th scope="col" className={`${th} text-right`}>Outstanding</th>
                <th scope="col" className={`${th} text-right`}>Overdue</th><th scope="col" className={`${th} text-right`}>Collection</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {s.classes.map(r => (
                  <tr key={r.class_id ?? "none"} className={r.class_id ? "cursor-pointer hover:bg-[#FFF5F2]" : ""}
                    onClick={r.class_id ? () => onOpenClass(r.class_id!) : undefined}>
                    <td className={`${td} font-bold text-slate-800`}>
                      {r.class_id ? <button className="text-left hover:text-[#FF7043] min-h-[32px]" onClick={e => { e.stopPropagation(); onOpenClass(r.class_id!); }}>{r.class_name}</button> : r.class_name}
                    </td>
                    <td className={`${td} text-right stat-number`}>{r.student_count}</td>
                    <td className={`${td} text-right stat-number`}>{formatINR(r.total_collected)}</td>
                    <td className={`${td} text-right stat-number`}>{formatINR(r.outstanding)}</td>
                    <td className={`${td} text-right stat-number ${r.overdue > 0 ? "text-red-600 font-bold" : ""}`}>{formatINR(r.overdue)}</td>
                    <td className={`${td} text-right`}>
                      <div className="flex items-center justify-end gap-2">
                        <div className="progress-bar-bg w-16"><div className="progress-fill" style={{ width: `${Math.min(r.collection_rate ?? 0, 100)}%`, background: "#FF7043" }} /></div>
                        <span className="stat-number font-bold w-12 text-right">{r.collection_rate == null ? "—" : `${r.collection_rate}%`}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[16px] font-bold text-slate-800">Recent payments</h3>
          <button onClick={() => onNav("reports")} className="text-[12px] font-bold text-[#FF7043] hover:underline min-h-[44px] px-2">View all →</button>
        </div>
        {recent.isError ? <ErrorState error={recent.error} onRetry={() => recent.refetch()} /> : recent.isLoading ? <Loading what="payments" rows={3} />
          : !recent.data?.length ? <EmptyState text="No payments recorded yet." /> : (
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {recent.data.map(p => (
                <li key={p.payment_id} className={`bg-white rounded-2xl p-3.5 card-shadow border border-slate-50 ${p.is_reversed ? "opacity-70" : ""}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={`text-[13px] font-bold text-slate-800 truncate ${p.is_reversed ? "line-through" : ""}`}>{p.student_name}</p>
                      <p className="text-[11px] text-slate-400 truncate">{p.allocation_summary ?? ""}{p.class_name ? ` · ${p.class_name}` : ""}</p>
                    </div>
                    <p className={`text-[15px] font-black text-slate-900 stat-number shrink-0 ${p.is_reversed ? "line-through" : ""}`}>{formatINR(p.amount)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-slate-500">
                    <ModeBadge mode={p.payment_mode} />
                    {p.is_reversed && <Badge text="Reversed" cls="bg-red-100 text-red-600" />}
                    <span>{fmtDate(p.payment_date)}</span><span className="text-slate-300">·</span><span>{p.receipt_number}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}
