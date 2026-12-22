// src/components/institute/fees/StudentLedger.tsx — one student's fee history (fee_student_ledger): totals, every fee
// with its installments, payments (reversed ones struck through with the reason), waivers. Actions: record a
// payment, WhatsApp reminder (server outbox) + a manual WhatsApp fallback, receipt PDFs, the message log, reverse a
// payment / waive an installment (owner / admin — the RPCs check that).
import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/pages/institute/instituteToast";
import { waLink } from "@/lib/whatsapp";
import { fmtDate, formatINR, paiseToRupees, reminderText, toPaise } from "@/lib/fees/format";
import { downloadReceiptPdf, downloadStatementPdf } from "@/lib/fees/feePdf";
import { feeKeys, feesInvalidate, fetchLedger, fetchReceipt, reversePayment, waiveInstallment, type FeeError, type LedgerInstallment, type LedgerPayment, type ReminderRequest } from "@/lib/fees/feesApi";
import { Badge, ErrorState, InstallmentBadges, Loading, ModeBadge, StatCard, td, th } from "./parts";
import PromptModal from "./PromptModal";
import type { PaymentStudent } from "./RecordPaymentModal";

interface Props {
  instituteId: string;
  instituteName: string;
  studentId: string;
  onBack: () => void;
  onRecordPayment: (s: PaymentStudent) => void;
  onRemind: (req: ReminderRequest) => void;
  /** false = teacher view: no reminders, no manual WhatsApp, no reverse / waive (the RPCs refuse those anyway) */
  canManage?: boolean;
}

