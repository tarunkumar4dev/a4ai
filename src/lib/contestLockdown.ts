// Contest anti-cheat: browser lockdown while a student is attempting. Pure DOM module, no React.
// Keeps everything the old inline handlers in ContestAttemptPage did (contextmenu, copy, Ctrl+C/V/U, F12) and adds
// cut, paste (also into text answers), drag, selection outside inputs, Ctrl/Cmd + A/P/S/X, print reports.
// Typing in inputs and textareas is never touched. Print and PrintScreen cannot be blocked, only reported.

export type BlockedKind = "paste_blocked" | "copy_blocked" | "print_attempt";

export interface LockdownOptions {
  /** called at most once per kind per COALESCE_MS */
  onBlocked?: (kind: BlockedKind) => void;
  /** clock override for tests */
  now?: () => number;
}

export const COALESCE_MS = 5000;

const BLOCKED_KEYS: Record<string, BlockedKind | null> = {
  c: "copy_blocked",
  x: "copy_blocked",
  v: "paste_blocked",
  p: "print_attempt",
  a: null,
  s: null,
  u: null,
};

function isEditable(target: EventTarget | null): boolean {
  let node = target as Node | null;
  if (node && node.nodeType === 3) node = node.parentElement; // text node
  const el = node as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable === true;
}

/** Letter of a Ctrl/Cmd shortcut; falls back to the physical key when the layout is not Latin. */
function shortcutLetter(e: KeyboardEvent): string {
  const key = (e.key || "").toLowerCase();
  if (/^[a-z]$/.test(key)) return key;
  const m = /^Key([A-Z])$/.exec(e.code || "");
  return m ? m[1].toLowerCase() : "";
}

export function installLockdown(doc: Document, opts: LockdownOptions = {}): () => void {
  const now = opts.now ?? (() => Date.now());
  const last = new Map<BlockedKind, number>();

  const report = (kind: BlockedKind) => {
    const t = now();
    const prev = last.get(kind);
    if (prev !== undefined && t - prev < COALESCE_MS) return;
    last.set(kind, t);
    try {
      opts.onBlocked?.(kind);
    } catch {
      /* a failing reporter must never break the lockdown */
    }
  };

  const block = (kind: BlockedKind | null) => (e: Event) => {
    e.preventDefault();
    if (kind) report(kind);
  };

  const onContextMenu = block(null);
  const onDragStart = block(null);
  const onCopy = block("copy_blocked");
  const onCut = block("copy_blocked");
  const onPaste = block("paste_blocked");

  const onSelectStart = (e: Event) => {
    if (!isEditable(e.target)) e.preventDefault();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "F12") {
      e.preventDefault();
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const letter = shortcutLetter(e);
    if (!letter || !(letter in BLOCKED_KEYS)) return;
    // select-all inside the student's own text answer is normal editing (copy / cut / paste stay blocked)
    if (letter === "a" && isEditable(e.target)) return;
    e.preventDefault();
    const kind = BLOCKED_KEYS[letter];
    if (kind) report(kind);
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === "PrintScreen") report("print_attempt");
  };

  const onBeforePrint = () => report("print_attempt");

  const win = doc.defaultView;
  const docListeners: [string, EventListener][] = [
    ["contextmenu", onContextMenu as EventListener],
    ["dragstart", onDragStart as EventListener],
    ["copy", onCopy as EventListener],
    ["cut", onCut as EventListener],
    ["paste", onPaste as EventListener],
    ["selectstart", onSelectStart as EventListener],
    ["keydown", onKeyDown as EventListener],
    ["keyup", onKeyUp as EventListener],
  ];
  // capture phase: runs before any component handler can stop the event from reaching the document
  for (const [type, fn] of docListeners) doc.addEventListener(type, fn, true);
  win?.addEventListener("beforeprint", onBeforePrint);

  let installed = true;
  return () => {
    if (!installed) return;
    installed = false;
    for (const [type, fn] of docListeners) doc.removeEventListener(type, fn, true);
    win?.removeEventListener("beforeprint", onBeforePrint);
  };
}
