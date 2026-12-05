// src/components/checker/CheckSteps.tsx
// "Where am I?" for a check: 1 Marking scheme → 2 Students → 3 Copies → 4 Review & approve.
// The current step is derived from the data, so a new teacher always sees what to do next.

import React from "react";
import { Check } from "lucide-react";
import type { CheckSheet } from "./copyCheckerApi";

const STEPS = ["Marking scheme", "Students", "Copies", "Review & approve"];

const HINT: Record<number, string> = {
  1: "Prepare the marking scheme first — every copy is checked against it.",
  2: "Add the students whose copies you will check.",
  3: "Open a student and photograph their copy. Checking starts when you tap Done.",
  4: "Look at answers marked Review, change marks if needed, then approve.",
  5: "All copies approved. Export the results or look at the class analytics.",
};

/** 1-4 = current step, 5 = everything done. */
export function currentStep(rubricReady: boolean, sheets: CheckSheet[]): number {
  if (!rubricReady) return 1;
  if (!sheets.length) return 2;
  if (!sheets.some(s => s.status === "checked" || s.status === "approved")) return 3;
  if (sheets.every(s => s.status === "approved")) return 5;
  return 4;
}

export default function CheckSteps({ step }: { step: number }) {
  const total = STEPS.length;
  return (
    <div className="ck-panel rounded-2xl px-3 pb-3 pt-4 sm:px-5 sm:pb-4 sm:pt-5" aria-label={`Check progress: step ${Math.min(step, total)} of ${total}`}>
      <ol className="grid grid-cols-4">
        {STEPS.map((label, i) => {
          const n = i + 1;
          const done = n < step;
          const active = n === step;
          return (
            <li key={label} aria-current={active ? "step" : undefined} className="relative flex min-w-0 flex-col items-center gap-1.5 px-1 text-center">
              {/* connector to the next step (filled once this step is done) */}
              {n < total && (
                <span aria-hidden="true" className={`absolute left-[calc(50%+20px)] right-[calc(-50%+20px)] top-[13px] h-[2px] rounded-full ${done ? "bg-emerald-400" : "bg-gray-200"}`} />
              )}
              <span className={`ck-step-dot h-7 w-7 text-[12px] ${done ? "ck-step-dot--done" : active ? "ck-step-dot--active" : "ck-step-dot--todo"}`}>
                {done ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : n}
                {done && <span className="sr-only">done</span>}
              </span>
              <span className={`text-[11px] leading-tight sm:text-[13px] ${active ? "font-extrabold text-gray-900" : done ? "font-semibold text-gray-700" : "font-semibold text-gray-500"}`}>
                {label}
              </span>
            </li>
          );
        })}
      </ol>
      <p className={`mt-3.5 rounded-xl px-3 py-2.5 text-center text-[13px] leading-5 ${step > total ? "bg-emerald-50 font-semibold text-emerald-800" : "ck-tint text-gray-700"}`}>{HINT[step]}</p>
    </div>
  );
}
