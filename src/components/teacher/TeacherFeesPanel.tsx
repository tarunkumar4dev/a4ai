// src/components/teacher/TeacherFeesPanel.tsx — teacher dashboard "Fees" tab: record a fee payment for a student they
// can see (same dialog, paise checks and idempotency key as /institute) and their own classes' dues + a read-only
// ledger. No fee structures, waivers, reversals, reminders or institute-wide reports — the RPCs refuse those to a
// teacher anyway. The institute theme's buttons / fields come scoped (FeesScope), not the whole institute theme.
import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccess } from "@/context/AccessProvider";
import { fetchMyClasses } from "@/lib/fees/feesApi";
import { ErrorState, FeesScope, Loading } from "@/components/institute/fees/parts";
import FeesDues from "@/components/institute/fees/FeesDues";
import StudentLedger from "@/components/institute/fees/StudentLedger";
import RecordPaymentModal, { type PaymentStudent } from "@/components/institute/fees/RecordPaymentModal";

export default function TeacherFeesPanel() {
  const { access } = useAccess();
  const inst = access?.institute_id ?? "";
  const instName = access?.institute_name ?? "Institute";
  const classes = useQuery({ queryKey: ["institute", inst, "fees", "myClasses"], queryFn: () => fetchMyClasses(inst), enabled: !!inst });
  const [classId, setClassId] = useState("");
  const [studentId, setStudentId] = useState<string | null>(null);
  const [payment, setPayment] = useState<PaymentStudent | "blank" | null>(null);
  const list = classes.data ?? [];
  const classNames = useMemo(() => new Map(list.map(c => [c.id, c.name])), [list]);

  return (
    <FeesScope>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-black text-slate-800">Fees</h2>
            <p className="text-sm text-slate-500 mt-1">Record a fee payment for your students and see your classes' dues.</p>
          </div>
          <button onClick={() => setPayment("blank")} disabled={!inst} className="btn-orange px-4 py-2.5 rounded-xl text-[13px] touch-target" data-testid="teacher-record-fee">
            + Record fee payment
          </button>
        </div>
        {!inst ? <ErrorState error={{ message: "You are not part of an institute yet.", kind: "permission" }} />
          : classes.isLoading ? <Loading what="your classes" rows={4} />
          : classes.isError ? <ErrorState error={classes.error} onRetry={() => classes.refetch()} />
          : studentId ? (
            <StudentLedger instituteId={inst} instituteName={instName} studentId={studentId} canManage={false}
              onBack={() => setStudentId(null)} onRecordPayment={s => setPayment(s)} onRemind={() => {}} />
          ) : (
            <FeesDues instituteId={inst} classes={list} classId={classId || list[0]?.id || ""} onClass={setClassId}
              onOpenStudent={setStudentId} />
          )}
      </div>
      {payment && inst && (
        <RecordPaymentModal instituteId={inst} instituteName={instName} classNames={classNames}
          student={payment === "blank" ? null : payment} onClose={() => setPayment(null)} />
      )}
    </FeesScope>
  );
}
