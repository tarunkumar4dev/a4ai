import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  POLL_MS,
  alertKey,
  attemptSeverity,
  createProctorFeed,
  mergeAlerts,
  parseAlert,
  sortBySeverity,
  type ChannelLike,
  type ProctorAlert,
  type ProctorAttempt,
  type ProctorSnapshot,
} from "./proctorChannel";

const att = (id: string, over: Partial<ProctorAttempt> = {}): ProctorAttempt => ({
  attempt_id: id, student_name: id.toUpperCase(), status: "in_progress", warning_count: 0, device_switches: 0,
  last_event_at: null, counts: {}, ...over,
});
const alert = (id: string, type: string, at: string): ProctorAlert => ({ attempt_id: id, student_name: id.toUpperCase(), type, at });

describe("mergeAlerts", () => {
  it("adds an alert to the right attempt's counts and last_event_at", () => {
    const base = [att("a", { counts: { face_away: 1 }, last_event_at: "2026-12-24T10:00:00Z" })];
    const out = mergeAlerts(base, [alert("a", "face_away", "2026-12-24T10:01:00Z")]);
    expect(out[0].counts.face_away).toBe(2);
    expect(out[0].last_event_at).toBe("2026-12-24T10:01:00Z");
    expect(base[0].counts.face_away).toBe(1);   // input untouched
  });

  it("counts device_switch into device_switches", () => {
    const out = mergeAlerts([att("a")], [alert("a", "device_switch", "2026-12-24T10:00:00Z")]);
    expect(out[0].device_switches).toBe(1);
  });

  it("creates a row for an attempt the snapshot does not have", () => {
    const out = mergeAlerts([], [alert("z", "tab_hidden", "2026-12-24T10:00:00Z")]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ attempt_id: "z", student_name: "Z", counts: { tab_hidden: 1 } });
  });

  it("de-duplicates the same alert delivered twice", () => {
    const a = alert("a", "face_away", "2026-12-24T10:00:00Z");
    const out = mergeAlerts([att("a")], [a, { ...a }]);
    expect(out[0].counts.face_away).toBe(1);
  });

  it("does not count an alert the snapshot already contains (by key, or by last_event_at)", () => {
    const old = alert("a", "face_away", "2026-12-24T10:00:00Z");
    const base = [att("a", { counts: { face_away: 1 }, last_event_at: "2026-12-24T10:00:00Z" })];
    expect(mergeAlerts(base, [old])[0].counts.face_away).toBe(1);
    const base2 = [att("b", { counts: { face_away: 1 } })];
    const keys = new Set([alertKey(alert("b", "face_away", "2026-12-24T09:00:00Z"))]);
    expect(mergeAlerts(base2, [alert("b", "face_away", "2026-12-24T09:00:00Z")], keys)[0].counts.face_away).toBe(1);
  });
});

describe("sortBySeverity", () => {
  it("orders by severity, then recency, then name", () => {
    const rows = [
      att("cam", { counts: { camera_lost: 1 }, last_event_at: "2026-12-24T10:09:00Z" }),
      att("tab", { counts: { tab_hidden: 3 }, last_event_at: "2026-12-24T10:08:00Z" }),
      att("fs", { counts: { fullscreen_exit: 1 }, last_event_at: "2026-12-24T10:07:00Z" }),
      att("dev", { counts: { device_switch: 1 }, last_event_at: "2026-12-24T10:01:00Z" }),
      att("away", { counts: { face_away: 1 }, last_event_at: "2026-12-24T10:02:00Z" }),
      att("faces_old", { counts: { multiple_faces: 1 }, last_event_at: "2026-12-24T10:00:00Z" }),
      att("faces_new", { counts: { multiple_faces: 1, face_away: 4 }, last_event_at: "2026-12-24T10:05:00Z" }),
      att("other", { counts: { something_else: 2 }, last_event_at: "2026-12-24T10:10:00Z" }),
      att("quiet"),
    ];
    expect(sortBySeverity(rows).map((r) => r.attempt_id)).toEqual(
      ["faces_new", "faces_old", "away", "dev", "tab", "fs", "cam", "other", "quiet"],
    );
  });

  it("treats a zero count as no alert", () => {
    expect(attemptSeverity({ counts: { multiple_faces: 0, camera_lost: 1 } })).toBe(4);
  });
});

describe("parseAlert", () => {
  it("accepts a good payload and rejects junk", () => {
    expect(parseAlert({ attempt_id: "a", student_name: "Asha", type: "face_away", at: "2026-12-24T10:00:00Z" })).toMatchObject({ attempt_id: "a" });
    expect(parseAlert(null)).toBeNull();
    expect(parseAlert({ attempt_id: "a", type: "face_away" })).toBeNull();
    expect(parseAlert({ type: "x", at: "y" })).toBeNull();
  });
});

// ── the feed ──