export default function StudentLedger({ instituteId, instituteName, studentId, onBack, onRecordPayment, onRemind, canManage = true }: Props) {
  const qc = useQueryClient();
  const ledger = useQuery({ queryKey: feeKeys.ledger(instituteId, studentId), queryFn: () => fetchLedger(studentId) });
  const [reverse, setReverse] = useState<LedgerPayment | null>(null);
  const [waive, setWaive] = useState<LedgerInstallment | null>(null);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const receiptPdf = async (paymentId: string) => {
    setPdfBusy(paymentId);
    try { await downloadReceiptPdf(await fetchReceipt(paymentId)); }
    catch (e) { toast.error((e as FeeError).message || "Couldn't make the receipt PDF"); }
    finally { setPdfBusy(null); }
  };

  const back = (
    <button onClick={onBack} className="text-[13px] font-bold text-slate-500 hover:text-[#FF7043] min-h-[44px] pr-3">← Back</button>
  );
  if (ledger.isLoading) return <div>{back}<Loading what="ledger" rows={6} /></div>;
  if (ledger.isError) return <div>{back}<ErrorState error={ledger.error} onRetry={() => ledger.refetch()} /></div>;
  const L = ledger.data!;
  const st = L.student;
  const paymentStudent: PaymentStudent = { id: st.id, name: st.name, parent_name: st.parent_name, parent_phone: st.parent_phone, class_name: st.class_name };
  const oldestOverdue = Math.max(0, ...L.assignments.flatMap(a => a.installments).filter(i => i.due_status === "overdue").map(i => i.days_past_due));

  return (
    <div className="space-y-5">
      {back}
      <div className="bg-white rounded-2xl card-shadow border border-slate-50 p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-2xl font-black text-slate-900">{st.name}</h2>
            <p className="text-[13px] text-slate-500 mt-1">
              {[st.class_name, st.roll_no ? `Roll ${st.roll_no}` : null].filter(Boolean).join(" · ") || "No class"}
            </p>
            <p className="text-[13px] text-slate-500">{[st.parent_name, st.parent_phone].filter(Boolean).join(" · ") || "No parent details"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => onRecordPayment(paymentStudent)} className="btn-orange px-4 py-2.5 rounded-xl text-[13px] touch-target">Record payment</button>
            <button onClick={() => downloadStatementPdf(L, instituteName).catch(() => toast.error("Couldn't make the statement PDF"))}
              className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Download statement</button>
            {canManage && <button disabled={L.summary.outstanding <= 0}
              onClick={() => onRemind({ studentIds: [st.id] })}
              className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Send reminder</button>}
            {canManage && st.parent_phone && L.summary.outstanding > 0 && (
              <a href={waLink(reminderText({ parentName: st.parent_name, studentName: st.name, amount: L.summary.outstanding,
                  daysOverdue: oldestOverdue, instituteName }), st.parent_phone)}
                target="_blank" rel="noopener noreferrer" title="Opens WhatsApp on this device — not sent or logged by a4ai"
                className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target inline-flex items-center">WhatsApp manually</a>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
          <StatCard title="Total due" value={formatINR(L.summary.total_due)} />
          <StatCard title="Paid" value={formatINR(L.summary.total_paid)} sub={L.summary.total_waived > 0 ? `${formatINR(L.summary.total_waived)} waived` : null} />
          <StatCard title="Outstanding" value={formatINR(L.summary.outstanding)} />
          <StatCard title="Overdue" value={<span className={L.summary.overdue > 0 ? "text-red-600" : ""}>{formatINR(L.summary.overdue)}</span>} />
        </div>
      </div>

      {L.assignments.length === 0 && <p className="text-sm text-slate-500 bg-white rounded-2xl p-6 card-shadow">No fee is assigned to {st.name} yet.</p>}
      {L.assignments.map(a => (
        <section key={a.assignment_id} className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-hidden">
          <header className="px-4 sm:px-6 pt-4 pb-3 flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-bold text-slate-800">{a.fee_name}</h3>
            <span className="text-[12px] text-slate-400">{a.academic_year}{a.recurrence ? ` · ${a.recurrence.replace("_", "-")}` : " · one-time"}</span>
            {a.discount_name && <Badge text={`${a.discount_name} · ${a.discount_value}`} cls="bg-blue-50 text-blue-600" />}
            {!a.is_active && <Badge text="Stopped" cls="bg-slate-100 text-slate-500" />}
          </header>
          {a.installments.length === 0 ? <p className="px-6 pb-5 text-sm text-slate-500">No installment has started yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px]">
                <thead className="bg-slate-50/70"><tr>
                  <th scope="col" className={th}>Period</th><th scope="col" className={th}>Due</th>
                  <th scope="col" className={`${th} text-right`}>Amount</th><th scope="col" className={`${th} text-right`}>Paid</th>
                  <th scope="col" className={`${th} text-right`}>Balance</th><th scope="col" className={th}>Status</th><th scope="col" className={th}><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {a.installments.map(i => (
                    <tr key={i.id}>
                      <td className={`${td} font-bold text-slate-800`}>{i.label}</td>
                      <td className={td}>{fmtDate(i.due_date)}</td>
                      <td className={`${td} text-right stat-number`} title={i.discount_amount || i.late_fee ? `${formatINR(i.base_amount)} − ${formatINR(i.discount_amount)} discount + ${formatINR(i.late_fee)} late fee` : undefined}>
                        {formatINR(i.net_amount)}
                        {i.late_fee > 0 && <span className="block text-[10px] text-red-500">incl. {formatINR(i.late_fee)} late fee</span>}
                        {i.discount_amount > 0 && <span className="block text-[10px] text-blue-500">after {formatINR(i.discount_amount)} off</span>}
                      </td>
                      <td className={`${td} text-right stat-number`}>
                        {i.payment_status === "partially_paid" ? `${formatINR(i.paid)} / ${formatINR(i.net_amount - i.waived)}` : formatINR(i.paid)}
                        {i.waived > 0 && <span className="block text-[10px] text-slate-400">{formatINR(i.waived)} waived</span>}
                      </td>
                      <td className={`${td} text-right stat-number font-bold`}>{formatINR(i.balance)}</td>
                      <td className={td}><InstallmentBadges payment={i.payment_status} due={i.due_status} /></td>
                      <td className={`${td} text-right`}>
                        {canManage && i.balance > 0 && <button onClick={() => setWaive(i)} className="text-[12px] font-bold text-slate-400 hover:text-[#FF7043] min-h-[32px] px-1">Waive</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}

      <section className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-hidden">
        <h3 className="text-[15px] font-bold text-slate-800 px-4 sm:px-6 pt-4 pb-3">Payments</h3>
        {L.payments.length === 0 ? <p className="px-6 pb-5 text-sm text-slate-500">No payments recorded yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead className="bg-slate-50/70"><tr>
                <th scope="col" className={th}>Date</th><th scope="col" className={`${th} text-right`}>Amount</th><th scope="col" className={th}>Mode</th>
                <th scope="col" className={th}>Receipt</th><th scope="col" className={th}>For</th><th scope="col" className={th}>Received by</th><th scope="col" className={th}>Status</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {L.payments.map(p => (
                  <tr key={p.id} className={p.is_reversed ? "bg-red-50/40" : ""}>
                    <td className={td}>{fmtDate(p.date)}</td>
                    <td className={`${td} text-right stat-number font-bold ${p.is_reversed ? "line-through text-slate-400" : ""}`}>{formatINR(p.amount)}</td>
                    <td className={td}><ModeBadge mode={p.mode} />{p.reference && <span className="block text-[10px] text-slate-400">{p.reference}</span>}</td>
                    <td className={td}>{p.receipt_number}
                      <button onClick={() => receiptPdf(p.id)} disabled={pdfBusy === p.id} className="block text-[11px] font-bold text-[#FF7043] hover:underline min-h-[28px]">
                        {pdfBusy === p.id ? "Making PDF…" : "Receipt PDF"}
                      </button>
                    </td>
                    <td className={`${td} whitespace-normal min-w-[160px]`}>
                      {p.allocations.map((x, k) => <span key={k} className="block text-[12px]">{x.fee_name === x.period ? x.fee_name : `${x.fee_name} — ${x.period}`}: {formatINR(x.amount)}</span>)}
                    </td>
                    <td className={td}>{p.received_by_name}</td>
                    <td className={`${td} whitespace-normal`}>
                      {p.is_reversed ? (
                        <span><Badge text="Reversed" cls="bg-red-100 text-red-600" />{p.reversal_reason && <span className="block text-[11px] text-slate-500 mt-1">{p.reversal_reason}</span>}</span>
                      ) : canManage ? (
                        <button onClick={() => setReverse(p)} className="text-[12px] font-bold text-slate-400 hover:text-red-600 min-h-[32px]">Reverse</button>
                      ) : <span className="text-green-600 text-[12px] font-bold">Received</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {L.waivers.length > 0 && (
        <section className="bg-white rounded-2xl card-shadow border border-slate-50 p-4 sm:p-6">
          <h3 className="text-[15px] font-bold text-slate-800 mb-3">Waivers</h3>
          <ul className="space-y-1.5 text-[13px] text-slate-600">
            {L.waivers.map((w, k) => (
              <li key={k}>{fmtDate(w.waived_at.slice(0, 10))} · {w.period} · <b>{formatINR(w.amount)}</b> by {w.waived_by_name}{w.reason ? ` — ${w.reason}` : ""}</li>
            ))}
          </ul>
        </section>
      )}

      {L.reminders.length > 0 && (
        <section className="bg-white rounded-2xl card-shadow border border-slate-50 p-4 sm:p-6">
          <h3 className="text-[15px] font-bold text-slate-800 mb-3">WhatsApp messages</h3>
          <ul className="space-y-1.5 text-[13px] text-slate-600">
            {L.reminders.slice(0, 30).map((m, k) => (
              <li key={k} className="flex flex-wrap items-center gap-2">
                <span>{m.triggered_by === "receipt" ? "Receipt" : "Reminder"}{m.triggered_by === "agent_command" ? " (agent)" : ""}</span>
                <Badge text={m.status} cls={m.status === "failed" ? "bg-red-100 text-red-600" : m.status === "queued" ? "bg-slate-100 text-slate-500" : "bg-green-100 text-green-700"} />
                <span className="text-slate-400">{m.sent_at ? fmtDate(m.sent_at.slice(0, 10)) : "not sent yet"}</span>
              </li>
            ))}
          </ul>
          {L.reminders.some(m => m.status === "failed") && <p className="text-[12px] text-slate-500 mt-2">A message failed — use "WhatsApp manually" above to reach the parent.</p>}
        </section>
      )}

      {reverse && (
        <PromptModal id="feeReverse" title={`Reverse receipt ${reverse.receipt_number}?`} confirmLabel={`Reverse ${formatINR(reverse.amount)}`} destructive
          description={<>The payment stays in the history marked "Reversed" and its {formatINR(reverse.amount)} becomes pending again. This can't be undone.</>}
          fields={[{ name: "reason", label: "Reason", required: true, maxLength: 500, placeholder: "e.g. Cheque bounced, entered twice" }]}
          validate={v => (v.reason.trim().length > 0 && v.reason.trim().length < 3 ? "Write at least 3 characters" : null)}
          onSubmit={async v => {
            await reversePayment(reverse.id, v.reason);
            toast.success(`Receipt ${reverse.receipt_number} reversed`);
            await feesInvalidate(qc, instituteId);
          }}
          onClose={() => setReverse(null)} />
      )}
      {waive && (
        <PromptModal id="feeWaive" title={`Waive ${waive.label}`} confirmLabel="Waive"
          description={<>{formatINR(waive.balance)} is pending. A waiver is recorded with your name and can't be taken back.</>}
          fields={[
            { name: "amount", label: "Amount to waive (₹)", required: true, value: String(waive.balance), inputMode: "decimal" },
            { name: "reason", label: "Reason", maxLength: 500, placeholder: "e.g. Scholarship, hardship" },
          ]}
          validate={v => {
            const p = toPaise(v.amount);
            if (!v.amount.trim()) return null;
            if (p === null || p <= 0) return "Enter an amount like 500 or 500.50";
            if (p > Math.round(waive.balance * 100)) return `Only ${formatINR(waive.balance)} is pending`;
            return null;
          }}
          onSubmit={async v => {
            await waiveInstallment(waive.id, paiseToRupees(toPaise(v.amount)!), v.reason);
            toast.success(`${formatINR(paiseToRupees(toPaise(v.amount)!))} waived`);
            await feesInvalidate(qc, instituteId);
          }}
          onClose={() => setWaive(null)} />
      )}
    </div>
  );
}
