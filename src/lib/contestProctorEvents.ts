// Contest mode: sends the student's proctor events (tab hidden, face away, ...) to the backend.
// No polling: a timer exists only while the queue holds something. Alert types go out at once, the rest in a batch
// within 5 s. At most 20 events per request. 429 backs off (Retry-After); 409 SESSION_REPLACED stops everything.
import { getBackendApiBase } from "@/lib/apiBase";
import { getAuthHeaders } from "@/lib/contestApi";

export const PROCTOR_EVENT_TYPES = [
  "tab_hidden", "window_blur", "fullscreen_exit", "camera_lost", "face_away", "face_back",
  "multiple_faces", "face_check_unavailable", "paste_blocked", "copy_blocked", "print_attempt",
] as const;
export type ProctorEventType = (typeof PROCTOR_EVENT_TYPES)[number];

/** these go out immediately instead of waiting for the 5 s batch */
export const ALERT_EVENT_TYPES: readonly ProctorEventType[] = ["face_away", "multiple_faces", "tab_hidden", "fullscreen_exit", "camera_lost"];

export interface ProctorEvent {
  type: ProctorEventType;
  /** epoch milliseconds on the student's device (an ISO string is read too); sent to the server as an ISO string */
  at: number | string;
  detail?: Record<string, unknown> | string;
}

/** the server keeps at most this many characters of detail (more is a 422) */
export const MAX_DETAIL_CHARS = 200;

/** The wire form of one event: `at` an ISO-8601 string, `detail` a string (objects as JSON, capped) or absent. */
export function toWireEvent(e: ProctorEvent): { type: string; at: string; detail?: string } {
  const raw = typeof e.at === "string" ? Date.parse(e.at) : e.at;
  const ms = typeof raw === "number" && isFinite(raw) ? raw : Date.now();
  const out: { type: string; at: string; detail?: string } = { type: e.type, at: new Date(ms).toISOString() };
  if (e.detail !== undefined && e.detail !== null) {
    let d: string;
    if (typeof e.detail === "string") d = e.detail;
    else { try { d = JSON.stringify(e.detail); } catch { d = ""; } }
    if (d) out.detail = d.slice(0, MAX_DETAIL_CHARS);
  }
  return out;
}

export const FLUSH_INTERVAL_MS = 5000;
export const MAX_EVENTS_PER_CALL = 20;
const MAX_QUEUE = 500;          // a long outage must not grow memory without bound: the oldest events go first
const DEFAULT_BACKOFF_MS = 10000;
const MAX_BACKOFF_MS = 60000;

export interface ProctorReporterOptions {
  contestId: string;
  attemptId: string;
  sessionToken: string;
  /** another device took over this attempt (409 SESSION_REPLACED): the reporter has already stopped */
  onReplaced: () => void;
}

export interface ProctorReporter {
  report(event: ProctorEvent): void;
  /** send what is queued now (one request per 20 events) */
  flush(): Promise<void>;
  /** stop for good: no timer, no listener, queue dropped */
  stop(): void;
  readonly stopped: boolean;
  /** batches the server refused for good (4xx other than 409 / 429): they are not retried, but they are counted */
  readonly droppedBatches: number;
}

const ALLOWED = new Set<string>(PROCTOR_EVENT_TYPES);
const ALERTS = new Set<string>(ALERT_EVENT_TYPES);

/** Retry-After as milliseconds: seconds ("7") or an HTTP date; clamped to 1..60 s; default 10 s. */
export function retryAfterMs(header: string | null | undefined, now = Date.now()): number {
  if (!header) return DEFAULT_BACKOFF_MS;
  const t = header.trim();
  let ms: number;
  if (/^\d+(\.\d+)?$/.test(t)) ms = Number(t) * 1000;
  else {
    const d = Date.parse(t);
    if (isNaN(d)) return DEFAULT_BACKOFF_MS;
    ms = d - now;
  }
  return Math.min(MAX_BACKOFF_MS, Math.max(1000, ms));
}