function harness(snapshot: ProctorSnapshot = { attempts: [], events: [] }) {
  let status: ((s: string) => void) | null = null;
  let onAlert: ((m: { payload?: unknown }) => void) | null = null;
  const channel: ChannelLike = {
    on: vi.fn((_t, _f, cb) => { onAlert = cb; return channel; }),
    subscribe: vi.fn((cb) => { status = cb as (s: string) => void; return channel; }),
  };
  const supabase = { channel: vi.fn(() => channel), removeChannel: vi.fn() };
  const fetchSnapshot = vi.fn(async (_id: string, _since?: string) => snapshot);
  let visible = true;
  let visCb: (() => void) | null = null;
  const offVis = vi.fn();
  const feed = createProctorFeed("c1", {
    supabase,
    fetchSnapshot,
    isVisible: () => visible,
    onVisibilityChange: (cb) => { visCb = cb; return offVis; },
  });
  return {
    feed, supabase, channel, fetchSnapshot, offVis,
    socket: (s: string) => status?.(s),
    send: (p: unknown) => onAlert?.({ payload: p }),
    setVisible: (v: boolean) => { visible = v; visCb?.(); },
  };
}

describe("createProctorFeed", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("subscribes a private channel to 'alert' and reads REST once on open", async () => {
    const h = harness({ attempts: [att("a", { counts: { face_away: 1 }, last_event_at: "2026-12-24T10:00:00Z" })], events: [] });
    h.feed.start();
    expect(h.supabase.channel).toHaveBeenCalledWith("contest-proctor:c1", { config: { private: true } });
    expect((h.channel.on as any).mock.calls[0].slice(0, 2)).toEqual(["broadcast", { event: "alert" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(1);
    expect(h.fetchSnapshot.mock.calls[0][1]).toBeUndefined();
    expect(h.feed.getState().loaded).toBe(true);
    expect(h.feed.getState().attempts[0].counts.face_away).toBe(1);
  });

  it("merges a live alert into the summary and de-duplicates a replay", async () => {
    const h = harness({ attempts: [att("a", { counts: { face_away: 1 }, last_event_at: "2026-12-24T10:00:00Z" })] });
    h.feed.start();
    await vi.advanceTimersByTimeAsync(0);
    h.socket("SUBSCRIBED");
    const a = { attempt_id: "a", student_name: "A", type: "multiple_faces", at: "2026-12-24T10:02:00Z" };
    h.send(a);
    h.send(a);
    h.send({ nonsense: true });
    const s = h.feed.getState();
    expect(s.attempts[0].counts).toEqual({ face_away: 1, multiple_faces: 1 });
    expect(s.mode).toBe("live");
  });

  it("does not double count an alert that a later REST read also contains", async () => {
    const snaps: ProctorSnapshot[] = [
      { attempts: [att("a")] },
      { attempts: [att("a", { counts: { face_away: 1 }, last_event_at: "2026-12-24T10:02:00Z" })], events: [{ attempt_id: "a", type: "face_away", at: "2026-12-24T10:02:00Z" }] },
    ];
    const h = harness();
    h.fetchSnapshot.mockImplementation(async () => snaps.shift() as ProctorSnapshot);
    h.feed.start();
    await vi.advanceTimersByTimeAsync(0);
    h.send({ attempt_id: "a", student_name: "A", type: "face_away", at: "2026-12-24T10:02:00Z" });
    expect(h.feed.getState().attempts[0].counts.face_away).toBe(1);
    await h.feed.refresh();
    expect(h.feed.getState().attempts[0].counts.face_away).toBe(1);
  });

  it("does not poll while the socket is up", async () => {
    const h = harness();
    h.feed.start();
    h.socket("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(1);
  });

  it("polls every 30 s while the socket is down and the page is visible", async () => {
    const h = harness();
    h.feed.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(3);
    expect(h.feed.getState().mode).toBe("polling");
  });

  it("stops polling while hidden, and catches up once when shown again", async () => {
    const h = harness();
    h.feed.start();
    await vi.advanceTimersByTimeAsync(0);
    h.setVisible(false);
    expect(h.feed.getState().mode).toBe("paused");
    await vi.advanceTimersByTimeAsync(POLL_MS * 4);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(1);
    h.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(3);
  });

  it("stops polling when the socket comes up, and reads once to fill the gap", async () => {
    const h = harness();
    h.feed.start();
    await vi.advanceTimersByTimeAsync(0);
    h.socket("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(2);
    h.socket("CLOSED");
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(3);
  });

  it("unsubscribes on stop: channel removed, timer and visibility listener gone, later alerts ignored", async () => {
    const h = harness();
    h.feed.start();
    await vi.advanceTimersByTimeAsync(0);
    const before = h.feed.getState();
    h.feed.stop();
    expect(h.supabase.removeChannel).toHaveBeenCalledWith(h.channel);
    expect(h.offVis).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(h.fetchSnapshot).toHaveBeenCalledTimes(1);
    h.send({ attempt_id: "a", type: "face_away", at: "2026-12-24T10:00:00Z" });
    expect(h.feed.getState().attempts).toEqual(before.attempts);
    h.feed.stop();   // second stop is harmless
    expect(h.supabase.removeChannel).toHaveBeenCalledTimes(1);
  });

  it("keeps the last data and reports the error when a read fails", async () => {
    const h = harness({ attempts: [att("a", { counts: { face_away: 1 }, last_event_at: "2026-12-24T10:00:00Z" })] });
    h.feed.start();
    await vi.advanceTimersByTimeAsync(0);
    h.fetchSnapshot.mockRejectedValueOnce(new Error("boom"));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    const s = h.feed.getState();
    expect(s.error).toBe("boom");
    expect(s.attempts).toHaveLength(1);
  });
});
