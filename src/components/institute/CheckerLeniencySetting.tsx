// src/components/institute/CheckerLeniencySetting.tsx
// Institute settings card: how generous the copy checker's CBSE marking rules are for this institute's teachers
// (migration 71, backend CHECKER_LENIENCY=cbse). Shown only when VITE_CHECKER_LENIENCY=cbse, so nobody sees a setting
// that does nothing yet. Not set = each check's own strictness decides, as before.

import React, { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { toast } from "@/pages/institute/instituteToast";

const CHECKER_LENIENCY_UI = String(import.meta.env.VITE_CHECKER_LENIENCY ?? "").toLowerCase() === "cbse";

type LeniencyLevel = "strict" | "standard" | "lenient";

const LEVELS: { key: LeniencyLevel; label: string; text: string }[] = [
  { key: "strict", label: "Strict",
    text: "Board rules, no extra benefit: unclear writing is not credited, a missing term in a working step loses its method marks." },
  { key: "standard", label: "Standard (CBSE)",
    text: "Method marks, error carried forward, a slip counted once, answers judged by meaning, benefit of the doubt on unclear writing." },
  { key: "lenient", label: "Lenient",
    text: "Marks wherever the work gives a fair reason: part of a step right earns part marks, formula and working both count, idea right with a detail missing gets full marks, the helpful reading is taken and halves round up. Blank, wrong or irrelevant answers still get nothing." },
];

export default function CheckerLeniencySetting({ instituteId }: { instituteId: string }) {
  const [level, setLevel] = useState<LeniencyLevel | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    supabase.rpc("a4_institute_checker_leniency", { p_institute: instituteId }).then(({ data, error }) => {
      if (!live) return;
      if (error || !data) { setState("unavailable"); return; }
      const row = data as { level: LeniencyLevel | null; can_edit: boolean };
      setLevel(row.level);
      setCanEdit(Boolean(row.can_edit));
      setState("ready");
    });
    return () => { live = false; };
  }, [instituteId]);

  const save = async (next: LeniencyLevel | null) => {
    setSaving(true);
    const { error } = await supabase.rpc("a4_set_checker_leniency", { p_institute: instituteId, p_level: next });
    setSaving(false);
    if (error) { toast.error("Could not save the marking setting. Please try again."); return; }
    setLevel(next);
    toast.success(next ? `Copy checking set to ${LEVELS.find(l => l.key === next)?.label}.` : "Each check's own setting will be used.");
  };

  if (!CHECKER_LENIENCY_UI || state === "unavailable") return null;
  return (
    <section aria-labelledby="checker-leniency" className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-white/10 dark:bg-white/5">
      <h3 id="checker-leniency" className="text-[15px] font-bold text-slate-900 dark:text-white">Copy checking: marking rules</h3>
      <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-400">
        The same written rules for every copy your teachers check. Each change of marks shows the rule that made it, to the teacher only.
      </p>
      {state === "loading" ? <div className="mt-4 h-24 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/10" /> : (
        <fieldset className="mt-4 space-y-2" disabled={!canEdit || saving}>
          <legend className="sr-only">Marking rules for this institute</legend>
          {LEVELS.map(l => (
            <label key={l.key} className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-3 py-2.5 ${level === l.key ? "border-orange-400 bg-orange-50 dark:bg-orange-500/10" : "border-slate-200 dark:border-white/10"}`}>
              <input type="radio" name="checker-leniency" className="mt-1" checked={level === l.key} onChange={() => save(l.key)} />
              <span>
                <span className="block text-sm font-bold text-slate-900 dark:text-white">{l.label}</span>
                <span className="block text-xs leading-5 text-slate-600 dark:text-slate-400">{l.text}</span>
              </span>
            </label>
          ))}
          <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-3 py-2.5 ${level === null ? "border-orange-400 bg-orange-50 dark:bg-orange-500/10" : "border-slate-200 dark:border-white/10"}`}>
            <input type="radio" name="checker-leniency" className="mt-1" checked={level === null} onChange={() => save(null)} />
            <span>
              <span className="block text-sm font-bold text-slate-900 dark:text-white">Let each check decide</span>
              <span className="block text-xs leading-5 text-slate-600 dark:text-slate-400">Easy = Lenient, Medium = Standard, Hard = Strict, as chosen when the check is made.</span>
            </span>
          </label>
          {!canEdit && <p className="text-xs text-slate-500">Only the institute's owner or an admin can change this.</p>}
        </fieldset>
      )}
    </section>
  );
}
