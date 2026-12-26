// src/lib/proctorChannel.ts — the teacher's live proctor feed for one contest.
//
// Two sources, merged into one list of attempts:
//   1. Realtime private broadcast, topic "contest-proctor:{contest_id}", event "alert"
//      payload {attempt_id, student_name, type, at}   (only the contest's teacher can receive it)
//   2. REST GET /api/v1/contests/{contest_id}/proctor?since=ISO  ->  {attempts:[...], events:[...]}
//
// REST is read once when the feed opens (the FULL snapshot: per-attempt counts + events). After that, ONLY while the
// page is visible AND the socket is down (a socket that is up needs no polling; a hidden page needs no work):
//   every 3 s   events only (GET ...?counts=false): small; the new events are merged into what is on screen
//   every 30 s  the full snapshot again (the per-attempt counts are big at 3,000 students: ~0.7 MB; the server caches them)
// When the socket comes back, or the page becomes visible again while the socket is down, it reads the full snapshot once
// to fill the gap. A response with counts_included:false never replaces the attempts table; an older backend that ignores
// the parameter sends the full response, which replaces the state as before.
//
// Many teacher tabs must not hit the server together while the students are starting (the start burst):
//   - the 30 s snapshot of a tab is shifted by a random 0-10 s, chosen ONCE per session, so tabs do not line up;
//   - when the contest started less than 60 s ago, the FIRST snapshot waits a random 0-30 s and only events are read
//     meanwhile (state.countsLoading tells the panel to say so); a tab opened later is not held;
//   - "Refresh" always reads the full snapshot at once (one tab, not a herd).
// Alerts are signals for the teacher to review, not proof of anything: this file only counts them.
//
// Everything outside the logic (supabase, fetch, timers, page visibility) is injected, so the tests need no browser.

export interface ProctorAlert {
  attempt_id: string;
  student_name?: string | null;
  type: string;
  at: string;
}

export interface ProctorAttempt {
  attempt_id: string;
  student_name: string | null;
  status: string;
  warning_count: number;
  device_switches: number;
  last_event_at: string | null;
  counts: Record<string, number>;
}

export interface ProctorSnapshot {
  attempts: ProctorAttempt[];
  events?: Array<{ attempt_id: string; student_name?: string | null; type: string; at?: string; created_at?: string; detail?: unknown }>;
  /** false: events only, `attempts` is empty and must NOT replace the table. Absent or true: the full snapshot. */
  counts_included?: boolean;
}

export interface SnapshotOptions {
  /** false: events only (no per-attempt counts) */
  counts?: boolean;
}

/** live: socket up. polling: socket down, page visible. paused: socket down, page hidden. */
export type ProctorMode = "live" | "polling" | "paused";

export interface ProctorFeedState {
  attempts: ProctorAttempt[];
  mode: ProctorMode;
  /** the first read has finished (ok or not) */
  loaded: boolean;
  /** the last read failed; cleared by the next good read */
  error: string | null;
  /** the first full snapshot is being held back (start burst): the rows come from events only for now */
  countsLoading: boolean;
}

export const POLL_MS = 30_000;          // the full snapshot
export const EVENTS_POLL_MS = 3_000;    // events only
export const FULL_JITTER_MS = 10_000;   // each tab shifts its 30 s snapshot by 0..this, once per session
export const HOLD_WINDOW_MS = 60_000;   // a contest that started less than this ago is in its start burst ...
export const HOLD_MAX_MS = 30_000;      // ... and its first snapshot waits 0..this
const MAX_LIVE_ALERTS = 500;

// ── severity ──────────────────────────────────────────────

/** Lower = look at it first. */
const SEVERITY: Record<string, number> = {
  multiple_faces: 0,
  face_away: 1,
  device_switch: 2,
  tab_hidden: 3,
  fullscreen_exit: 3,
  camera_lost: 4,
};
const OTHER_SEVERITY = 5;

export function severityOf(type: string): number {
  return SEVERITY[type] ?? OTHER_SEVERITY;
}

/** Most severe type this attempt has at least one alert of (OTHER_SEVERITY + 1 = none). */
export function attemptSeverity(a: Pick<ProctorAttempt, "counts">): number {
  let best = OTHER_SEVERITY + 1;
  for (const [type, n] of Object.entries(a.counts || {})) {
    if (n > 0) best = Math.min(best, severityOf(type));
  }
  return best;
}

function ts(iso: string | null | undefined): number {
  if (!iso) return NaN;
  return Date.parse(iso);
}

