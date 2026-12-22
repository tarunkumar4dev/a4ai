// src/components/institute/fees/ReminderModal.tsx — fee reminders to parents through wa.me links (there is no
// automated WhatsApp sender yet). WhatsApp opens one chat per tap, so the list shows each parent with a prefilled
// message and ticks the ones already opened. Nothing is logged in fee_reminders yet (session 4).
import React, { useState } from "react";
import { waLink } from "@/lib/whatsapp";
import { formatINR, reminderText } from "@/lib/fees/format";
import { Modal, useHistoryClose } from "./parts";

export interface ReminderTarget {
  student_id: string; student_name: string; parent_name: string | null; parent_phone: string | null;
  amount: number; days_overdue: number;
}

export default function ReminderModal({ targets, instituteName, onClose }: {
  targets: ReminderTarget[]; instituteName: string; onClose: () => void;
}) {
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const close = useHistoryClose("feeReminders", onClose);
  const withPhone = targets.filter(t => t.parent_phone);
  const noPhone = targets.length - withPhone.length;

  return (
    <Modal id="feeReminders" title={`Remind ${targets.length} parent${targets.length === 1 ? "" : "s"}`} onClose={onClose}
      subtitle="Each tap opens WhatsApp with the message ready — press Send there."
      footer={<button onClick={close} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Done</button>}>
      <p className="text-[12px] text-slate-500 bg-slate-50 rounded-xl p-3 mb-3">
        {opened.size} of {withPhone.length} opened{noPhone > 0 ? ` · ${noPhone} without a parent phone` : ""}.
        Reminders sent this way aren't recorded in a4ai yet.
      </p>
      <ul className="space-y-2">
        {targets.map(t => {
          const done = opened.has(t.student_id);
          return (
            <li key={t.student_id} className="flex items-center gap-3 bg-white rounded-xl border border-slate-100 p-3">
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-bold text-slate-800 truncate">{t.student_name}</p>
                <p className="text-[11px] text-slate-500">
                  {formatINR(t.amount)} {t.days_overdue > 0 ? `· ${t.days_overdue} days overdue` : "pending"}
                  {t.parent_phone ? ` · ${t.parent_phone}` : ""}
                </p>
              </div>
              {t.parent_phone ? (
                <a href={waLink(reminderText({ parentName: t.parent_name, studentName: t.student_name, amount: t.amount,
                    daysOverdue: t.days_overdue, instituteName }), t.parent_phone)}
                  target="_blank" rel="noopener noreferrer"
                  onClick={() => setOpened(s => new Set(s).add(t.student_id))}
                  className={`shrink-0 px-4 rounded-xl text-[12px] font-bold inline-flex items-center min-h-[44px] ${done ? "bg-green-100 text-green-700" : "btn-orange"}`}>
                  {done ? "Opened ✓" : "WhatsApp"}
                </a>
              ) : <span className="text-[11px] text-slate-400 shrink-0">No phone</span>}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
