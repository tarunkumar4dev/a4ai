// src/components/attendance/ClassStatusControl.tsx — "Class held · Holiday · Cancelled" on the attendance sheet.
import { VOID_LABEL, type VoidStatus } from "@/lib/classStatus";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 dark:focus-visible:ring-white";

export default function ClassStatusControl({ current, note, busy, onPick, onUndo }: {
  /** null = the class is held: the normal sheet */
  current: VoidStatus | null;
  note: string;
  busy: boolean;
  onPick: (status: VoidStatus) => void;
  onUndo: () => void;
}) {
  const options: { key: VoidStatus | null; label: string }[] = [
    { key: null, label: "Class held" },
    { key: "holiday", label: VOID_LABEL.holiday },
    { key: "cancelled", label: VOID_LABEL.cancelled },
  ];
  return (
    <div className="mt-2">
      <div role="group" aria-label="Class status" className="grid grid-cols-3 gap-1 rounded-xl bg-gray-100 p-1 dark:bg-slate-800 sm:inline-grid">
        {options.map(o => {
          const active = current === o.key;
          return (
            <button key={o.label} type="button" disabled={busy} aria-pressed={active}
              onClick={() => { if (!active) { if (o.key) onPick(o.key); else onUndo(); } }}
              className={`min-h-[40px] rounded-lg px-3 text-sm font-semibold disabled:opacity-50 ${FOCUS} ${
                active ? "bg-white text-[#111111] shadow-sm dark:bg-slate-950 dark:text-white" : "text-gray-500 dark:text-slate-400"}`}>
              {o.label}
            </button>
          );
        })}
      </div>
      {current && (
        <div role="status" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 dark:border-amber-900 dark:bg-amber-950/40">
          <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            Marked as {VOID_LABEL[current].toLowerCase()}{note ? ` · ${note}` : ""}
          </p>
          <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
            This class is not counted: it lowers the total classes, and nobody's attendance % goes down.
            Choose "Class held" to undo.
          </p>
        </div>
      )}
    </div>
  );
}