export function createProctorReporter(opts: ProctorReporterOptions): ProctorReporter {
  const { contestId, attemptId, sessionToken, onReplaced } = opts;
  let queue: ProctorEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let sending = false;
  let blockedUntil = 0;   // set by a 429: nothing is sent before this time
  let dropped = 0;
  let warned = false;

  const url = () => `${getBackendApiBase()}/v1/contests/${encodeURIComponent(contestId)}/attempts/${encodeURIComponent(attemptId)}/events`;

  function clearTimer() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
  }

  /** one timer at most, and only while there is something to send */
  function schedule(delayMs: number) {
    if (stopped || queue.length === 0) return;
    const wait = Math.max(delayMs, blockedUntil - Date.now());
    if (timer !== null) return;
    timer = setTimeout(() => { timer = null; void flush(); }, wait);
  }

  function stop() {
    stopped = true;
    clearTimer();
    queue = [];
    if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide);
  }

  /** Is this a 409 SESSION_REPLACED? (code at the top level or inside detail) */
  async function isReplaced(res: Response): Promise<boolean> {
    const body = await res.json().catch(() => null);
    const code = body?.code ?? (body?.detail && typeof body.detail === "object" ? body.detail.code : null);
    return code === "SESSION_REPLACED";
  }

  async function sendOne(keepalive: boolean): Promise<"ok" | "retry" | "stopped"> {
    const batch = queue.splice(0, MAX_EVENTS_PER_CALL);
    const requeue = () => { queue = [...batch, ...queue].slice(-MAX_QUEUE); };
    try {
      const headers = await getAuthHeaders();
      if (stopped) return "stopped";
      const res = await fetch(url(), {
        method: "POST",
        headers,
        body: JSON.stringify({ session_token: sessionToken, events: batch.map(toWireEvent) }),
        keepalive,
      });
      if (stopped) return "stopped";
      if (res.ok) return "ok";
      if (res.status === 429) {
        blockedUntil = Date.now() + retryAfterMs(res.headers.get("Retry-After"));
        requeue();
        return "retry";
      }
      if (res.status === 409 && (await isReplaced(res))) {
        stop();
        onReplaced();
        return "stopped";
      }
      if (res.status >= 500) { requeue(); return "retry"; }
      // another 4xx (404, 422 ...): the server refuses these events, retrying cannot help. Counted, and said once.
      dropped += 1;
      if (!warned) {
        warned = true;
        const body = await res.clone().json().catch(() => null);
        const first = Array.isArray(body?.detail) ? (body.detail[0]?.msg ?? JSON.stringify(body.detail[0])) : (body?.detail ?? body?.code ?? "");
        console.warn(`[proctor] events rejected (${res.status}): ${typeof first === "string" ? first : JSON.stringify(first)}`);
      }
      return "ok";
    } catch {
      if (stopped) return "stopped";
      requeue();   // offline / network error: keep them for the next round
      return "retry";
    }
  }

  async function flushInner(keepalive: boolean) {
    // pagehide (keepalive) goes even while a normal send is in flight: events are taken off the queue synchronously,
    // so the two never send the same event
    if (stopped || (sending && !keepalive)) return;
    if (Date.now() < blockedUntil) { if (!keepalive) schedule(0); return; }
    if (!keepalive) sending = true;
    try {
      while (!stopped && queue.length > 0) {
        const r = await sendOne(keepalive);
        if (r === "stopped") return;
        if (r === "retry") { if (!keepalive) schedule(FLUSH_INTERVAL_MS); return; }
      }
    } finally {
      if (!keepalive) sending = false;
    }
  }

  function flush(): Promise<void> {
    clearTimer();
    return flushInner(false);
  }

  function onPageHide() {
    if (stopped || queue.length === 0) return;
    clearTimer();
    void flushInner(true);   // keepalive: the browser finishes the request after the page is gone
  }

  function report(event: ProctorEvent) {
    if (stopped || !event || !ALLOWED.has(event.type)) return;
    queue.push(event);
    if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
    if (ALERTS.has(event.type)) {
      clearTimer();
      void flushInner(false);
    } else {
      schedule(FLUSH_INTERVAL_MS);
    }
  }

  if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide);

  return { report, flush, stop, get stopped() { return stopped; }, get droppedBatches() { return dropped; } };
}
