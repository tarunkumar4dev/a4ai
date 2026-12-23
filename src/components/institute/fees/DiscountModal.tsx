// src/components/institute/fees/DiscountModal.tsx — create / edit a discount (fee_save_discount): % or a fixed ₹ amount,
// and the fees it applies to. Like fee amounts, a change only affects installments created later.
import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/pages/institute/instituteToast";
import { paiseToRupees, toPaise } from "@/lib/fees/format";
import { feesInvalidate, saveDiscount, type FeeDiscount, type FeeError, type FeeStructure } from "@/lib/fees/feesApi";
import { Modal, input, label, useHistoryClose } from "./parts";

export default function DiscountModal({ instituteId, structures, discount, onClose }: {
  instituteId: string; structures: FeeStructure[]; discount: FeeDiscount | null; onClose: () => void;
}) {
  const qc = useQueryClient();
  const id = "feeDiscount";
  const close = useHistoryClose(id, onClose);
  const [name, setName] = useState(discount?.name ?? "");
  const [type, setType] = useState<"percentage" | "fixed_amount">(discount?.discount_type ?? "percentage");
  const [value, setValue] = useState(discount ? String(discount.value) : "");
  const [fees, setFees] = useState<Set<string>>(() => new Set(discount?.structure_ids ?? []));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = toPaise(value);
  const problem = !name.trim() ? "Give the discount a name"
    : p === null || p <= 0 ? (type === "percentage" ? "Enter the % (e.g. 20)" : "Enter the amount (e.g. 500)")
    : type === "percentage" && p > 10000 ? "A percentage can be at most 100"
    : null;

  const save = async () => {
    if (problem || saving) return;
    setSaving(true);
    setError(null);
    try {
      await saveDiscount(instituteId, { id: discount?.id ?? null, name: name.trim(), discount_type: type, value: paiseToRupees(p!), structure_ids: [...fees] });
      toast.success(`${name.trim()} saved`);
      await feesInvalidate(qc, instituteId);
      close();
    } catch (e) {
      setError((e as FeeError).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal id={id} title={discount ? `Edit ${discount.name}` : "Create discount"} onClose={onClose}
      subtitle="Sibling discount, scholarship, staff child… One discount per student per fee."
      footer={<>
        <button onClick={close} disabled={saving} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Cancel</button>
        <button onClick={save} disabled={!!problem || saving} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] touch-target">{saving ? "Saving…" : "Save"}</button>
      </>}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className={label} htmlFor="fd-name">Name</label>
          <input id="fd-name" className={input} value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Sibling discount" autoComplete="off" />
        </div>
        <div>
          <label className={label} htmlFor="fd-type">Type</label>
          <select id="fd-type" className={`${input} cursor-pointer`} value={type} onChange={e => setType(e.target.value as typeof type)}>
            <option value="percentage">Percentage (%)</option>
            <option value="fixed_amount">Fixed amount (₹)</option>
          </select>
        </div>
        <div>
          <label className={label} htmlFor="fd-value">{type === "percentage" ? "Percent off" : "Amount off (₹)"}</label>
          <input id="fd-value" className={input} inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} placeholder={type === "percentage" ? "20" : "500"} />
        </div>
        <fieldset className="sm:col-span-2">
          <legend className={label}>Applies to</legend>
          {structures.length === 0 ? <p className="text-[12px] text-slate-500">Create a fee first.</p> : (
            <div className="flex flex-wrap gap-2">
              {structures.map(s => {
                const on = fees.has(s.id);
                return (
                  <label key={s.id} className={`px-3 rounded-xl text-[13px] font-bold border min-h-[44px] inline-flex items-center gap-2 cursor-pointer ${on ? "bg-[#FFF5F2] border-[#FF7043]/50 text-[#E64A19]" : "bg-white border-slate-200 text-slate-600"}`}>
                    <input type="checkbox" className="w-4 h-4 accent-[#FF7043]" checked={on}
                      onChange={() => setFees(x => { const n = new Set(x); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })} />
                    {s.name} <span className="font-medium text-slate-400">{s.academic_year}</span>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>
      </div>
      {problem && name && <p className="mt-3 text-[12px] text-red-600">{problem}</p>}
      {error && <p role="alert" className="mt-3 text-[13px] text-red-600 bg-red-50 rounded-xl p-3">{error}</p>}
    </Modal>
  );
}
