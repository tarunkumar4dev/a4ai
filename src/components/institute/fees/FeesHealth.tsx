// src/components/institute/fees/FeesHealth.tsx — Fees → Settings "System health" (fee_health, migration 62): last good
// run of each fee job (red when a daily job hasn't succeeded for 36 h), WhatsApp messages sent / failed in 7 days,
// and the failed parents with a manual WhatsApp button. Turns silent failures into visible ones.
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { waLink } from "@/lib/whatsapp";
import { feeKeys, fetchHealth, fetchReconcile } from "@/lib/fees/feesApi";
import { Badge, ErrorState, Loading } from "./parts";

const JOB: Record<string, string> = {
  fee_cron_generate_installments: "New installments (daily 00:30)",
  fee_cron_apply_late_fees: "Late fees (daily 08:00)",
  fee_cron_weekly_owner_summary: "Weekly owner summary (Mon 09:00)",
};
const CHECK: Record<string, string> = {
  allocations_equal_payments: "Payment splits add up to the payments",
  each_payment_balanced: "Every payment's split equals its amount",
  installment_paid_matches: "Each installment's paid amount matches its payments",
  no_over_allocation: "No installment received more than it owed",
  summary_matches_classes: "Dashboard totals equal the class rows",
  monthly_collection_matches: "Monthly reports equal that month's payments",
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "never");

export default function FeesHealth({ instituteId, extra }: { instituteId: string; extra?: React.ReactNode }) {
  const health = useQuery({ queryKey: feeKeys.health(instituteId), queryFn: () => fetchHealth(instituteId), refetchInterval: 60_000 });
  const [showFailed, setShowFailed] = useState(false);
  const recon = useQuery({ queryKey: [...feeKeys.health(instituteId), "reconcile"], queryFn: () => fetchReconcile(instituteId), staleTime: 5 * 60_000 });
  if (health.isLoading) return <Loading what="system health" rows={2} />;
  if (health.isError) return <ErrorState error={health.error} onRetry={() => health.refetch()} />;
  const h = health.data!;
  const anyStale = h.jobs.some(j => j.stale);

  return (
    <section className={`bg-white rounded-2xl card-shadow border p-4 sm:p-6 ${anyStale || h.failed_7d > 0 ? "border-red-100" : "border-slate-50"}`} aria-labelledby="fee-health-title">
      <h3 id="fee-health-title" className="text-[16px] font-bold text-slate-800 mb-3">System health</h3>
      <ul className="space-y-2">
        {h.jobs.map(j => (
          <li key={j.job_name} className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className={`w-2.5 h-2.5 rounded-full ${j.stale ? "bg-red-500" : "bg-green-500"}`} aria-hidden="true" />
            <span className="font-bold text-slate-700">{JOB[j.job_name] ?? j.job_name}</span>
            <span className="text-slate-500">last success: {when(j.last_success_at)}</span>
            {j.stale && <Badge text="Not running" cls="bg-red-100 text-red-600" />}
            {j.last_status && j.last_status !== "success" && <span className="text-[11px] text-red-600">last run {j.last_status}{j.last_error ? `: ${j.last_error.slice(0, 120)}` : ""}</span>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-x-6 gap-y-2 mt-4 text-[13px]">
        <span><b className="stat-number">{h.sent_7d}</b> WhatsApp sent (7 days)</span>
        <span className={h.failed_7d > 0 ? "text-red-600" : ""}><b className="stat-number">{h.failed_7d}</b> failed (7 days)</span>
        {h.queued_now > 0 && <span><b className="stat-number">{h.queued_now}</b> waiting to send</span>}
        {h.failed_7d > 0 && (
          <button onClick={() => setShowFailed(v => !v)} aria-expanded={showFailed} className="font-bold text-[#FF7043] hover:underline min-h-[32px]">
            {showFailed ? "Hide" : "See which parents"}
          </button>
        )}
      </div>
      {showFailed && (
        <ul className="mt-3 space-y-2">
          {h.failed.map(f => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-red-100 bg-red-50/40 p-3 text-[12px]">
              <span className="font-bold text-slate-800">{f.student_name ?? "Owner summary"}</span>
              <span className="text-slate-500">{f.kind.replace("_", " ")} · {f.parent_name ?? ""} {f.phone}</span>
              <span className="text-red-600 flex-1 min-w-[160px]">{(f.error ?? "").slice(0, 160)}</span>
              {f.text && <a href={waLink(f.text, f.phone)} target="_blank" rel="noopener noreferrer" className="font-bold text-slate-600 underline min-h-[32px] inline-flex items-center">WhatsApp manually</a>}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 pt-4 border-t border-slate-100 text-[13px]" data-testid="fee-reconcile">
        {recon.isLoading ? <span className="text-slate-400">Checking the ledger…</span>
          : recon.isError ? <span className="text-slate-500">Ledger check unavailable.</span>
          : recon.data?.ok ? <span className="text-green-700 font-bold">✓ Ledger check: every total matches its payments and installments.</span>
          : (
            <div role="alert" className="text-red-600">
              <p className="font-bold">✗ Ledger check found a mismatch — tell the a4ai team before recording more payments.</p>
              <ul className="list-disc pl-5 mt-1">
                {recon.data?.checks.filter(c => !c.ok).map(c => <li key={c.name}>{CHECK[c.name] ?? c.name} (difference: {String(c.discrepancy)})</li>)}
              </ul>
            </div>
          )}
      </div>
      {extra}
    </section>
  );
}