/** Severity first, then the most recent alert first, then name. Does not change the input array. */
export function sortBySeverity(attempts: ProctorAttempt[]): ProctorAttempt[] {
  return [...attempts].sort((a, b) => {
    const s = attemptSeverity(a) - attemptSeverity(b);
    if (s) return s;
    const ta = ts(a.last_event_at), tb = ts(b.last_event_at);
    const na = Number.isNaN(ta), nb = Number.isNaN(tb);
    if (na !== nb) return na ? 1 : -1;
    if (!na && ta !== tb) return tb - ta;
    return (a.student_name || "").localeCompare(b.student_name || "");
  });
}

// ── merge (pure) ──────────────────────────────────────────

export function alertKey(a: { attempt_id: string; type: string; at?: string }): string {
  return `${a.attempt_id}|${a.type}|${a.at ?? ""}`;
}

export function parseAlert(raw: unknown): ProctorAlert | null {
  const p = raw as Partial<ProctorAlert> | null | undefined;
  if (!p || typeof p.attempt_id !== "string" || !p.attempt_id) return null;
  if (typeof p.type !== "string" || !p.type) return null;
  if (typeof p.at !== "string" || !p.at) return null;
  return { attempt_id: p.attempt_id, student_name: typeof p.student_name === "string" ? p.student_name : null, type: p.type, at: p.at };
}

function cloneAttempt(a: ProctorAttempt): ProctorAttempt {
  return { ...a, counts: { ...(a.counts || {}) } };
}

/**
 * The summary the screen shows: the last REST snapshot plus the live alerts it does not already contain.
 * An alert is already in the snapshot when its key is among the snapshot's events, or when it is not newer than
 * that attempt's last_event_at there (the snapshot counts everything up to that time).
 */
export function mergeAlerts(
  base: ProctorAttempt[],
  alerts: ProctorAlert[],
  snapshotKeys: ReadonlySet<string> = new Set(),
): ProctorAttempt[] {
  const rows = new Map<string, ProctorAttempt>();
  const baseLast = new Map<string, number>();
  for (const a of base) {
    rows.set(a.attempt_id, cloneAttempt(a));
    baseLast.set(a.attempt_id, ts(a.last_event_at));
  }
  const applied = new Set<string>();
  for (const al of alerts) {
    const key = alertKey(al);
    if (applied.has(key) || snapshotKeys.has(key)) continue;
    const covered = baseLast.get(al.attempt_id);
    if (covered !== undefined && !Number.isNaN(covered) && ts(al.at) <= covered) continue;
    applied.add(key);
    let row = rows.get(al.attempt_id);
    if (!row) {
      row = { attempt_id: al.attempt_id, student_name: al.student_name ?? null, status: "in_progress", warning_count: 0, device_switches: 0, last_event_at: null, counts: {} };
      rows.set(al.attempt_id, row);
    }
    if (!row.student_name && al.student_name) row.student_name = al.student_name;
    row.counts[al.type] = (row.counts[al.type] || 0) + 1;
    if (al.type === "device_switch") row.device_switches += 1;
    const t = ts(al.at), cur = ts(row.last_event_at);
    if (!Number.isNaN(t) && (Number.isNaN(cur) || t > cur)) row.last_event_at = al.at;
  }
  return [...rows.values()];
}

// ── the feed ──────────────────────────────────────────────

/** The part of the supabase channel the feed uses. */
export interface ChannelLike {
  on(type: "broadcast", filter: { event: string }, cb: (msg: { payload?: unknown }) => void): ChannelLike;
  subscribe(cb?: (status: string, err?: unknown) => void): unknown;
}
export interface SupabaseLike {
  channel(name: string, opts?: { config?: { private?: boolean } }): ChannelLike;
  removeChannel(channel: ChannelLike): unknown;
}

export interface ProctorFeedDeps {
  supabase: SupabaseLike;
  /** GET /proctor. `since` is the newest event time already seen (undefined on the first read). */
  fetchSnapshot: (contestId: string, since?: string, opts?: SnapshotOptions) => Promise<ProctorSnapshot>;
  isVisible: () => boolean;
  /** calls cb when the page is shown or hidden; returns the unsubscribe */
  onVisibilityChange: (cb: () => void) => () => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
  pollMs?: number;
  eventsPollMs?: number;
  /** when the contest opened (ms epoch): within HOLD_WINDOW_MS of it the first full snapshot is held back */
  contestStartedAt?: number | null;
  /** tests: 0..1 random numbers (the 30 s offset is drawn first, then the hold) and the clock */
  random?: () => number;
  now?: () => number;
}

export interface ProctorFeed {
  start(): void;
  /** unsubscribes the channel, stops the timer and the visibility listener; further events are ignored */
  stop(): void;
  getState(): ProctorFeedState;
  subscribe(listener: (s: ProctorFeedState) => void): () => void;
  /** read REST now (the panel's "Refresh"): the full snapshot */
  refresh(): Promise<void>;
}

