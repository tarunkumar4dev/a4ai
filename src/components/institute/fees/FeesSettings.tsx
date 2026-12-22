// src/components/institute/fees/FeesSettings.tsx — fee structures and discounts of the institute: create, edit,
// switch on / off (soft delete), and assign a fee to a class.
import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Icons } from "@/pages/institute/dashboardTheme";
import { toast } from "@/pages/institute/instituteToast";
import { formatINR } from "@/lib/fees/format";
import {
  feeKeys, feesInvalidate, fetchDiscounts, fetchStructures, setDiscountActive, setStructureActive,
  type FeeDiscount, type FeeError, type FeeStructure,
} from "@/lib/fees/feesApi";
import { Badge, EmptyState, ErrorState, Loading, td, th } from "./parts";
import FeeStructureModal from "./FeeStructureModal";
import DiscountModal from "./DiscountModal";
import AssignClassModal from "./AssignClassModal";
import FeesHealth from "./FeesHealth";

const REPEAT: Record<string, string> = { monthly: "Monthly", quarterly: "Quarterly", half_yearly: "Half-yearly", yearly: "Yearly" };

export default function FeesSettings({ instituteId, classes }: { instituteId: string; classes: { id: string; name: string }[] }) {
  const qc = useQueryClient();
  const structures = useQuery({ queryKey: feeKeys.structures(instituteId), queryFn: () => fetchStructures(instituteId) });
  const discounts = useQuery({ queryKey: feeKeys.discounts(instituteId), queryFn: () => fetchDiscounts(instituteId) });
  const [editing, setEditing] = useState<FeeStructure | "new" | null>(null);
  const [editingDiscount, setEditingDiscount] = useState<FeeDiscount | "new" | null>(null);
  const [assigning, setAssigning] = useState<FeeStructure | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const className = new Map(classes.map(c => [c.id, c.name]));

  const toggle = async (kind: "fee" | "discount", id: string, active: boolean, name: string) => {
    setBusy(id);
    try {
      await (kind === "fee" ? setStructureActive(id, active) : setDiscountActive(id, active));
      toast.success(`${name} ${active ? "switched on" : "switched off"}`);
      await feesInvalidate(qc, instituteId);
    } catch (e) {
      toast.error((e as FeeError).message);
    } finally {
      setBusy(null);
    }
  };

  if (structures.isLoading) return <Loading what="fee structures" rows={4} />;
  if (structures.isError) return <ErrorState error={structures.error} onRetry={() => structures.refetch()} />;
  const list = structures.data ?? [];

  return (
    <div className="space-y-6">
      <FeesHealth instituteId={instituteId} />
      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-[16px] font-bold text-slate-800">Fee structures</h3>
          <button onClick={() => setEditing("new")} className="btn-orange px-4 py-2.5 rounded-xl text-[13px] touch-target" data-testid="fee-create-structure">
            <Icons.Plus /> Create fee structure
          </button>
        </div>
        {list.length === 0 ? (
          <EmptyState text="No fee structures yet. Create your first fee structure to get started."
            action={<button onClick={() => setEditing("new")} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] mx-auto touch-target"><Icons.Plus /> Create fee structure</button>} />
        ) : (
          <div className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="bg-slate-50/70"><tr>
                <th scope="col" className={th}>Fee</th><th scope="col" className={th}>Type</th><th scope="col" className={`${th} text-right`}>Amount</th>
                <th scope="col" className={th}>Classes</th><th scope="col" className={th}>Status</th><th scope="col" className={th}><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {list.map(s => (
                  <tr key={s.id} className={s.is_active ? "" : "opacity-60"}>
                    <td className={`${td} font-bold text-slate-800`}>{s.name}<span className="block text-[11px] font-medium text-slate-400">{s.academic_year}</span></td>
                    <td className={td}>{s.fee_type === "one_time" ? "One-time" : `${REPEAT[s.recurrence ?? ""] ?? s.recurrence} · day ${s.due_day}`}
                      {s.late_fee_amount > 0 && <span className="block text-[11px] text-slate-400">late fee {formatINR(s.late_fee_amount)} after {s.late_fee_after_days} d</span>}
                    </td>
                    <td className={`${td} text-right stat-number font-bold`}>{formatINR(s.amount)}</td>
                    <td className={`${td} whitespace-normal max-w-[220px]`}>{s.class_ids.map(c => className.get(c)).filter(Boolean).join(", ") || <span className="text-slate-400">—</span>}</td>
                    <td className={td}>
                      <button disabled={busy === s.id} onClick={() => toggle("fee", s.id, !s.is_active, s.name)} aria-pressed={s.is_active}
                        title={s.is_active ? "Switch off (no new installments)" : "Switch on"} className="min-h-[32px]">
                        <Badge text={s.is_active ? "Active" : "Off"} cls={s.is_active ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-500"} />
                      </button>
                    </td>
                    <td className={`${td} text-right`}>
                      <div className="flex justify-end gap-1">
                        <button onClick={() => setAssigning(s)} disabled={!s.is_active} className="btn-ghost px-3 py-2 rounded-lg text-[12px] disabled:opacity-40">Assign to class</button>
                        <button onClick={() => setEditing(s)} className="btn-ghost px-3 py-2 rounded-lg text-[12px]"><Icons.Edit /> Edit</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-[16px] font-bold text-slate-800">Discounts</h3>
          <button onClick={() => setEditingDiscount("new")} disabled={list.length === 0} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target"><Icons.Plus /> Create discount</button>
        </div>
        {discounts.isError ? <ErrorState error={discounts.error} onRetry={() => discounts.refetch()} />
          : !discounts.data?.length ? <p className="text-sm text-slate-500 bg-white rounded-2xl p-5 card-shadow border border-slate-50">No discounts yet (sibling discount, scholarship, staff child…).</p> : (
            <div className="bg-white rounded-2xl card-shadow border border-slate-50 overflow-x-auto">
              <table className="w-full min-w-[560px]">
                <thead className="bg-slate-50/70"><tr>
                  <th scope="col" className={th}>Discount</th><th scope="col" className={`${th} text-right`}>Value</th><th scope="col" className={th}>Applies to</th>
                  <th scope="col" className={th}>Status</th><th scope="col" className={th}><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {discounts.data.map(d => (
                    <tr key={d.id} className={d.is_active ? "" : "opacity-60"}>
                      <td className={`${td} font-bold text-slate-800`}>{d.name}</td>
                      <td className={`${td} text-right stat-number`}>{d.discount_type === "percentage" ? `${d.value}%` : formatINR(d.value)}</td>
                      <td className={`${td} whitespace-normal`}>{d.structure_ids.map(id => list.find(s => s.id === id)?.name).filter(Boolean).join(", ") || "—"}</td>
                      <td className={td}>
                        <button disabled={busy === d.id} onClick={() => toggle("discount", d.id, !d.is_active, d.name)} aria-pressed={d.is_active} className="min-h-[32px]">
                          <Badge text={d.is_active ? "Active" : "Off"} cls={d.is_active ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-500"} />
                        </button>
                      </td>
                      <td className={`${td} text-right`}><button onClick={() => setEditingDiscount(d)} className="btn-ghost px-3 py-2 rounded-lg text-[12px]"><Icons.Edit /> Edit</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      {editing && <FeeStructureModal instituteId={instituteId} classes={classes} structure={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {editingDiscount && <DiscountModal instituteId={instituteId} structures={list} discount={editingDiscount === "new" ? null : editingDiscount} onClose={() => setEditingDiscount(null)} />}
      {assigning && <AssignClassModal instituteId={instituteId} structure={assigning} classes={classes} discounts={discounts.data ?? []} onClose={() => setAssigning(null)} />}
    </div>
  );
}
