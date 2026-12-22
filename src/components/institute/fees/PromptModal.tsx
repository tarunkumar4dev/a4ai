// src/components/institute/fees/PromptModal.tsx — confirm / small form in the institute dashboard's Modal (the
// checker's useConfirm / useEditDialog are styled by checker.css, which the institute page doesn't load).
// onSubmit may throw: its message is shown and the dialog stays open.
import React, { useState } from "react";
import { Modal, input, label, useHistoryClose } from "./parts";

export interface PromptField {
  name: string; label: string; value?: string; required?: boolean; placeholder?: string; maxLength?: number;
  inputMode?: "text" | "decimal" | "numeric";
}

export default function PromptModal({ id, title, description, fields = [], confirmLabel = "OK", destructive, validate, onSubmit, onClose }: {
  id: string; title: string; description?: React.ReactNode; fields?: PromptField[]; confirmLabel?: string; destructive?: boolean;
  validate?: (v: Record<string, string>) => string | null;
  onSubmit: (v: Record<string, string>) => Promise<void> | void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(f => [f.name, f.value ?? ""])));
  const [busy, setBusy] = useState(false);
  const close = useHistoryClose(id, onClose);
  const [error, setError] = useState<string | null>(null);
  const missing = fields.some(f => f.required && !(values[f.name] ?? "").trim());
  const problem = validate ? validate(values) : null;

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (missing || problem || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])));
      close();
    } catch (err) {
      setError((err as Error).message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal id={id} title={title} onClose={onClose} footer={
      <>
        <button type="button" onClick={close} disabled={busy} className="btn-ghost px-4 py-2.5 rounded-xl text-[13px] touch-target">Cancel</button>
        <button type="submit" form={`${id}-form`} disabled={missing || !!problem || busy}
          className={`px-5 py-2.5 rounded-xl text-[13px] touch-target font-bold text-white disabled:opacity-45 ${destructive ? "bg-red-600 hover:bg-red-700" : "btn-orange"}`}>
          {busy ? "Saving…" : confirmLabel}
        </button>
      </>
    }>
      <form id={`${id}-form`} onSubmit={submit} className="space-y-3">
        {description && <div className="text-[13px] text-slate-600">{description}</div>}
        {fields.map((f, i) => (
          <div key={f.name}>
            <label className={label} htmlFor={`${id}-${f.name}`}>{f.label}{!f.required && <span className="font-normal text-slate-400"> (optional)</span>}</label>
            <input id={`${id}-${f.name}`} className={input} value={values[f.name] ?? ""} maxLength={f.maxLength} placeholder={f.placeholder}
              inputMode={f.inputMode} autoFocus={i === 0} autoComplete="off"
              onChange={e => setValues(v => ({ ...v, [f.name]: e.target.value }))} />
          </div>
        ))}
        {problem && <p className="text-[12px] text-red-600" role="alert">{problem}</p>}
        {error && <p className="text-[13px] text-red-600 bg-red-50 rounded-xl p-3" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}
