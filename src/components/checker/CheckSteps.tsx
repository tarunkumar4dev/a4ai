// src/components/checker/CheckSteps.tsx
// "Where am I?" for a check: 1 Marking scheme → 2 Students → 3 Copies → 4 Results (checked = final, no approval).
// The current step is derived from the data, so a new teacher always sees what to do next.

import React from "react";
import { Check } from "lucide-react";
import type { CheckSheet } from "./copyCheckerApi";
import { isChecked } from "./checkerExport";

const STEPS = ["Marking scheme", "Students", "Copies", "Results"];

const HINT: Record<number, string> = {
  1: "Prepare the marking scheme first — every copy is checked against it.",
  2: "Add the students whose copies you will check.",
  3: "Open a student, photograph their copy and tap Done. It is checked on the server, even if you close this page.",
  4: "Scores show up as copies are checked. Add grace marks where you want, or check a copy again.",
  5: "Every copy is checked. Export the results or look at the class analytics.",
};

/** 1-4 = current step, 5 = everything done. `schemeOk` = ready or being prepared on the server (copies can be
 *  added meanwhile, so it does not hold the teacher at step 1). */
export function currentStep(schemeOk: boolean, sheets: CheckSheet[]): number {
  if (!schemeOk) return 1;
  if (!sheets.length) return 2;
  if (!sheets.some(isChecked)) return 3;
  if (sheets.every(isChecked)) return 5;
  return 4;
}

/** Side card "Progress": the step list as a checklist (done = green tick), the hint for the current step,
 *  and optional children (the class counts) under the heading. */
export default function CheckSteps({ step, children }: { step: number; children?: React.ReactNode }) {
  const total = STEPS.length;
  const allDone = step > total;
  return (
    <section className="ck-panel rounded-2xl p-4 sm:p-5" aria-label={`Check progress: step ${Math.min(step, total)} of ${total}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="ck-eyebrow">Progress</h3>
        <span className={`ck-chip ${allDone ? "ck-chip--green" : ""}`}>{allDone ? "All done" : `Step ${step} of ${total}`}</span>
      </div>
      {children}
      <ol className="mt-3.5 space-y-2.5">
        {STEPS.map((label, i) => {
          const n = i + 1;
          const done = n < step;
          const active = n === step;
          return (
            <li key={label} aria-current={active ? "step" : undefined} className="flex items-center gap-2.5">
              <span className={`ck-tick h-[22px] w-[22px] text-[11px] font-extrabold ${done ? "" : active ? "ck-tick--active" : "ck-tick--todo"}`}>
                {done ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : n}
                {done && <span className="sr-only">done</span>}
              </span>
              <span className={`text-[13.5px] leading-5 ${active ? "font-bold text-gray-900" : done ? "font-medium text-gray-700" : "font-medium text-gray-500"}`}>{label}</span>
            </li>
          );
        })}
      </ol>
      <p className={`mt-3.5 rounded-xl px-3 py-2.5 text-[13px] leading-5 ${allDone ? "bg-emerald-50 font-semibold text-emerald-800" : "ck-tint text-gray-700"}`}>{HINT[step]}</p>
    </section>
  );
}
