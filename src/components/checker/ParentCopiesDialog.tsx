import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, FileText, Loader2, MessageCircle, RefreshCw, Search, X } from "lucide-react";
import { indianMobile10, maskParentPhone, WA_WINDOW } from "@/lib/parentNotify";
import { isPublishable } from "./checkerExport";
import { countedTotal, type CheckSession, type CheckSheet } from "./copyCheckerApi";
import { copyScore, hasCopyPages, LINK_DAYS, parentContacts, prepareParentCopy, resendNote, stageParentCopy, type ParentContact, type PreparedCopy } from "./parentCopy";
import { barLabel, buildQueue, prefetchFresh } from "./parentQueue";
import { nameNeedsConfirm } from "./copyChecks";
import { staleIssue } from "./keyReview";

const PAGE_SIZE = 50;
const supportsFiles = () => {
  try {
    return !!navigator.share && !!navigator.canShare?.({ files: [new File(["%PDF"], "copy.pdf", { type: "application/pdf" })] });
  } catch { return false; }
};

// Reserve the tab in the teacher's click, before rendering the PDF consumes user
// activation. Some WebViews refuse popups. In those, offer a plain link once ready.
function reserveChat() {
  let tab: Window | null = null;
  let waiting = false;
  try {
    tab = window.open("", WA_WINDOW);
    if (tab && tab.location.href === "about:blank") {
      waiting = true;
      tab.document.title = "Preparing checked copy";
      tab.document.body.textContent = "Preparing the checked PDF… WhatsApp will open here.";
      tab.document.body.style.cssText = "font: 18px system-ui; padding: 2rem; color: #334155";
      tab.opener = null;
    }
  } catch { /* an existing WhatsApp tab is cross-origin */ }
  return {
    close: () => { if (waiting && tab && !tab.closed) tab.close(); },
    open: (href: string) => {
      if (!tab || tab.closed) return false;
      try { tab.location.replace(href); return true; } catch { return false; }
    },
  };
}

type Ready = { key: string; result: PreparedCopy };
type Task = { controller: AbortController; chat?: ReturnType<typeof reserveChat>; timer: number };
/** Send to all: the next copy's PDF (and, unless its link was taken back, its link) made before the teacher's tap. */
type Prefetch = { key: string; full: boolean; promise: Promise<PreparedCopy | void>; controller: AbortController; at: number };

