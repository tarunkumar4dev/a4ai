// The generated answer key, confirmed once per paper (Phase 3, CHECKER_KEY_CONFIRM). Teacher-facing only.
//
// mode "gate":   opened by "Check all" for 2+ copies while the key is generated and undecided. "Confirm and start
//                checking" and "Start with this key" are the same size: skipping is a real choice, the key is still
//                pinned so the whole class is marked against the same one.
// mode "review": the "Review answer key" button in the check, any time.
// Mobile first: a bottom sheet, one column, big touch targets; the actions stay in reach at the bottom.

import { useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Camera, Check, ChevronDown, Loader2, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { humanError } from "./checkerFetch";
import { saveAnswerKey, type CheckSession, type KeyVersion, type KeyEdit, type Rubric } from "./copyCheckerApi";
import { draftError, keyPin, newDraft, reviewLeaves, toEdit, type KeyDraft as Draft, type ReviewLeaf } from "./keyReview";

const VALUE_LABEL: Record<string, string> = { draft: "First draft", a: "Working 1", b: "Working 2", c: "Third working" };
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

export default function KeyReviewDialog({ session, versions = [], mode, pendingCount = 0, onClose, onDecided, onStart, onUploadKey }: {
  session: CheckSession;
  versions?: KeyVersion[];
  mode: "gate" | "review";
  /** copies waiting to be checked (gate) */
  pendingCount?: number;
  onClose: () => void;
  /** the scheme as the server saved it (pinned, maybe a new version) */
  onDecided: (rubric: Rubric) => void;
  /** gate: send the waiting copies */
  onStart?: () => void;
  onUploadKey: (files: File[]) => Promise<void>;
}) {
  const ready = session.rubric_status === "ready" && !!session.rubric;
  const leaves = useMemo(() => reviewLeaves(session.rubric), [session.rubric]);
  const pin = keyPin(session.rubric);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [showRest, setShowRest] = useState(false);
  const [busy, setBusy] = useState<null | "confirm" | "skip" | "upload" | "restore">(null);
  const [restore, setRestore] = useState(0);
  const past = versions.filter(v => v.version < pin.version);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const urgent = leaves.filter(l => l.status === "teacher_check");
  const check = leaves.filter(l => l.status === "check");
  const rest = leaves.filter(l => l.status === "ok");
  const edits = Object.entries(drafts).map(([id, d]) => toEdit(leaves.find(l => l.id === id)!, d)).filter(Boolean) as KeyEdit[];
  const invalid = Object.entries(drafts).map(([id, d]) => draftError(leaves.find(l => l.id === id)!, d)).find(Boolean);

  async function decide(action: "confirm" | "skip" | "restore") {
    setError(null);
    if (!ready) {                       // nothing to pin yet: the copies wait for the key on the server
      if (action === "skip") { onStart?.(); onClose(); }
      return;
    }
    if (action === "confirm" && invalid) { setError(invalid); return; }
    setBusy(action);
    try {
      const res = await saveAnswerKey(session.id, edits.length && action === "confirm" ? "edit" : action, pin.version,
        action === "confirm" ? edits : [], action === "restore" ? restore : undefined);
      onDecided(res.full_rubric);
      if (res.changed_questions.length) toast.success(`Answer key saved. Changed: Q${res.changed_questions.join(", Q")}.`);
      if (mode === "gate") onStart?.();
      onClose();
    } catch (e) {
      setError(humanError(e, "Could not save the answer key"));
    } finally {
      setBusy(null);
    }
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy("upload");
    setError(null);
    try {
      await onUploadKey([...files]);
      toast.success("Answer key uploaded. The marking scheme is being made from it.");
      if (mode === "gate") onStart?.();
      onClose();
    } catch (e) {
      setError(humanError(e, "Could not upload the answer key"));
    } finally {
      setBusy(null);
    }
  }

  const primary = mode === "gate"
    ? (edits.length ? "Save changes and start checking" : "Confirm and start checking")
    : (edits.length ? "Save changes" : "Confirm answer key");

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/45" />
        <Dialog.Content aria-describedby="ck-key-desc"
          className="fixed inset-x-0 bottom-0 z-[301] mx-auto flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white font-halenoir text-gray-900 shadow-xl sm:bottom-auto sm:top-1/2 sm:max-h-[88dvh] sm:-translate-y-1/2 sm:rounded-3xl">
          <header className="border-b border-gray-200 px-4 py-4 sm:px-5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <Dialog.Title className="text-lg font-extrabold leading-6">Answer key generated — please confirm</Dialog.Title>
                <p className="truncate text-sm font-semibold text-gray-600">{session.title}</p>
              </div>
              <Dialog.Close aria-label="Close" disabled={!!busy} className="ck-icon-btn h-10 w-10"><X size={18} /></Dialog.Close>
            </div>
            <p id="ck-key-desc" className="mt-2 text-xs leading-5 text-gray-600">
              {!ready ? "The answer key is still being prepared from the question paper."
                : `Every copy${pendingCount ? ` (${pendingCount} waiting)` : ""} uses answer key v${pin.version}. `
                  + (urgent.length + check.length
                    ? `${urgent.length + check.length} need${urgent.length + check.length === 1 ? "s" : ""} a look.`
                    : "Review the answers before confirming.")}
            </p>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
            {!ready ? (
              <p role="status" className="flex items-center gap-2 py-8 text-sm text-gray-700">
                <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Preparing the answer key… usually a minute or two.
              </p>
            ) : (
              <>
                {mode === "review" && past.length > 0 && (
                  <details className="mb-3 rounded-xl bg-gray-50 p-3 text-sm">
                    <summary className="cursor-pointer font-semibold">Answer key history</summary>
                    <p className="my-2">Restore a previous key as a new version. Existing grades stay until you recheck the affected copies.</p>
                    <select aria-label="Previous answer key" className="w-full rounded-lg border bg-white p-2"
                      value={restore} onChange={e => setRestore(Number(e.target.value))}>
                      <option value="0">Choose a version</option>
                      {past.map(v => <option key={v.version} value={v.version}>
                        v{v.version} · {v.status} · {new Date(v.created_at).toLocaleDateString()}
                      </option>)}
                    </select>
                    <button type="button" className="ck-btn ck-btn-secondary mt-2 min-h-11 px-3"
                      disabled={!restore || !!busy || !!editing || edits.length > 0} onClick={() => void decide("restore")}>
                      Restore as new version
                    </button>
                  </details>
                )}
                {urgent.length > 0 && <Section title="Check these first" tone="urgent" leaves={urgent} {...{ drafts, setDrafts, editing, setEditing }} />}
                {check.length > 0 && <Section title="Check this answer" tone="check" leaves={check} {...{ drafts, setDrafts, editing, setEditing }} />}
                {rest.length > 0 && (
                  <div className="mt-3">
                    <button type="button" onClick={() => setShowRest(v => !v)} aria-expanded={showRest}
                      className="ck-btn ck-btn-ghost flex min-h-11 w-full items-center justify-between px-3 text-sm">
                      <span>{urgent.length + check.length ? "All other answers" : "All answers"} ({rest.length})</span>
                      <ChevronDown size={16} aria-hidden="true" className={`ck-rotate ${showRest ? "rotate-180" : ""}`} />
                    </button>
                    {showRest && <Section leaves={rest} tone="ok" {...{ drafts, setDrafts, editing, setEditing }} />}
                  </div>
                )}
              </>
            )}
          </div>

          <footer className="space-y-2 border-t border-gray-200 bg-white px-4 pt-3 sm:px-5" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
            {error && <p role="alert" className="text-xs font-semibold text-red-700">{error}</p>}
            {mode === "gate" && edits.length > 0 && !error && (
              <p className="text-xs text-gray-600">Your changes are saved with “{primary}”.</p>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ready && (
                <button type="button" disabled={!!busy} onClick={() => void decide("confirm")}
                  className="ck-btn ck-btn-primary min-h-12 px-4 text-sm">
                  {busy === "confirm" ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}{primary}
                </button>
              )}
              {mode === "gate" ? (
                <button type="button" disabled={!!busy || edits.length > 0} onClick={() => void decide("skip")}
                  title={edits.length ? "Save or undo your changes first" : undefined}
                  className={`ck-btn ck-btn-secondary min-h-12 px-4 text-sm ${ready ? "" : "sm:col-span-2"}`}>
                  {busy === "skip" && <Loader2 size={16} className="animate-spin" />}{ready ? "Start with this key" : "Start checking now"}
                </button>
              ) : (
                <button type="button" disabled={!!busy} onClick={onClose} className="ck-btn ck-btn-secondary min-h-12 px-4 text-sm">Close</button>
              )}
            </div>
            <button type="button" disabled={!!busy} onClick={() => fileInput.current?.click()}
              className="ck-btn ck-btn-ghost min-h-11 w-full px-3 text-sm">
              {busy === "upload" ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}Upload answer key photo instead
            </button>
            <input ref={fileInput} type="file" accept="image/*,application/pdf" multiple hidden
              onChange={e => { void upload(e.target.files); e.target.value = ""; }} />
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Section({ title, tone, leaves, drafts, setDrafts, editing, setEditing }: {
  title?: string; tone: "urgent" | "check" | "ok"; leaves: ReviewLeaf[];
  drafts: Record<string, Draft>; setDrafts: (f: (d: Record<string, Draft>) => Record<string, Draft>) => void;
  editing: string | null; setEditing: (id: string | null) => void;
}) {
  return (
    <section className="mt-2" aria-label={title}>
      {title && (
        <h3 className={`mb-2 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide ${tone === "urgent" ? "text-red-700" : "text-amber-800"}`}>
          <AlertTriangle size={14} aria-hidden="true" />{title}
        </h3>
      )}
      <ul className="space-y-2">
        {leaves.map(l => (
          <LeafCard key={l.id} leaf={l} tone={tone} draft={drafts[l.id]} editing={editing === l.id}
            onEdit={() => {
              setDrafts(d => d[l.id] ? d : { ...d, [l.id]: newDraft(l) });
              setEditing(editing === l.id ? null : l.id);
            }}
            onChange={draft => setDrafts(d => ({ ...d, [l.id]: draft }))}
            onUndo={() => { setDrafts(d => { const { [l.id]: _drop, ...rest } = d; return rest; }); setEditing(null); }} />
        ))}
      </ul>
    </section>
  );
}

function LeafCard({ leaf, tone, draft, editing, onEdit, onChange, onUndo }: {
  leaf: ReviewLeaf; tone: "urgent" | "check" | "ok"; draft?: Draft; editing: boolean;
  onEdit: () => void; onChange: (d: Draft) => void; onUndo: () => void;
}) {
  const values = Object.entries(leaf.check?.values || {}).filter(([, v]) => v);
  const accepted = draft?.accepted ?? leaf.accepted ?? (leaf.option ? [leaf.option] : []);
  const answer = leaf.finals.length ? leaf.finals.map((p, i) => draft?.finals[i] ?? p.final_value).join(" · ")
    : leaf.option ? `Option (${accepted.join(") or (")})` : null;
  const marks = leaf.points.map(p => draft?.marks[p.id] ?? fmt(p.marks));
  const err = draft ? draftError(leaf, draft) : null;
  const border = tone === "urgent" ? "border-red-300 bg-red-50/60" : tone === "check" ? "border-amber-300 bg-amber-50/60" : "border-gray-200";
  return (
    <li className={`rounded-2xl border p-3 ${border}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-extrabold">{leaf.label} <span className="font-semibold text-gray-600">· {fmt(leaf.marks)} mark{leaf.marks === 1 ? "" : "s"}</span></p>
        <button type="button" onClick={onEdit} aria-expanded={editing} className="ck-btn ck-btn-ghost min-h-10 px-2.5 text-xs">
          <Pencil size={13} aria-hidden="true" />{editing ? "Done" : "Edit"}
        </button>
      </div>
      {answer ? <p className="mt-1 break-words text-xl font-extrabold tabular-nums leading-7">{answer}</p>
        : <p className="mt-1 text-sm text-gray-700">{leaf.points.map(p => p.expected).filter(Boolean).slice(0, 2).join("; ").slice(0, 160)}</p>}
      <p className="mt-1 text-xs font-semibold tabular-nums text-gray-600">Marks: {marks.join(" + ")}</p>
      {leaf.method && <p className="mt-1 line-clamp-2 text-xs leading-5 text-gray-600">{leaf.method}</p>}
      {tone !== "ok" && values.length > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {values.map(([k, v]) => (
            <div key={k} className="rounded-xl bg-white px-2 py-1.5 ring-1 ring-gray-200">
              <p className="text-[10px] font-bold uppercase tracking-wide text-gray-500">{VALUE_LABEL[k] || k}</p>
              <p className="break-words text-sm font-bold tabular-nums">{v}</p>
            </div>
          ))}
        </div>
      )}
      {tone !== "ok" && leaf.check?.reasons?.[0] && <p className="mt-2 text-xs leading-5 text-gray-800">{leaf.check.reasons[0]}</p>}
      {editing && draft && (
        <div className="mt-3 space-y-2 border-t border-gray-200 pt-3">
          {leaf.finals.map((p, i) => (
            <label key={p.id} className="block text-xs font-semibold text-gray-700">Final answer{leaf.finals.length > 1 ? ` ${i + 1}` : ""}
              <input className="ck-input mt-1 w-full text-base" value={draft.finals[i] ?? p.final_value ?? ""} maxLength={40}
                onChange={e => onChange({ ...draft, finals: { ...draft.finals, [i]: e.target.value } })} />
            </label>
          ))}
          {!leaf.finals.length && leaf.option && (
            <fieldset>
              <legend className="text-xs font-semibold text-gray-700">Accepted options</legend>
              <div className="flex gap-4">
                {["a", "b", "c", "d"].map(o => (
                  <label key={o} className="flex min-h-10 items-center gap-1">
                    <input type="checkbox" checked={accepted.includes(o)}
                      onChange={e => onChange({ ...draft, accepted: e.target.checked
                        ? [...accepted, o].sort() : accepted.filter(x => x !== o) })} />
                    ({o})
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <fieldset>
            <legend className="text-xs font-semibold text-gray-700">Marks for each point (total {fmt(leaf.marks)})</legend>
            <div className="mt-1 space-y-1.5">
              {leaf.points.map(p => (
                <label key={p.id} className="flex items-center gap-2 text-xs text-gray-700">
                  <input type="number" inputMode="decimal" step="0.25" min="0" max={leaf.marks}
                    className="ck-input w-20 text-base tabular-nums" value={draft.marks[p.id] ?? fmt(p.marks)}
                    onChange={e => onChange({ ...draft, marks: { ...draft.marks, [p.id]: e.target.value } })} />
                  <span className="min-w-0 flex-1 truncate">{p.text || p.expected}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {err && <p role="alert" className="text-xs font-semibold text-red-700">{err}</p>}
          <button type="button" onClick={onUndo} className="text-xs font-bold text-gray-600 underline">Undo my changes</button>
        </div>
      )}
      {draft && !editing && toEdit(leaf, draft) && <p className="mt-2 text-xs font-bold text-emerald-700">Your change will be saved.</p>}
    </li>
  );
}
