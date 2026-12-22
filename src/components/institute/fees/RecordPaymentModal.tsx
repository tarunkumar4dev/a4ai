// src/components/institute/fees/RecordPaymentModal.tsx — record one offline payment (cash / UPI / cheque / bank
// transfer) through fee_record_payment (migration 60). Steps: student → installments + details → confirm → receipt.
// Amounts are handled in whole paise and checked like the server does before anything is sent; the server checks
// again under row locks. One idempotency key per open dialog: a double tap or a retry after a lost reply returns
// the payment that was already saved instead of recording it twice.
import React, { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/pages/institute/instituteToast";
import { waLink } from "@/lib/whatsapp";
import {
  PAYMENT_MODES, formatINR, fmtDate, istToday, modeLabel, modeNeedsReference, paiseToRupees, planAllocations,
  receiptText, rupeesToPaise, type AllocationRow,
} from "@/lib/fees/format";
import {
  feeKeys, feesInvalidate, fetchOutstanding, fetchReceipt, kickSender, recordPayment, searchStudents,
  type FeeError, type RecordedPayment, type StudentHit,
} from "@/lib/fees/feesApi";
import { downloadReceiptPdf } from "@/lib/fees/feePdf";
import { ErrorState, Modal, input, label, useHistoryClose } from "./parts";

export interface PaymentStudent { id: string; name: string; parent_name?: string | null; parent_phone?: string | null; class_name?: string | null }

interface Props {
  instituteId: string;
  instituteName: string;
  classNames: ReadonlyMap<string, string>;
  student?: PaymentStudent | null;
  onClose: () => void;
}

type Step = "student" | "details" | "confirm" | "done";

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto
  ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

export default function RecordPaymentModal({ instituteId, instituteName, classNames, student: preset, onClose }: Props) {
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>(preset ? "details" : "student");
  const [student, setStudent] = useState<PaymentStudent | null>(preset ?? null);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [rows, setRows] = useState<AllocationRow[]>([]);
  const [mode, setMode] = useState<string>("cash");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(istToday());
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [result, setResult] = useState<RecordedPayment | null>(null);
  const [idemKey] = useState(newKey);
  const close = useHistoryClose("feeRecordPayment", onClose);
  const today = istToday();

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);
  const hits = useQuery({
    queryKey: ["institute", instituteId, "fees", "studentSearch", debounced],
    queryFn: () => searchStudents(instituteId, debounced),
    enabled: step === "student" && debounced.trim().length >= 2,
    staleTime: 30_000,
  });

  const outstanding = useQuery({
    queryKey: feeKeys.outstanding(instituteId, student?.id ?? ""),
    queryFn: () => fetchOutstanding(student!.id),
    enabled: !!student && step !== "student",
    // a background refetch would rebuild the rows and drop what the user ticked / typed
    staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  // fresh rows whenever the student's open installments load (amount pre-filled with the balance)
  useEffect(() => {
    if (!outstanding.data) return;
    setRows(outstanding.data.map(i => ({
      id: i.id, label: `${i.fee_name} — ${i.installment_label}`, balancePaise: rupeesToPaise(i.outstanding),
      selected: false, amount: String(i.outstanding),
    })));
  }, [outstanding.data]);

  const plan = useMemo(() => planAllocations(rows), [rows]);
  const dateError = !date ? "Choose the payment date" : date > today ? "The date can't be in the future" : null;
  const canReview = plan.ok && !dateError && !!mode;
  const info = new Map((outstanding.data ?? []).map(i => [i.id, i]));

  const pick = (h: StudentHit) => {
    setStudent({ id: h.id, name: h.name, parent_phone: h.parent_phone, class_name: h.department_id ? classNames.get(h.department_id) ?? null : null });
    setStep("details");
  };
  const setRow = (id: string, patch: Partial<AllocationRow>) => setRows(rs => rs.map(r => (r.id === id ? { ...r, ...patch } : r)));
  const allSelected = rows.length > 0 && rows.every(r => r.selected);

  const save = async () => {
    if (!student || !canReview || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await recordPayment({
        studentId: student.id, totalAmount: paiseToRupees(plan.totalPaise), date, mode,
        reference: modeNeedsReference(mode) ? reference.trim() : "", remarks: remarks.trim(),
        allocations: plan.allocations, idempotencyKey: idemKey,
      });
      setResult(res);
      setStep("done");
      toast.success(res.duplicate ? `Already saved — receipt ${res.receipt_number}` : `Payment saved · ${res.receipt_number}`);
      void feesInvalidate(qc, instituteId);
      void kickSender();   // the receipt was queued at commit (migration 62)
    } catch (e) {
      setSaveError((e as FeeError).message);
    } finally {
      setSaving(false);
    }
  };

  const footer = step === "details" ? (
    <>
      {!preset && <button onClick={() => { setStep("student"); setStudent(null); }} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Change student</button>}
      <button onClick={() => setStep("confirm")} disabled={!canReview} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] touch-target">
        Review {plan.totalPaise > 0 ? formatINR(paiseToRupees(plan.totalPaise)) : ""}
      </button>
    </>
  ) : step === "confirm" ? (
    <>
      <button onClick={() => setStep("details")} disabled={saving} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Back</button>
      <button onClick={save} disabled={saving} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] touch-target" data-testid="fee-confirm-payment">
        {saving ? "Saving…" : "Confirm payment"}
      </button>
    </>
  ) : step === "done" ? (
    <>
      <button onClick={close} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Close</button>
    </>
  ) : null;

  return (
    <Modal id="feeRecordPayment" title="Record payment" onClose={onClose} footer={footer} wide
      subtitle={student ? `${student.name}${student.class_name ? ` · ${student.class_name}` : ""}` : "Cash, UPI, cheque or bank transfer received offline"}>
      {step === "student" && (
        <div>
          <label className={label} htmlFor="fee-student-search">Student name or parent phone</label>
          <input id="fee-student-search" className={input} value={q} onChange={e => setQ(e.target.value)} autoFocus autoComplete="off"
            placeholder="Type at least 2 letters" />
          <div className="mt-3 space-y-2" aria-live="polite">
            {hits.isFetching && <p className="text-xs text-slate-400">Searching…</p>}
            {hits.isError && <ErrorState error={hits.error} onRetry={() => hits.refetch()} />}
            {hits.data?.length === 0 && debounced.length >= 2 && !hits.isFetching && <p className="text-sm text-slate-500">No student found.</p>}
            {hits.data?.map(h => (
              <button key={h.id} onClick={() => pick(h)} className="w-full text-left bg-white rounded-xl p-3 border border-slate-100 hover:border-[#FF7043]/40 hover:bg-[#FFF5F2] min-h-[44px]">
                <p className="text-[14px] font-bold text-slate-800">{h.name}</p>
                <p className="text-[11px] text-slate-400">
                  {[h.department_id ? classNames.get(h.department_id) : null, h.roll_no ? `Roll ${h.roll_no}` : null, h.parent_phone].filter(Boolean).join(" · ")}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {step === "details" && (
        <div className="space-y-5">
          <section>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-[13px] font-bold text-slate-800">Which installments is this for?</h4>
              {rows.length > 1 && (
                <button className="text-[12px] font-bold text-[#FF7043] min-h-[44px] px-2"
                  onClick={() => setRows(rs => rs.map(r => ({ ...r, selected: !allSelected })))}>{allSelected ? "Clear" : "Select all"}</button>
              )}
            </div>
            {outstanding.isLoading && <p className="text-sm text-slate-400">Loading pending fees…</p>}
            {outstanding.isError && <ErrorState error={outstanding.error} onRetry={() => outstanding.refetch()} />}
            {outstanding.data?.length === 0 && <p className="text-sm text-slate-500 bg-green-50 rounded-xl p-3">Nothing pending for {student?.name}. 🎉</p>}
            <div className="space-y-2">
              {rows.map(r => {
                const i = info.get(r.id)!;
                const err = plan.errors[r.id];
                return (
                  <div key={r.id} className={`rounded-xl border p-3 ${r.selected ? "border-[#FF7043]/50 bg-[#FFF5F2]" : "border-slate-100 bg-white"}`}>
                    <div className="flex items-start gap-3">
                      <input type="checkbox" id={`fee-pick-${r.id}`} checked={r.selected} onChange={e => setRow(r.id, { selected: e.target.checked })}
                        className="mt-1 w-5 h-5 accent-[#FF7043] shrink-0" />
                      <label htmlFor={`fee-pick-${r.id}`} className="flex-1 min-w-0 cursor-pointer">
                        <p className="text-[13px] font-bold text-slate-800">{i.fee_name} — {i.installment_label}</p>
                        <p className="text-[11px] text-slate-500">
                          Due {fmtDate(i.due_date)} · {formatINR(i.net_amount)}{i.paid_amount > 0 ? ` · paid ${formatINR(i.paid_amount)}` : ""}
                          {i.waived_amount > 0 ? ` · waived ${formatINR(i.waived_amount)}` : ""} · <b className="text-slate-700">pending {formatINR(i.outstanding)}</b>
                          {i.due_status === "overdue" && <span className="text-red-600 font-bold"> · overdue</span>}
                        </p>
                      </label>
                      {r.selected && (
                        <div className="w-28 shrink-0">
                          <label className="sr-only" htmlFor={`fee-amt-${r.id}`}>Amount for {i.installment_label}</label>
                          <input id={`fee-amt-${r.id}`} className={`${input} text-right`} inputMode="decimal" value={r.amount}
                            onChange={e => setRow(r.id, { amount: e.target.value })} aria-invalid={!!err} />
                        </div>
                      )}
                    </div>
                    {r.selected && err && <p className="text-[11px] text-red-600 mt-1 text-right">{err}</p>}
                  </div>
                );
              })}
            </div>
            {plan.totalPaise > 0 && (
              <p className="text-right text-[15px] font-black text-slate-900 mt-3 stat-number">Total {formatINR(paiseToRupees(plan.totalPaise))}</p>
            )}
          </section>

          <section>
            <p className={label} id="fee-mode-label">Payment mode</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="fee-mode-label">
              {PAYMENT_MODES.map(m => (
                <button key={m.value} type="button" role="radio" aria-checked={mode === m.value} onClick={() => setMode(m.value)}
                  className={`px-4 rounded-xl text-[13px] font-bold border min-h-[44px] ${mode === m.value ? "bg-[#FF7043] text-white border-[#FF7043]" : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"}`}>
                  {m.label}
                </button>
              ))}
            </div>
          </section>

          <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {modeNeedsReference(mode) && (
              <div>
                <label className={label} htmlFor="fee-ref">{mode === "cheque" ? "Cheque number" : mode === "upi" ? "UPI transaction ID" : "Reference / UTR"}</label>
                <input id="fee-ref" className={input} value={reference} onChange={e => setReference(e.target.value)} maxLength={80} autoComplete="off" />
              </div>
            )}
            <div>
              <label className={label} htmlFor="fee-date">Payment date</label>
              <input id="fee-date" type="date" className={input} value={date} max={today} onChange={e => setDate(e.target.value)} />
              {dateError && <p className="text-[11px] text-red-600 mt-1">{dateError}</p>}
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="fee-remarks">Remarks (optional)</label>
              <input id="fee-remarks" className={input} value={remarks} onChange={e => setRemarks(e.target.value)} maxLength={500} autoComplete="off" />
            </div>
          </section>
        </div>
      )}

      {step === "confirm" && student && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <p className="text-[12px] font-bold text-slate-400 uppercase mb-2">Check before saving</p>
            <p className="text-[15px] font-black text-slate-900">{student.name}</p>
            <ul className="mt-3 divide-y divide-slate-200">
              {plan.allocations.map(a => {
                const i = info.get(a.fee_installment_id)!;
                return (
                  <li key={a.fee_installment_id} className="flex justify-between gap-3 py-2 text-[13px]">
                    <span className="text-slate-700">{i.fee_name} — {i.installment_label}</span>
                    <span className="font-bold text-slate-900 stat-number">{formatINR(a.amount)}</span>
                  </li>
                );
              })}
            </ul>
            <div className="flex justify-between pt-3 mt-1 border-t border-slate-300 text-[15px] font-black text-slate-900">
              <span>Total</span><span className="stat-number">{formatINR(paiseToRupees(plan.totalPaise))}</span>
            </div>
            <p className="text-[12px] text-slate-500 mt-3">
              {modeLabel(mode)}{modeNeedsReference(mode) && reference.trim() ? ` · ${reference.trim()}` : ""} · {fmtDate(date)}
              {remarks.trim() ? ` · ${remarks.trim()}` : ""}
            </p>
          </div>
          <p className="text-[12px] text-slate-500">A saved payment can't be edited — only reversed by the owner / admin.</p>
          {saveError && <p role="alert" className="text-[13px] text-red-600 bg-red-50 rounded-xl p-3">{saveError}</p>}
        </div>
      )}

      {step === "done" && result && student && (
        <div className="text-center py-4">
          <div className="w-14 h-14 rounded-full bg-green-100 text-green-600 flex items-center justify-center text-2xl mx-auto mb-3" aria-hidden="true">✓</div>
          <p className="text-lg font-black text-slate-900">{result.duplicate ? "This payment was already saved" : "Payment saved"}</p>
          <p className="text-sm text-slate-500 mt-1">Receipt <b className="text-slate-800">{result.receipt_number}</b> · {formatINR(result.total_amount)}</p>
          <p className="text-[12px] text-slate-500 mt-3">
            {student.parent_phone ? "The receipt goes to the parent on WhatsApp automatically." : "No parent phone saved — add it in the student's profile to send receipts."}
          </p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center mt-4">
            <button className="btn-orange px-5 py-2.5 rounded-xl text-[13px] touch-target"
              onClick={async () => { try { await downloadReceiptPdf(await fetchReceipt(result.id)); } catch (e) { toast.error((e as FeeError).message); } }}>
              Download receipt (PDF)
            </button>
            {student.parent_phone && (
              <a className="btn-ghost px-5 py-2.5 rounded-xl text-[13px] touch-target inline-flex items-center justify-center" target="_blank" rel="noopener noreferrer"
                title="Opens WhatsApp on this device — use it if the automatic message fails"
                href={waLink(receiptText({
                  parentName: student.parent_name, studentName: student.name, receiptNumber: result.receipt_number,
                  amount: result.total_amount, date: result.payment_date, mode: result.payment_mode, instituteName,
                  lines: result.allocations.map(a => ({ fee: a.fee_name, period: a.installment_label, amount: a.amount })),
                }), student.parent_phone)}>
                WhatsApp manually
              </a>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
