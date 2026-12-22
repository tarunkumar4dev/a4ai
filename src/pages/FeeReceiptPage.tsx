// src/pages/FeeReceiptPage.tsx — /fee-receipt/:token, the receipt a parent opens from WhatsApp without signing in.
// fee_receipt_by_token (migration 62) returns the receipt only while the link is valid (180 days); a reversed
// payment is shown as reversed with its reason. Download makes the same PDF as the dashboard.
import React, { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fetchReceiptByToken, type FeeError } from "@/lib/fees/feesApi";
import { downloadReceiptPdf } from "@/lib/fees/feePdf";
import { fmtDate, formatINR, modeLabel } from "@/lib/fees/format";

export default function FeeReceiptPage() {
  const { token = "" } = useParams();
  const receipt = useQuery({ queryKey: ["fee-receipt", token], queryFn: () => fetchReceiptByToken(token), retry: 1 });
  const [busy, setBusy] = useState(false);
  const r = receipt.data;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 flex justify-center">
      <div className="w-full max-w-lg">
        {receipt.isLoading && <p className="text-center text-slate-500" role="status">Loading receipt…</p>}
        {receipt.isError && (
          <div role="alert" className="bg-white rounded-2xl p-8 text-center shadow-sm border border-slate-100">
            <p className="font-bold text-slate-900">Receipt not available</p>
            <p className="text-sm text-slate-500 mt-1">{(receipt.error as FeeError).message}</p>
            <p className="text-sm text-slate-500 mt-3">Ask the institute for a new receipt.</p>
          </div>
        )}
        {r && (
          <article className="relative bg-white rounded-2xl p-6 shadow-sm border border-slate-100 overflow-hidden">
            {r.is_reversed && (
              <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 p-3 text-[13px] text-red-700">
                <b>This payment was reversed</b>{r.reversal ? ` on ${fmtDate(r.reversal.reversed_at.slice(0, 10))}: ${r.reversal.reason}` : ""}.
                This receipt is not valid proof of payment.
              </div>
            )}
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 mb-4">
              <h1 className="text-lg font-black text-slate-900">{r.institute.name}</h1>
              <span className="text-[12px] font-bold text-slate-500 uppercase">Fee receipt</span>
            </header>
            <dl className="grid grid-cols-[7rem_1fr] gap-y-1.5 text-[14px]">
              <dt className="text-slate-500">Receipt no.</dt><dd className="font-bold text-slate-900">{r.receipt_number}</dd>
              <dt className="text-slate-500">Date</dt><dd>{fmtDate(r.payment_date)}</dd>
              <dt className="text-slate-500">Student</dt><dd>{r.student.name}{r.student.class_name ? ` · ${r.student.class_name}` : ""}</dd>
              <dt className="text-slate-500">Paid by</dt><dd>{modeLabel(r.mode)}{r.reference ? ` · ${r.reference}` : ""}</dd>
            </dl>
            <table className="w-full mt-4 text-[14px]">
              <thead><tr className="text-left text-[12px] text-slate-500"><th className="py-1 font-medium">For</th><th className="py-1 font-medium text-right">Paid</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {r.lines.map((l, i) => (
                  <tr key={i}><td className="py-1.5">{l.fee_name === l.period ? l.fee_name : `${l.fee_name} — ${l.period}`}</td><td className="py-1.5 text-right">{formatINR(l.amount)}</td></tr>
                ))}
              </tbody>
              <tfoot><tr className="border-t border-slate-300 font-black"><td className="py-2">Total</td><td className={`py-2 text-right ${r.is_reversed ? "line-through" : ""}`}>{formatINR(r.total)}</td></tr></tfoot>
            </table>
            <button onClick={async () => { setBusy(true); try { await downloadReceiptPdf(r); } finally { setBusy(false); } }} disabled={busy}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-slate-900 text-white font-bold text-[14px] disabled:opacity-50">
              {busy ? "Making PDF…" : "Download receipt (PDF)"}
            </button>
            {(r.institute.contact_phone || r.institute.contact_email) && (
              <p className="mt-3 text-center text-[12px] text-slate-400">
                {[r.institute.contact_phone, r.institute.contact_email].filter(Boolean).join("  ·  ")}
              </p>
            )}
          </article>
        )}
      </div>
    </main>
  );
}
