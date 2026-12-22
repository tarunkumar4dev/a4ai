// src/components/institute/fees/ReminderModal.tsx — WhatsApp fee reminders through the server outbox (migration 62):
// preview first (who gets one message, who already got today's, who has no phone, the institute's daily limit),
// then send. The server writes the log and the dedup, and the sender delivers after commit. A manual wa.me
// button stays for each parent as a clearly-labelled fallback (e.g. while WhatsApp templates aren't approved).
import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { waLink } from "@/lib/whatsapp";
import { formatINR, reminderText } from "@/lib/fees/format";
import {
  feeKeys, feesInvalidate, kickSender, previewReminders, sendReminders,
  type FeeError, type ReminderRecipient, type ReminderRequest, type ReminderSendResult,
} from "@/lib/fees/feesApi";
import { Badge, ErrorState, Loading, Modal, useHistoryClose } from "./parts";

const REASON: Record<string, string> = {
  no_parent_phone: "no parent phone saved",
  parent_already_reminded_today: "already reminded today",
  already_reminded_today: "already reminded today",
  institute_daily_limit: "daily limit (200) reached",
  nothing_pending: "nothing pending",
};
const STATUS: Record<ReminderRecipient["status"], [string, string]> = {
  will_send: ["Will send", "bg-green-100 text-green-700"],
  already_reminded_today: ["Sent today", "bg-slate-100 text-slate-500"],
  no_parent_phone: ["No phone", "bg-amber-100 text-amber-700"],
  institute_daily_limit: ["Over daily limit", "bg-red-100 text-red-600"],
};

export default function ReminderModal({ instituteId, instituteName, request, onClose }: {
  instituteId: string; instituteName: string; request: ReminderRequest; onClose: () => void;
}) {
  const qc = useQueryClient();
  const id = "feeReminders";
  const close = useHistoryClose(id, onClose);
  const preview = useQuery({
    queryKey: feeKeys.reminderPreview(instituteId, request), queryFn: () => previewReminders(request),
    staleTime: Infinity, refetchOnWindowFocus: false,
  });
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<ReminderSendResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const p = preview.data;

  const send = async () => {
    if (!p || p.will_send === 0 || sending) return;
    setSending(true);
    setError(null);
    try {
      const r = await sendReminders(p.installment_ids, "manual");
      setResult(r);
      void kickSender();
      void feesInvalidate(qc, instituteId);
    } catch (e) {
      setError((e as FeeError).message);
    } finally {
      setSending(false);
    }
  };

  const manual = (r: ReminderRecipient) => r.phone ? (
    <a href={waLink(reminderText({ parentName: r.parent_name, studentName: r.students.join(", "), amount: r.total,
        daysOverdue: r.days_overdue, instituteName }), r.phone)}
      target="_blank" rel="noopener noreferrer" className="text-[12px] font-bold text-slate-500 hover:text-[#FF7043] underline min-h-[44px] inline-flex items-center px-1">
      WhatsApp manually
    </a>
  ) : null;

  return (
    <Modal id={id} title="Send fee reminders" onClose={onClose} wide
      subtitle="One WhatsApp per parent, listing all their children's pending fees. Max one reminder per parent per day."
      footer={result ? (
        <button onClick={close} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Done</button>
      ) : (
        <>
          <button onClick={close} disabled={sending} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Cancel</button>
          <button onClick={send} disabled={!p || p.will_send === 0 || sending} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] touch-target" data-testid="fee-send-reminders">
            {sending ? "Sending…" : `Send to ${p?.will_send ?? 0} parent${p?.will_send === 1 ? "" : "s"}`}
          </button>
        </>
      )}>
      {preview.isLoading ? <Loading what="recipients" rows={4} /> : preview.isError ? <ErrorState error={preview.error} onRetry={() => preview.refetch()} /> : p && (
        <div className="space-y-3">
          {result ? (
            <div role="status" className="rounded-2xl bg-green-50 p-4 text-[13px] text-slate-700">
              <p className="font-bold text-slate-900">{result.queued} reminder{result.queued === 1 ? "" : "s"} queued for WhatsApp.</p>
              <p className="mt-1">They go out within a minute. Failed ones show in Fees → Settings, and in each student's ledger.</p>
              {result.skipped > 0 && (
                <ul className="mt-2 text-[12px] text-slate-500 list-disc pl-5">
                  {Object.entries(result.skipped_reasons.reduce<Record<string, Set<string>>>((acc, s) => {
                    (acc[s.reason] ??= new Set()).add(s.student_name); return acc;
                  }, {})).map(([reason, names]) => <li key={reason}>Skipped — {REASON[reason] ?? reason}: {[...names].join(", ")}</li>)}
                </ul>
              )}
            </div>
          ) : (
            <p className="text-[13px] text-slate-700 bg-slate-50 rounded-xl p-3">
              <b>{p.will_send}</b> parent{p.will_send === 1 ? "" : "s"} will get a reminder for <b>{formatINR(p.total_pending)}</b> pending.
              {p.already_today > 0 && <> {p.already_today} already got one today and will be skipped.</>}
              {p.no_phone > 0 && <> {p.no_phone} have no parent phone.</>}
              {(p.over_limit ?? 0) > 0 && <> {p.over_limit} are over today's limit ({p.sent_today}/{p.daily_limit} used).</>}
            </p>
          )}
          {p.recipients.length === 0 && <p className="text-sm text-slate-500">Nothing pending for these students.</p>}
          <ul className="space-y-2">
            {p.recipients.map((r, i) => (
              <li key={`${r.phone}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-white rounded-xl border border-slate-100 p-3">
                <div className="flex-1 min-w-[180px]">
                  <p className="text-[13px] font-bold text-slate-800">{r.students.join(", ")}</p>
                  <p className="text-[11px] text-slate-500">
                    {r.parent_name ?? "Parent"}{r.phone ? ` · ${r.phone}` : ""} · {formatINR(r.total)}
                    {r.days_overdue > 0 ? ` · ${r.days_overdue} days overdue` : ""} · {r.items.length} installment{r.items.length === 1 ? "" : "s"}
                  </p>
                </div>
                <Badge text={STATUS[r.status][0]} cls={STATUS[r.status][1]} />
                {manual(r)}
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="text-[13px] text-red-600 bg-red-50 rounded-xl p-3">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
