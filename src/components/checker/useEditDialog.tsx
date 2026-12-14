// src/components/checker/useEditDialog.tsx
// await edit({...}) → the typed values (trimmed) or null on Cancel. A small form in the app's AlertDialog, like
// useConfirm: role "alertdialog", so the student-copy sheet's Esc handler leaves it alone. Render {dialog} once.

import { useCallback, useRef, useState } from "react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export type EditField = {
  name: string; label: string; value: string; maxLength: number; required?: boolean; placeholder?: string;
  /** "decimal": number keyboard on phones (marks) */
  inputMode?: "text" | "decimal";
};
type EditOptions = {
  title: string; description?: string; fields: EditField[]; confirmLabel?: string;
  /** returns what is wrong with the typed values (shown under the fields, Save stays off), or null */
  validate?: (values: EditValues) => string | null;
};
export type EditValues = Record<string, string>;

export function useEditDialog() {
  const [opts, setOpts] = useState<EditOptions | null>(null);
  const [values, setValues] = useState<EditValues>({});
  const resolver = useRef<((v: EditValues | null) => void) | null>(null);

  const edit = useCallback((o: EditOptions) => new Promise<EditValues | null>(resolve => {
    resolver.current = resolve;
    setValues(Object.fromEntries(o.fields.map(f => [f.name, f.value])));
    setOpts(o);
  }), []);

  const finish = (v: EditValues | null) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };

  const missing = !!opts?.fields.some(f => f.required && !(values[f.name] || "").trim());
  const problem = opts?.validate ? opts.validate(values) : null;

  const dialog = (
    <AlertDialog open={!!opts} onOpenChange={open => { if (!open) finish(null); }}>
      {/* z-[80]: above the student-copy sheet (z-[60]) */}
      <AlertDialogContent className="z-[80] w-[calc(100%-2rem)] rounded-3xl border-gray-200/80 font-halenoir shadow-[0_40px_80px_-30px_rgba(10,14,23,0.6)]">
        <form className="grid gap-4" onSubmit={e => {
          e.preventDefault();
          if (missing || problem || !opts) return;
          finish(Object.fromEntries(opts.fields.map(f => [f.name, (values[f.name] || "").trim().replace(/\s+/g, " ")])));
        }}>
          <AlertDialogHeader>
            <AlertDialogTitle>{opts?.title}</AlertDialogTitle>
            {opts?.description && <AlertDialogDescription>{opts.description}</AlertDialogDescription>}
          </AlertDialogHeader>
          <div className="grid gap-3">
            {opts?.fields.map((f, i) => (
              <label key={f.name} className="grid gap-1.5">
                <span className="text-[13px] font-semibold text-gray-800">{f.label}{!f.required && <span className="font-normal text-gray-500"> (optional)</span>}</span>
                <input className="ck-input" value={values[f.name] ?? ""} maxLength={f.maxLength} placeholder={f.placeholder}
                  autoFocus={i === 0} required={f.required} inputMode={f.inputMode}
                  onChange={e => setValues(v => ({ ...v, [f.name]: e.target.value }))} />
              </label>
            ))}
            {problem && <p className="text-[13px] font-semibold leading-5 text-red-700" role="alert">{problem}</p>}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" onClick={() => finish(null)} className="ck-btn ck-btn-secondary min-h-[44px] rounded-xl px-5">Cancel</AlertDialogCancel>
            {/* a plain submit button (not AlertDialogAction, which always closes): an empty name keeps it open */}
            <button type="submit" disabled={missing || !!problem} className="ck-btn ck-btn-primary min-h-[44px] rounded-xl px-5 text-white">
              {opts?.confirmLabel || "Save"}
            </button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { edit, dialog };
}
