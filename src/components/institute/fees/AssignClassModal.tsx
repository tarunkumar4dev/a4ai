// src/components/institute/fees/AssignClassModal.tsx — charge a fee to a whole class: preview who gets it and who
// already has it (fee_assign_class_preview), then assign (fee_assign_class). Installments up to today are created
// at once; later ones when their month / quarter starts.
import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/pages/institute/instituteToast";
import { formatINR, istToday } from "@/lib/fees/format";
import { assignClass, feesInvalidate, previewClassAssign, type FeeDiscount, type FeeError, type FeeStructure } from "@/lib/fees/feesApi";
import { ErrorState, Modal, input, label, useHistoryClose } from "./parts";

export default function AssignClassModal({ instituteId, structure, classes, discounts, onClose }: {
  instituteId: string; structure: FeeStructure; classes: { id: string; name: string }[]; discounts: FeeDiscount[]; onClose: () => void;
}) {
  const qc = useQueryClient();
  const id = "feeAssignClass";
  const close = useHistoryClose(id, onClose);
  const [classId, setClassId] = useState(structure.class_ids.find(c => classes.some(x => x.id === c)) ?? classes[0]?.id ?? "");
  const [from, setFrom] = useState("");
  const [discountId, setDiscountId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const usable = discounts.filter(d => d.is_active && d.structure_ids.includes(structure.id));
  const preview = useQuery({
    queryKey: ["institute", instituteId, "fees", "assignPreview", structure.id, classId],
    queryFn: () => previewClassAssign(structure.id, classId), enabled: !!classId,
  });
  const n = preview.data?.to_assign_count ?? 0;

  const assign = async () => {
    if (!classId || n === 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const r = await assignClass(structure.id, classId, from || null, discountId || null);
      toast.success(`${structure.name} assigned to ${r.assigned} student${r.assigned === 1 ? "" : "s"} · ${r.installments_created} installments created`);
      await feesInvalidate(qc, instituteId);
      close();
    } catch (e) {
      setError((e as FeeError).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal id={id} title={`Assign ${structure.name}`} onClose={onClose}
      subtitle={`${formatINR(structure.amount)}${structure.recurrence ? ` · ${structure.recurrence.replace("_", "-")}` : " · one-time"} · ${structure.academic_year}`}
      footer={<>
        <button onClick={close} disabled={saving} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Cancel</button>
        <button onClick={assign} disabled={n === 0 || saving} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] touch-target">
          {saving ? "Assigning…" : `Assign to ${n} student${n === 1 ? "" : "s"}`}
        </button>
      </>}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={label} htmlFor="fa-class">Class</label>
          <select id="fa-class" className={`${input} cursor-pointer`} value={classId} onChange={e => setClassId(e.target.value)}>
            {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="fa-from">Charge from (optional)</label>
          <input id="fa-from" type="date" className={input} value={from} onChange={e => setFrom(e.target.value)} />
          <p className="text-[11px] text-slate-400 mt-1">{from ? "" : `Blank = today (${istToday()}) or the year's start, whichever is later`}</p>
        </div>
        {usable.length > 0 && (
          <div className="sm:col-span-2">
            <label className={label} htmlFor="fa-disc">Discount for everyone in this class (optional)</label>
            <select id="fa-disc" className={`${input} cursor-pointer`} value={discountId} onChange={e => setDiscountId(e.target.value)}>
              <option value="">No discount</option>
              {usable.map(d => <option key={d.id} value={d.id}>{d.name} ({d.discount_type === "percentage" ? `${d.value}%` : formatINR(d.value)})</option>)}
            </select>
          </div>
        )}
      </div>
      <div className="mt-4">
        {preview.isLoading && <p className="text-sm text-slate-400">Checking the class…</p>}
        {preview.isError && <ErrorState error={preview.error} onRetry={() => preview.refetch()} />}
        {preview.data && (
          <div className="rounded-2xl bg-slate-50 p-4 text-[13px] text-slate-700">
            <p><b>{preview.data.to_assign_count}</b> student{preview.data.to_assign_count === 1 ? "" : "s"} will get this fee
              {preview.data.already_count > 0 && <>; <b>{preview.data.already_count}</b> already have it and are skipped</>}.</p>
            {preview.data.to_assign.length > 0 && (
              <p className="text-[12px] text-slate-500 mt-2">{preview.data.to_assign.slice(0, 12).map(s => s.name).join(", ")}{preview.data.to_assign.length > 12 ? ` and ${preview.data.to_assign.length - 12} more` : ""}</p>
            )}
            {preview.data.to_assign_count === 0 && preview.data.already_count === 0 && <p className="text-[12px] text-slate-500 mt-2">No active students in this class.</p>}
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-[13px] text-red-600 bg-red-50 rounded-xl p-3">{error}</p>}
    </Modal>
  );
}