export default function ParentCopiesDialog({ session, sheets, teacherId, allowManual, opened, onClose, stale, onResent }: {
  session: CheckSession; sheets: CheckSheet[]; teacherId: string; allowManual: boolean;
  /** Session-local progress only. No phone, link or PDF is written to browser storage. */
  opened: Set<string>; onClose: () => void;
  /** CHECKER_KEY_CONFIRM: copies graded with an older answer key (sheet id → changed questions). Not sent until
   *  the teacher checks them again or chooses, per copy, to send the old result as it is. */
  stale?: Map<string, string[]>;
  /** A new parent link was made for this copy: the server has cleared its "send again" (migration 70). */
  onResent?: (sheetId: string) => void;
}) {
  const [contacts, setContacts] = useState<Map<string, ParentContact> | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [manual, setManual] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [hideOpened, setHideOpened] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [filesSupported] = useState(supportsFiles);
  const [fileMode, setFileMode] = useState(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const active = useRef<Task | null>(null);
  const [progress, setProgress] = useState(() => new Set(opened));
  const [sendOld, setSendOld] = useState<Set<string>>(() => new Set());
  /** Send to all: a chat was already opened from the bottom bar; copies that failed this session go to the end. */
  const [bulkStarted, setBulkStarted] = useState(false);
  const [deferred, setDeferred] = useState<Set<string>>(() => new Set());
  const prefetch = useRef<Prefetch | null>(null);
  const failedPrefetch = useRef<string | null>(null);

  const checked = useMemo(() => sheets.filter(s => isPublishable(s) && !!s.ai_result && !s.submission_id), [sheets]);
  // Advice polling can replace the sheets array without changing the student list.
  const ids = checked.flatMap(s => s.student_id ? [s.student_id] : []).join(",");
  useEffect(() => {
    const controller = new AbortController();
    setLoadError(false);
    setContacts(null);
    setReady(null);
    setFailure(null);
    const timer = setTimeout(() => controller.abort(), 30_000);
    let closed = false;
    parentContacts(ids ? ids.split(",") : [], controller.signal)
      .then(data => { if (!closed) setContacts(data); })
      .catch(() => { if (!closed) setLoadError(true); })
      .finally(() => clearTimeout(timer));
    return () => { closed = true; clearTimeout(timer); controller.abort(); };
  }, [ids, refresh]);

  useEffect(() => () => {
    prefetch.current?.controller.abort();
    prefetch.current = null;
    window.clearTimeout(active.current?.timer);
    active.current?.controller.abort();
    active.current?.chat?.close();
    active.current = null;
  }, []);
  useEffect(() => {
    if (!ready) return;
    // A blocked popup or native file picker needs a second gesture. Don't hold
    // the verified result (or a large File) indefinitely while the page is idle.
    const timer = setTimeout(() => setReady(null), 60_000);
    return () => clearTimeout(timer);
  }, [ready]);

  const rows = useMemo(() => {
    const paperMax = session.rubric ? countedTotal(session.rubric) : undefined;
    return checked.map(sheet => {
      const contact = sheet.student_id ? contacts?.get(sheet.student_id) : null;
      const typed = !sheet.student_id && allowManual;
      const phone = indianMobile10(typed ? manual[sheet.id] : contact?.parent_phone);
      const score = copyScore(sheet, paperMax);
      const oldKey = staleIssue(sheet.id, stale, sendOld);
      const issue = !score ? "Check the score and paper total."
        : nameNeedsConfirm(sheet) ? "The name written on this copy is different. Open the copy and confirm it first."
        : oldKey ? oldKey
        : !hasCopyPages(sheet, teacherId) ? "Marked pages unavailable. Recheck this copy."
        : !typed && !contact ? "Student record unavailable."
        : !typed && !phone ? "Add a valid parent number in the student profile." : null;
      const key = [fileMode ? "file" : "chat", sheet.id, sheet.checked_at, score?.total, score?.max, phone].join("/");
      return { sheet, score, phone, contact, typed, issue, key, done: progress.has(key), resend: resendNote(sheet) };
    });
  }, [checked, contacts, manual, teacherId, allowManual, progress, session, fileMode, stale, sendOld]);
  const needle = query.trim().toLowerCase();
  const visible = rows.filter(({ sheet, done }) => (!hideOpened || !done)
    && (!needle || `${sheet.student_name} ${sheet.roll_no || ""}`.toLowerCase().includes(needle)));
  const doneCount = rows.filter(r => r.done).length;
  const queue = useMemo(() => buildQueue(rows, deferred), [rows, deferred]);
  const head = queue.pending[0];
  const headReady = head && ready?.key === head.key && ready.result.kind === "whatsapp" ? ready.result : null;

  // Send to all: while the teacher is busy in WhatsApp, the next copy is made ready (PDF, and its link). A copy whose
  // parent link was taken back ("send again") only gets its PDF made ahead: its link, and with it the server's "send
  // again" mark, are made at the tap, so the mark is never cleared for a link that nobody was sent.
  useEffect(() => {
    if (!head || !head.phone || fileMode || !contacts || busy || ready) return;
    const pf = prefetch.current;
    if (pf && pf.key === head.key && prefetchFresh(pf.at)) return;
    if (failedPrefetch.current === head.key) return;
    pf?.controller.abort();
    const controller = new AbortController();
    const full = !head.resend;
    const promise: Promise<PreparedCopy | void> = full
      ? prepareParentCopy(session, head.sheet, teacherId, head.phone, "whatsapp", controller.signal)
      : stageParentCopy(session, head.sheet, teacherId, head.phone, controller.signal);
    promise.catch(() => { if (prefetch.current?.controller === controller) failedPrefetch.current = head.key; });
    prefetch.current = { key: head.key, full, promise, controller, at: Date.now() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [head?.key, head?.resend, fileMode, contacts, busy, ready]);
  const resendCount = rows.filter(r => r.resend && !r.done).length;

  function markOpened(key: string) {
    opened.add(key);
    setProgress(new Set(opened));
    setReady(null);
  }

  async function prepare(sheet: CheckSheet, phone: string, key: string,
    o: { pre?: (signal: AbortSignal) => Promise<PreparedCopy>; fromQueue?: boolean } = {}) {
    if (active.current) return;
    const controller = new AbortController();
    const chat = fileMode ? undefined : reserveChat();
    setBusy(sheet.id);
    setReady(null);
    setFailure(null);
    const timer = window.setTimeout(() => {
      controller.abort();
      chat?.close();
      active.current = null;
      setBusy(null);
      setFailure({ id: sheet.id, message: "PDF preparation timed out. Check your connection and retry." });
    }, 120_000);
    active.current = { controller, chat, timer };
    try {
      const result = await (o.pre ? o.pre(controller.signal)
        : prepareParentCopy(session, sheet, teacherId, phone, fileMode ? "file" : "whatsapp", controller.signal));
      if (controller.signal.aborted) return;
      if (result.kind === "whatsapp") onResent?.(sheet.id);     // the new link is made: nothing owed any more
      if (result.kind === "whatsapp" && chat?.open(result.href)) {
        markOpened(key);
      } else {
        chat?.close();
        setReady({ key, result });
      }
    } catch (e) {
      chat?.close();
      if (!controller.signal.aborted) {
        setFailure({ id: sheet.id, message: e instanceof Error ? e.message : "Couldn't make this PDF. Please retry." });
        if (o.fromQueue) setDeferred(prev => new Set(prev).add(sheet.id));    // one bad copy never blocks the rest
      }
    } finally {
      clearTimeout(timer);
      if (active.current?.controller === controller) {
        active.current = null;
        setBusy(null);
      }
    }
  }

  /** One tap = one chat, from the teacher's own WhatsApp: the tab is reserved in this very click, and the copy made
   *  ready beforehand (if it is still fresh) opens in it at once. Nothing is sent; the teacher presses Send in WhatsApp. */
  function sendNext() {
    const next = queue.pending[0];
    if (!next || !next.phone || active.current || fileMode) return;
    const phone = next.phone;
    const pf = prefetch.current;
    prefetch.current = null;
    let pre: ((signal: AbortSignal) => Promise<PreparedCopy>) | undefined;
    if (pf && pf.key === next.key && prefetchFresh(pf.at)) {
      // made ahead and fresh: use it; staged only (its PDF is up): the link is made now and finds the file
      pre = pf.full ? () => pf.promise as Promise<PreparedCopy>
        : signal => pf.promise.catch(() => undefined).then(() => prepareParentCopy(session, next.sheet, teacherId, phone, "whatsapp", signal));
    } else {
      pf?.controller.abort();
    }
    failedPrefetch.current = null;
    setBulkStarted(true);
    void prepare(next.sheet, phone, next.key, { pre, fromQueue: true });
  }

  async function shareFile(id: string, key: string, result: Extract<PreparedCopy, { kind: "file" }>) {
    setBusy(id);
    setFailure(null);
    try {
      await navigator.share({ files: [result.file], text: result.text });
      markOpened(key);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setFailure({ id, message: "This device couldn't share the file. Use the WhatsApp link instead." });
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/45" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 z-[301] mx-auto flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white font-halenoir text-gray-900 shadow-xl sm:bottom-auto sm:top-1/2 sm:max-h-[86dvh] sm:-translate-y-1/2 sm:rounded-3xl">
          <header className="space-y-3 border-b border-gray-200 px-4 py-4 sm:px-5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <Dialog.Title className="text-lg font-extrabold">Send to parents</Dialog.Title>
                <p className="truncate text-sm font-semibold text-gray-600">{session.title}</p>
              </div>
              <button aria-label="Refresh parent numbers" disabled={!!busy} onClick={() => setRefresh(n => n + 1)} className="ck-icon-btn h-10 w-10"><RefreshCw size={16} /></button>
              <Dialog.Close aria-label="Close" className="ck-icon-btn h-10 w-10"><X size={18} /></Dialog.Close>
            </div>
            {filesSupported && (
              <div className="flex gap-2">
                {["WhatsApp link", "Share PDF file"].map((label, i) => (
                  <button key={label} disabled={!!busy} aria-pressed={fileMode === !!i}
                    onClick={() => { setFileMode(!!i); setReady(null); setFailure(null); }}
                    className={`ck-btn min-h-10 flex-1 px-2 text-xs ${fileMode === !!i ? "ck-btn-primary" : "ck-btn-secondary"}`}>{label}</button>
                ))}
              </div>
            )}
            <Dialog.Description className="text-xs leading-5 text-gray-600">
              {fileMode ? "Prepare one PDF, then tap Share PDF. Choose WhatsApp and verify the parent’s chat before sending."
                : `WhatsApp opens with the score and checked PDF link. Confirm the chat and press Send there. Anyone with the link can open it for ${LINK_DAYS} days.`}
            </Dialog.Description>
            <label className="ck-input ck-search flex items-center gap-2 px-3">
              <Search size={16} className="shrink-0 text-gray-500" />
              <input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(PAGE_SIZE); }}
                aria-label="Find student" placeholder="Search name or roll no" className="min-h-11 w-full bg-transparent text-base outline-none sm:text-sm" />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-gray-600">
              <span aria-live="polite">{rows.length} checked · {doneCount} {fileMode ? "file shares" : "chats opened"}
                {resendCount > 0 && <span className="text-amber-800"> · {resendCount} to send again</span>}</span>
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-emerald-700" checked={hideOpened}
                onChange={e => { setHideOpened(e.target.checked); setLimit(PAGE_SIZE); }} />{fileMode ? "Hide shared" : "Hide opened"}</label>
            </div>
          </header>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
            {loadError ? (
              <p role="alert" className="py-6 text-center text-sm">Couldn’t load parent numbers. <button className="font-bold underline" onClick={() => setRefresh(n => n + 1)}>Retry</button></p>
            ) : !contacts ? <p role="status" className="py-6 text-center text-sm">Loading parent numbers…</p>
              : visible.length === 0 ? <p className="py-6 text-center text-sm">No students match this filter.</p>
              : <ul className="divide-y divide-gray-100" aria-label="Parents to message">
                {visible.slice(0, limit).map(({ sheet: s, phone, issue, score, typed, key, done, contact, resend }) => {
                  const prepared = ready?.key === key ? ready.result : null;
                  const working = busy === s.id;
                  const action = "ck-btn min-h-11 shrink-0 px-3.5 text-xs sm:min-w-[135px]";
                  const label = `${s.student_name}'s parent`;
                  return (
                    <li key={s.id} className="py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-bold">{s.student_name}</p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-gray-600">
                            {s.roll_no && <span>Roll {s.roll_no}</span>}
                            {score && <strong className="text-gray-900">{score.total}/{score.max} · {score.percent}%</strong>}
                            {phone && <span>{maskParentPhone(phone)}</span>}
                            {done && <span className="inline-flex items-center gap-1 font-bold text-emerald-700"><Check size={13} />{fileMode ? "Shared" : "Opened"}</span>}
                          </p>
                          {contact && contact.name !== s.student_name && <p className="mt-1 text-xs text-amber-800">Parent on file for {contact.name}</p>}
                          {resend && !done && <p className="mt-1 text-xs font-bold text-amber-800">{resend}. The link sent earlier no longer opens.</p>}
                        </div>
                        {!issue && (prepared?.kind === "whatsapp" ?
                          <a href={prepared.href} target={WA_WINDOW} rel="noreferrer" onClick={() => markOpened(key)} className={`${action} ck-btn-success`}>Open WhatsApp</a>
                          : prepared?.kind === "file" ?
                            <button disabled={!!busy} className={`${action} ck-btn-success`} onClick={() => void shareFile(s.id, key, prepared)}>Share PDF</button>
                            : <button className={`${action} ${done ? "ck-btn-secondary" : "ck-btn-success"}`}
                              disabled={!!busy || !phone} aria-label={`${fileMode ? "Prepare PDF for" : "WhatsApp"} ${label}`}
                              onClick={() => phone && void prepare(s, phone, key)}>
                              {working ? <><Loader2 size={15} className="animate-spin" />Preparing…</>
                                : fileMode ? <><FileText size={15} />Prepare PDF</>
                                : <><MessageCircle size={15} />{done ? "Reopen" : resend ? "Send again" : "WhatsApp"}</>}
                            </button>)}
                      </div>
                      {typed && !issue && <input type="tel" inputMode="tel" maxLength={20} autoComplete="off" disabled={!!busy}
                        className="ck-input mt-2" placeholder="Parent mobile (not saved)" aria-label={`Parent mobile for ${s.student_name}`}
                        value={manual[s.id] || ""} onChange={e => { setManual({ ...manual, [s.id]: e.target.value }); setReady(null); }} />}
                      {typed && manual[s.id] && !phone && <p className="mt-1 text-xs text-amber-800">Enter a 10-digit Indian mobile number.</p>}
                      {issue && <p className="mt-1 text-xs text-amber-800">{issue}</p>}
                      {issue && stale?.has(s.id) && issue === staleIssue(s.id, stale, new Set()) && (
                        <button type="button" onClick={() => setSendOld(prev => new Set(prev).add(s.id))}
                          className="mt-1.5 text-xs font-bold text-gray-700 underline">Send it as it is</button>
                      )}
                      {prepared?.kind === "whatsapp" && <p className="mt-1 text-xs text-gray-600">PDF ready. Tap Open WhatsApp to continue.</p>}
                      {failure?.id === s.id && <p role="alert" className="mt-2 text-xs font-medium text-red-700">{failure.message}</p>}
                    </li>
                  );
                })}
              </ul>}
            {contacts && visible.length > limit && <button onClick={() => setLimit(n => n + PAGE_SIZE)} className="ck-btn ck-btn-secondary min-h-11 w-full text-sm">Show more students</button>}
          </div>
          {!fileMode && contacts && !loadError && (
            <footer aria-label="Send to all" className="space-y-2 border-t border-gray-200 px-4 pt-3 sm:px-5"
              style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
              {headReady ? (
                <a href={headReady.href} target={WA_WINDOW} rel="noreferrer" onClick={() => markOpened(head!.key)}
                  className="ck-btn ck-btn-success flex min-h-12 w-full items-center justify-center gap-2 text-sm">
                  <MessageCircle size={16} />Open WhatsApp for {head!.sheet.student_name} →
                </a>
              ) : (
                <button type="button" onClick={sendNext} disabled={!head || !!busy}
                  className="ck-btn ck-btn-success flex min-h-12 w-full items-center justify-center gap-2 text-sm">
                  {busy && head ? <><Loader2 size={16} className="animate-spin" />Preparing…</> : barLabel(queue.pending.length, bulkStarted, head?.sheet.student_name)}
                </button>
              )}
              <p className="text-xs leading-5 text-gray-600">
                One chat opens per tap, from your own WhatsApp. Press Send there each time; nothing is sent by a4ai.
                {" "}Copies whose link was taken back after a change are included.
              </p>
              {failure && rows.some(r => r.sheet.id === failure.id) && deferred.has(failure.id) && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {rows.find(r => r.sheet.id === failure.id)?.sheet.student_name}: {failure.message} It moved to the end of the list.
                </p>
              )}
              {queue.skipped.length > 0 && (
                <details className="text-xs text-amber-900">
                  <summary className="cursor-pointer font-bold">{queue.skipped.length} skipped</summary>
                  <ul className="mt-1 space-y-0.5">
                    {queue.skipped.map(k => <li key={k.id}><strong>{k.name}</strong> — {k.reason}</li>)}
                  </ul>
                </details>
              )}
            </footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
