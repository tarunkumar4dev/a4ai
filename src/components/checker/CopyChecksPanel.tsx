// Teacher-only warnings on one checked copy (backend CHECKER_MAPPING=v2): name on the sheet ≠ student row (with the
// confirm button that unblocks sharing with a parent), handwriting matched to no question, and marks that moved on a
// "Check again" of the same copy. Renders nothing when there is nothing to say — and on every result written
// without v2, which carries none of these fields.

import { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { confirmSheetName, type CheckSheet } from "./copyCheckerApi";
import { copyCheckLines } from "./copyChecks";
import { humanError } from "./checkerFetch";

export default function CopyChecksPanel({ sheet, onChange }: {
  sheet: CheckSheet; onChange: (f: Partial<CheckSheet>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lines = copyCheckLines(sheet);
  if (!lines.length) return null;

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const { sheet: saved } = await confirmSheetName(sheet.id);
      onChange({ ai_result: saved.ai_result });
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert">
      {lines.map((l, i) => (
        <div key={i} className="flex items-start gap-2.5">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="break-words">{l.text}</p>
            {l.kind === "name" && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy} onClick={() => void confirm()}
                  className="ck-btn ck-btn-secondary min-h-9 rounded-xl px-3 text-xs">
                  {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                  It is {sheet.student_name}'s copy
                </button>
                <span className="text-xs text-amber-800">Wrong student? Delete this copy and upload it under the right student.
                  It can't be sent to parents until this is settled.</span>
              </div>
            )}
          </div>
        </div>
      ))}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
