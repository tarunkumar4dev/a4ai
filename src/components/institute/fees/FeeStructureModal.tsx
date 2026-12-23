// src/components/institute/fees/FeeStructureModal.tsx — create / edit a fee (fee_save_structure). Changing the amount
// only affects installments created later (60 snapshots amounts), so editing it shows that warning with the count
// of installments that stay as they are. Type, repeat and year lock once installments exist (the RPC refuses).
import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/pages/institute/instituteToast";
import { academicYearOf, academicYearOptions, formatINR, istToday, paiseToRupees, toPaise } from "@/lib/fees/format";
import { feesInvalidate, saveStructure, structureImpact, type FeeError, type FeeStructure } from "@/lib/fees/feesApi";
import { Modal, input, label, useHistoryClose } from "./parts";

const RECURRENCES = [
  { value: "monthly", label: "Monthly" }, { value: "quarterly", label: "Quarterly" },
  { value: "half_yearly", label: "Half-yearly" }, { value: "yearly", label: "Yearly" },
];

export default function FeeStructureModal({ instituteId, classes, structure, onClose }: {
  instituteId: string; classes: { id: string; name: string }[]; structure: FeeStructure | null; onClose: () => void;
}) {
  const qc = useQueryClient();
  const id = "feeStructure";
  const close = useHistoryClose(id, onClose);
  const [name, setName] = useState(structure?.name ?? "");
  const [type, setType] = useState<"recurring" | "one_time">(structure?.fee_type ?? "recurring");
  const [recurrence, setRecurrence] = useState(structure?.recurrence ?? "monthly");
  const [amount, setAmount] = useState(structure ? String(structure.amount) : "");
  const [year, setYear] = useState(structure?.academic_year ?? academicYearOf(istToday()));
  const [dueDay, setDueDay] = useState(String(structure?.due_day ?? 10));
  const [lateFee, setLateFee] = useState(String(structure?.late_fee_amount ?? 0));
  const [grace, setGrace] = useState(String(structure?.late_fee_after_days ?? 0));
  const [classIds, setClassIds] = useState<Set<string>>(() => new Set(structure?.class_ids ?? []));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const impact = useQuery({ queryKey: ["institute", instituteId, "fees", "impact", structure?.id], queryFn: () => structureImpact(structure!.id), enabled: !!structure });
  const locked = (impact.data?.existing_installments ?? 0) > 0;
  const amountPaise = toPaise(amount);
  const latePaise = toPaise(lateFee || "0");
  const day = Number(dueDay), graceDays = Number(grace);
  const amountChanged = !!structure && amountPaise !== null && amountPaise !== Math.round(structure.amount * 100);
  const problem = !name.trim() ? "Give the fee a name"
    : amountPaise === null || amountPaise <= 0 ? "Enter the fee amount (e.g. 1500)"
    : latePaise === null ? "Late fee must be an amount (0 for none)"
    : type === "recurring" && !(Number.isInteger(day) && day >= 1 && day <= 28) ? "Due day must be 1–28"
    : !(Number.isInteger(graceDays) && graceDays >= 0 && graceDays <= 365) ? "Grace period must be 0–365 days"
    : null;

  const save = async () => {
    if (problem || saving) return;
    setSaving(true);
    setError(null);
    try {
      const r = await saveStructure(instituteId, {
        id: structure?.id ?? null, name: name.trim(), fee_type: type, recurrence: type === "recurring" ? recurrence : null,
        amount: paiseToRupees(amountPaise!), academic_year: year, due_day: type === "recurring" ? day : 10,
        late_fee_amount: paiseToRupees(latePaise!), late_fee_after_days: graceDays, class_ids: [...classIds],
      });
      toast.success(structure ? `${name.trim()} saved${amountChanged && r.existing_installments ? ` · ${r.existing_installments} existing installments unchanged` : ""}` : `${name.trim()} created`);
      await feesInvalidate(qc, instituteId);
      close();
    } catch (e) {
      setError((e as FeeError).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal id={id} title={structure ? `Edit ${structure.name}` : "Create fee structure"} onClose={onClose}
      subtitle="Tuition, lab fee, admission fee… Assign it to a class after saving."
      footer={<>
        <button onClick={close} disabled={saving} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Cancel</button>
        <button onClick={save} disabled={!!problem || saving} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] touch-target">{saving ? "Saving…" : "Save"}</button>
      </>}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className={label} htmlFor="fs-name">Fee name</label>
          <input id="fs-name" className={input} value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Monthly Tuition" autoComplete="off" />
        </div>
        <div className="sm:col-span-2">
          <p className={label} id="fs-type">Type</p>
          <div className="flex gap-2" role="radiogroup" aria-labelledby="fs-type">
            {(["recurring", "one_time"] as const).map(t => (
              <button key={t} type="button" role="radio" aria-checked={type === t} disabled={locked} onClick={() => setType(t)}
                className={`px-4 rounded-xl text-[13px] font-bold border min-h-[44px] disabled:opacity-50 ${type === t ? "bg-[#FF7043] text-white border-[#FF7043]" : "bg-white text-slate-600 border-slate-200"}`}>
                {t === "recurring" ? "Recurring" : "One-time"}
              </button>
            ))}
          </div>
        </div>
        {type === "recurring" && (
          <div>
            <label className={label} htmlFor="fs-rec">Repeats</label>
            <select id="fs-rec" className={`${input} cursor-pointer`} value={recurrence} disabled={locked} onChange={e => setRecurrence(e.target.value)}>
              {RECURRENCES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className={label} htmlFor="fs-year">Academic year</label>
          <select id="fs-year" className={`${input} cursor-pointer`} value={year} disabled={locked} onChange={e => setYear(e.target.value)}>
            {[...new Set([year, ...academicYearOptions()])].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="fs-amount">Amount (₹){type === "recurring" ? " per installment" : ""}</label>
          <input id="fs-amount" className={input} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="1500" />
        </div>
        {type === "recurring" && (
          <div>
            <label className={label} htmlFor="fs-day">Due on day (1–28)</label>
            <input id="fs-day" className={input} inputMode="numeric" value={dueDay} onChange={e => setDueDay(e.target.value.replace(/\D/g, "").slice(0, 2))} />
          </div>
        )}
        <div>
          <label className={label} htmlFor="fs-late">Late fee (₹, one time, 0 = none)</label>
          <input id="fs-late" className={input} inputMode="decimal" value={lateFee} onChange={e => setLateFee(e.target.value)} />
        </div>
        <div>
          <label className={label} htmlFor="fs-grace">Grace period (days after due date)</label>
          <input id="fs-grace" className={input} inputMode="numeric" value={grace} onChange={e => setGrace(e.target.value.replace(/\D/g, "").slice(0, 3))} />
        </div>
        <fieldset className="sm:col-span-2">
          <legend className={label}>Classes</legend>
          {classes.length === 0 ? <p className="text-[12px] text-slate-500">No classes yet — create them in the Classes tab.</p> : (
            <div className="flex flex-wrap gap-2">
              {classes.map(c => {
                const on = classIds.has(c.id);
                return (
                  <label key={c.id} className={`px-3 rounded-xl text-[13px] font-bold border min-h-[44px] inline-flex items-center gap-2 cursor-pointer ${on ? "bg-[#FFF5F2] border-[#FF7043]/50 text-[#E64A19]" : "bg-white border-slate-200 text-slate-600"}`}>
                    <input type="checkbox" className="w-4 h-4 accent-[#FF7043]" checked={on}
                      onChange={() => setClassIds(s => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} />
                    {c.name}
                  </label>
                );
              })}
            </div>
          )}
          <p className="text-[11px] text-slate-400 mt-1.5">Ticking a class doesn't charge anyone yet — use "Assign to class" in the list.</p>
        </fieldset>
      </div>
      {amountChanged && (
        <p className="mt-4 text-[13px] text-amber-800 bg-amber-50 rounded-xl p-3" role="status">
          Existing installments won't change. Only future installments will use {formatINR(paiseToRupees(amountPaise!))}
          {impact.data ? ` (${impact.data.existing_installments} existing installment${impact.data.existing_installments === 1 ? "" : "s"} stay as they are).` : "."}
        </p>
      )}
      {locked && <p className="mt-3 text-[12px] text-slate-500">Type, repeat and academic year are locked because installments already exist. Create a new fee to change them.</p>}
      {problem && name && <p className="mt-3 text-[12px] text-red-600">{problem}</p>}
      {error && <p role="alert" className="mt-3 text-[13px] text-red-600 bg-red-50 rounded-xl p-3">{error}</p>}
    </Modal>
  );
}