export function createProctorFeed(contestId: string, deps: ProctorFeedDeps): ProctorFeed {
  const setIv = deps.setInterval ?? ((fn, ms) => globalThis.setInterval(fn, ms));
  const clearIv = deps.clearInterval ?? ((id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>));
  const pollMs = deps.pollMs ?? POLL_MS;
  const eventsPollMs = deps.eventsPollMs ?? EVENTS_POLL_MS;
  const random = deps.random ?? Math.random;
  const nowMs = deps.now ?? (() => Date.now());
  const fullOffsetMs = Math.floor(random() * FULL_JITTER_MS);   // once per session: this tab's place in the 30 s round
  const holdMs = Math.floor(random() * HOLD_MAX_MS);            // used only in a start burst

  let started = false;
  let stopped = false;
  let socketUp = false;
  let timer: unknown = null;       // events only, every 3 s
  let fullTimer: unknown = null;   // the full snapshot, every 30 s (after the first, which is 30 s + this tab's offset in)
  let fullFirstTimer: ReturnType<typeof setTimeout> | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;     // start burst: the first full snapshot is waiting
  let countsPending = false;                                      // ... and no full snapshot has been applied yet
  let channel: ChannelLike | null = null;
  let offVisibility: (() => void) | null = null;
  let inFlight: Promise<void> | null = null;
  let inFlightFull = true;
  let pendingFull: Promise<void> | null = null;   // a full read asked for while an events-only one was running

  let base: ProctorAttempt[] = [];
  let snapshotKeys = new Set<string>();
  let live: ProctorAlert[] = [];
  let since: string | undefined;
  let loaded = false;
  let error: string | null = null;

  const listeners = new Set<(s: ProctorFeedState) => void>();
  let cached: ProctorFeedState | null = null;

  const mode = (): ProctorMode => (socketUp ? "live" : deps.isVisible() ? "polling" : "paused");

  function compute(): ProctorFeedState {
    return { attempts: sortBySeverity(mergeAlerts(base, live, snapshotKeys)), mode: mode(), loaded, error, countsLoading: countsPending };
  }
  function emit() {
    cached = compute();
    listeners.forEach((l) => l(cached as ProctorFeedState));
  }

  /** the timer runs iff the feed is open AND the page is visible AND the socket is down */
  function syncTimer() {
    const want = started && !stopped && !socketUp && deps.isVisible();
    if (want && timer === null) {
      timer = setIv(() => { void refresh(false); }, eventsPollMs);
      fullFirstTimer = setTimeout(() => {
        fullFirstTimer = null;
        void refresh(true);
        fullTimer = setIv(() => { void refresh(true); }, pollMs);
      }, pollMs + fullOffsetMs);
    }
    if (!want && timer !== null) clearPolling();
  }

  function clearPolling() {
    if (timer !== null) clearIv(timer);
    if (fullTimer !== null) clearIv(fullTimer);
    if (fullFirstTimer !== null) clearTimeout(fullFirstTimer);
    timer = null; fullTimer = null; fullFirstTimer = null;
  }
  function cancelHold() {
    if (holdTimer !== null) { clearTimeout(holdTimer); holdTimer = null; }
  }

  function applyFull(snap: ProctorSnapshot) {
    countsPending = false;   // the counts are here: nothing to wait for any more
    cancelHold();
    base = (snap.attempts || []).map(cloneAttempt);
    for (const e of snap.events || []) {
      const at = e.at ?? e.created_at;
      snapshotKeys.add(alertKey({ attempt_id: e.attempt_id, type: e.type, at }));
      if (at && (!since || ts(at) > ts(since))) since = at;
    }
    for (const a of base) if (a.last_event_at && (!since || ts(a.last_event_at) > ts(since))) since = a.last_event_at;
    // live alerts the snapshot now contains are dropped; the rest stay on top of it
    live = live.filter((al) => {
      if (snapshotKeys.has(alertKey(al))) return false;
      const row = base.find((b) => b.attempt_id === al.attempt_id);
      return !(row && ts(al.at) <= ts(row.last_event_at));
    });
  }

  /** events only: the table on screen stays; the new events are counted on top of it (like live alerts) */
  function applyEvents(snap: ProctorSnapshot) {
    for (const e of snap.events || []) {
      const at = e.at ?? e.created_at;
      const al = parseAlert({ attempt_id: e.attempt_id, student_name: e.student_name, type: e.type, at });
      if (!al) continue;
      const key = alertKey(al);
      if (!snapshotKeys.has(key) && !live.some((x) => alertKey(x) === key)) live.push(al);
      if (at && (!since || ts(at) > ts(since))) since = at;
    }
    if (live.length > MAX_LIVE_ALERTS) live = live.slice(-MAX_LIVE_ALERTS);
  }

  /** full = the whole snapshot (first read, every 30 s, "Refresh", catch-up); otherwise events only */
  function refresh(full = true): Promise<void> {
    if (stopped) return Promise.resolve();
    if (inFlight) {
      if (full && !inFlightFull) {
        // an events-only read is running and a full one was asked for: it goes right after (the full one is never lost)
        if (!pendingFull) pendingFull = inFlight.then(() => { pendingFull = null; return refresh(true); });
        return pendingFull;
      }
      return inFlight;
    }
    inFlightFull = full;
    inFlight = (async () => {
      try {
        const snap = await (full ? deps.fetchSnapshot(contestId, since) : deps.fetchSnapshot(contestId, since, { counts: false }));
        if (stopped) return;
        // counts_included:false = events only. Absent / true (also an older backend that ignores the parameter) = full.
        if (snap.counts_included === false) applyEvents(snap);
        else applyFull(snap);
        error = null;
      } catch (e) {
        if (stopped) return;
        error = (e as Error)?.message || "Could not load";
      } finally {
        inFlight = null;
        loaded = true;
        if (!stopped) emit();
      }
    })();
    return inFlight;
  }

  function onAlert(msg: { payload?: unknown }) {
    if (stopped) return;
    const al = parseAlert(msg?.payload);
    if (!al) return;
    const key = alertKey(al);
    if (snapshotKeys.has(key) || live.some((x) => alertKey(x) === key)) return;
    live.push(al);
    if (live.length > MAX_LIVE_ALERTS) live = live.slice(-MAX_LIVE_ALERTS);
    emit();
  }

  function onStatus(status: string) {
    if (stopped) return;
    const wasUp = socketUp;
    socketUp = status === "SUBSCRIBED";
    syncTimer();
    // alerts sent while the socket was down are not replayed: read once to fill the gap
    if (socketUp && !wasUp && loaded) void refresh(holdTimer === null);   // (in a start burst: events only, the held snapshot is coming)
    emit();
  }

  function onVisibility() {
    if (stopped) return;
    syncTimer();
    if (deps.isVisible() && !socketUp) void refresh(holdTimer === null);   // catch up at once, then the timer carries on
    emit();
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      offVisibility = deps.onVisibilityChange(onVisibility);
      channel = deps.supabase.channel(`contest-proctor:${contestId}`, { config: { private: true } });
      channel.on("broadcast", { event: "alert" }, onAlert);
      channel.subscribe((status) => onStatus(status));
      syncTimer();
      const age = deps.contestStartedAt != null ? nowMs() - deps.contestStartedAt : Infinity;
      if (age >= 0 && age < HOLD_WINDOW_MS) {
        // the students are starting right now: no full snapshot yet, only events (rows appear from them)
        countsPending = true;
        holdTimer = setTimeout(() => { holdTimer = null; void refresh(true); }, holdMs);
        void refresh(false);
      } else {
        void refresh();
      }
      emit();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearPolling();
      cancelHold();
      if (offVisibility) { offVisibility(); offVisibility = null; }
      if (channel) { try { void deps.supabase.removeChannel(channel); } catch { /* already gone */ } channel = null; }
      listeners.clear();
    },
    getState() {
      return cached ?? compute();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh: () => { cancelHold(); return refresh(true); },   // always at once, even in a start burst
  };
}

