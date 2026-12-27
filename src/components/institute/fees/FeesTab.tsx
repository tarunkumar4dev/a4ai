// src/components/institute/fees/FeesTab.tsx — the "Fees" section of /institute (owner / admin; the RPCs check that).
// Sub-views Overview · Dues · Defaulters · Reports · Settings; a student's ledger opens in place. The view lives in
// the URL (fv = view, fclass = class of Dues, fstudent = open ledger), so Back and reload keep it.
// Installments are created when their period starts (migration 60) by the 00:30 cron (62); the first open of Fees in
// a session also runs fee_ensure_installments once as a safety net (an instant no-op after a good cron run).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ensureInstallments, feeKeys, type ReminderRequest } from "@/lib/fees/feesApi";
import { ErrorState, Loading } from "./parts";
import FeesOverview from "./FeesOverview";
import FeesDues from "./FeesDues";
import FeesDefaulters from "./FeesDefaulters";
import FeesReports from "./FeesReports";
import FeesSettings from "./FeesSettings";
import StudentLedger from "./StudentLedger";
import RecordPaymentModal, { type PaymentStudent } from "./RecordPaymentModal";
import ReminderModal from "./ReminderModal";

export type FeeView = "overview" | "dues" | "defaulters" | "reports" | "settings";
const VIEWS: { id: FeeView; label: string }[] = [
  { id: "overview", label: "Overview" }, { id: "dues", label: "Dues" }, { id: "defaulters", label: "Defaulters" },
  { id: "reports", label: "Reports" }, { id: "settings", label: "Settings" },
];

interface Props {
  instituteId: string;
  instituteName: string;
  classes: { id: string; name: string }[];
}

export default function FeesTab({ instituteId, instituteName, classes }: Props) {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const fv = sp.get("fv");
  const view: FeeView = VIEWS.some(v => v.id === fv) ? (fv as FeeView) : "overview";
  const classId = sp.get("fclass") || classes[0]?.id || "";
  const studentId = sp.get("fstudent") ?? "";
  const ledgerOpenedHere = useRef(false);
  const top = useRef<HTMLDivElement>(null);
  const [payment, setPayment] = useState<PaymentStudent | "blank" | null>(null);
  const [reminders, setReminders] = useState<ReminderRequest | null>(null);
  const classNames = useMemo(() => new Map(classes.map(c => [c.id, c.name])), [classes]);

  const patch = (p: Record<string, string | null>, push = false) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(p)) { if (v) next.set(k, v); else next.delete(k); }
    setSp(next, { replace: !push });
  };
  const go = (v: FeeView) => patch({ fv: v === "overview" ? null : v, fstudent: null });
  const openStudent = (id: string) => { ledgerOpenedHere.current = true; patch({ fstudent: id }, true); };
  const closeStudent = () => {
    if (ledgerOpenedHere.current) { ledgerOpenedHere.current = false; navigate(-1); }
    else patch({ fstudent: null });
  };
  useEffect(() => { top.current?.scrollIntoView({ block: "start" }); }, [studentId, view]);

  const gen = useQuery({
    queryKey: feeKeys.generate(instituteId),
    queryFn: () => ensureInstallments(instituteId),   // no-op once today's 00:30 cron run succeeded
    staleTime: Infinity, gcTime: Infinity, retry: 1, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });

  return (
    <div ref={top} className="anim-entrance scroll-mt-24" style={{ animationDelay: "0.05s" }}>
      <div className="mb-4 sm:mb-6">
        <h2 className="text-2xl sm:text-3xl font-black text-slate-800">Fees</h2>
        <p className="text-sm text-slate-400 mt-1">Fee structures, offline payments, dues and reminders</p>
      </div>
      <nav aria-label="Fees sections" className="flex gap-2 overflow-x-auto pb-2 mb-5 -mx-1 px-1">
        {VIEWS.map(v => (
          <button key={v.id} onClick={() => go(v.id)} aria-current={view === v.id && !studentId ? "page" : undefined}
            className={`px-4 rounded-xl text-[13px] font-bold whitespace-nowrap min-h-[44px] border ${view === v.id
              ? "bg-[#FF7043] text-white border-[#FF7043]" : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"}`}>
            {v.label}
          </button>
        ))}
      </nav>

      {gen.isLoading ? <Loading what="this month's fees" rows={5} />
        : gen.isError ? <ErrorState error={gen.error} onRetry={() => gen.refetch()} />
        : studentId ? (
          <StudentLedger instituteId={instituteId} instituteName={instituteName} studentId={studentId} onBack={closeStudent}
            onRecordPayment={s => setPayment(s)} onRemind={setReminders} />
        ) : view === "overview" ? (
          <FeesOverview instituteId={instituteId} onNav={go} onRecordPayment={() => setPayment("blank")}
            onOpenClass={id => patch({ fv: "dues", fclass: id }, true)} />
        ) : view === "dues" ? (
          <FeesDues instituteId={instituteId} classes={classes} classId={classId} onClass={id => patch({ fclass: id })}
            onOpenStudent={openStudent} onRemind={setReminders} />
        ) : view === "defaulters" ? (
          <FeesDefaulters instituteId={instituteId} onOpenStudent={openStudent} onRemind={setReminders} />
        ) : view === "reports" ? (
          <FeesReports instituteId={instituteId} instituteName={instituteName} />
        ) : (
          <FeesSettings instituteId={instituteId} classes={classes} />
        )}

      {payment && (
        <RecordPaymentModal instituteId={instituteId} instituteName={instituteName} classNames={classNames}
          student={payment === "blank" ? null : payment} onClose={() => setPayment(null)} />
      )}
      {reminders && <ReminderModal instituteId={instituteId} instituteName={instituteName} request={reminders} onClose={() => setReminders(null)} />}
    </div>
  );
}