// ── defaults wired to the app (the panel uses these) ──────

/** GET /api/v1/contests/{id}/proctor[?since=ISO] with the teacher's token. */
export async function fetchProctorSnapshot(contestId: string, since?: string, opts?: SnapshotOptions): Promise<ProctorSnapshot> {
  const [{ getBackendApiBase }, { getAuthHeaders }] = await Promise.all([import("@/lib/apiBase"), import("@/lib/contestApi")]);
  const q: string[] = [];
  if (since) q.push(`since=${encodeURIComponent(since)}`);
  if (opts?.counts === false) q.push("counts=false");   // events only; the default (true) is the full snapshot
  const qs = q.length ? `?${q.join("&")}` : "";
  const res = await fetch(`${getBackendApiBase()}/v1/contests/${encodeURIComponent(contestId)}/proctor${qs}`, {
    headers: await getAuthHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(res.status === 403 ? "Only this contest's teacher can see this." : "Could not load the live view.");
  return res.json();
}

export async function createAppProctorFeed(contestId: string, opts: { contestStartedAt?: number | null } = {}): Promise<ProctorFeed> {
  const { supabase } = await import("@/lib/supabaseClient");
  return createProctorFeed(contestId, {
    contestStartedAt: opts.contestStartedAt ?? null,
    supabase: supabase as unknown as SupabaseLike,
    fetchSnapshot: fetchProctorSnapshot,
    isVisible: () => typeof document === "undefined" || document.visibilityState === "visible",
    onVisibilityChange: (cb) => {
      document.addEventListener("visibilitychange", cb);
      return () => document.removeEventListener("visibilitychange", cb);
    },
  });
}
