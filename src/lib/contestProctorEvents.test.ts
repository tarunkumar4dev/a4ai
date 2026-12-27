import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/contestApi", () => ({ getAuthHeaders: async () => ({ "Content-Type": "application/json", Authorization: "Bearer t" }) }));

import { getBackendApiBase } from "@/lib/apiBase";
import { createProctorReporter, retryAfterMs, toWireEvent, type ProctorEvent } from "./contestProctorEvents";

const URL_EXPECTED = () => `${getBackendApiBase()}/v1/contests/c1/attempts/a1/events`;
const iso = (ms: number) => new Date(ms).toISOString();
const wire = (e: ProctorEvent) => toWireEvent(e);
const ev = (type: ProctorEvent["type"], at = 1): ProctorEvent => ({ type, at });
const json = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

let fetchMock: ReturnType<typeof vi.fn>;
const bodyOf = (i: number) => JSON.parse(fetchMock.mock.calls[i][1].body);

function make(onReplaced = vi.fn()) {
  return { onReplaced, r: createProctorReporter({ contestId: "c1", attemptId: "a1", sessionToken: "tok", onReplaced }) };
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn(async () => json(200, { ok: true }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("proctor reporter: batching", () => {
  it("sends nothing while the queue is empty, however long we wait (no polling)", async () => {
    const { r } = make();
    await vi.advanceTimersByTimeAsync(60000);
    await r.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    r.stop();
  });

  it("a quiet event waits for the 5 s flush and goes in one batch with the others", async () => {
    const { r } = make();
    r.report(ev("window_blur", 1));
    r.report(ev("paste_blocked", 2));
    await vi.advanceTimersByTimeAsync(4900);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(URL_EXPECTED());
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer t");
    expect(bodyOf(0)).toEqual({ session_token: "tok", events: [wire(ev("window_blur", 1)), wire(ev("paste_blocked", 2))] });
    // queue is empty again: the timer is gone
    expect(vi.getTimerCount()).toBe(0);
    r.stop();
  });

  it("sends at most 20 events per call", async () => {
    const { r } = make();
    for (let i = 0; i < 45; i++) r.report(ev("window_blur", i));
    await vi.advanceTimersByTimeAsync(5100);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect([0, 1, 2].map((i) => bodyOf(i).events.length)).toEqual([20, 20, 5]);
    expect(bodyOf(0).events[0].at).toBe(iso(0));
    expect(bodyOf(2).events[4].at).toBe(iso(44));
    r.stop();
  });

  it("drops event types the backend does not know", async () => {
    const { r } = make();
    r.report({ type: "screenshot" as any, at: 1 });
    await vi.advanceTimersByTimeAsync(6000);
    expect(fetchMock).not.toHaveBeenCalled();
    r.stop();
  });
});

describe("proctor reporter: alerts", () => {
  it.each(["face_away", "multiple_faces", "tab_hidden", "fullscreen_exit", "camera_lost"] as const)("%s is sent at once", async (type) => {
    const { r } = make();
    r.report(ev(type));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyOf(0).events).toEqual([wire(ev(type))]);
    r.stop();
  });

  it("an alert takes the waiting quiet events with it", async () => {
    const { r } = make();
    r.report(ev("copy_blocked", 1));
    r.report(ev("tab_hidden", 2));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyOf(0).events.map((e: ProctorEvent) => e.type)).toEqual(["copy_blocked", "tab_hidden"]);
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    r.stop();
  });

  it("pagehide sends what is queued with keepalive", async () => {
    const { r } = make();
    r.report(ev("print_attempt"));
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].keepalive).toBe(true);
    r.stop();
  });

  it("normal sends are not keepalive", async () => {
    const { r } = make();
    r.report(ev("face_away"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock.mock.calls[0][1].keepalive).toBe(false);
    r.stop();
  });
});

describe("proctor reporter: 429 backoff", () => {
  it("waits for Retry-After, then resends the same events", async () => {
    fetchMock.mockResolvedValueOnce(json(429, { detail: "slow down" }, { "Retry-After": "20" }));
    const { r } = make();
    r.report(ev("face_away", 7));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // a new alert during the backoff does not hit the server
    r.report(ev("camera_lost", 8));
    await vi.advanceTimersByTimeAsync(19000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodyOf(1).events.map((e: ProctorEvent) => e.at)).toEqual([iso(7), iso(8)]);
    r.stop();
  });

  it("reads Retry-After as seconds or a date, within 1..60 s", () => {
    expect(retryAfterMs("7")).toBe(7000);
    expect(retryAfterMs("0")).toBe(1000);
    expect(retryAfterMs("9999")).toBe(60000);
    expect(retryAfterMs(null)).toBe(10000);
    expect(retryAfterMs("garbage")).toBe(10000);
    const now = Date.parse("2026-12-24T10:00:00Z");
    expect(retryAfterMs("Thu, 24 Dec 2026 10:00:12 GMT", now)).toBe(12000);
  });

  it("a server error keeps the events for the next round", async () => {
    fetchMock.mockResolvedValueOnce(json(503));
    const { r } = make();
    r.report(ev("tab_hidden", 3));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5100);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodyOf(1).events).toEqual([wire(ev("tab_hidden", 3))]);
    r.stop();
  });
});

describe("proctor reporter: 409 SESSION_REPLACED", () => {
  it("stops everything and calls onReplaced once (top-level code)", async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: "SESSION_REPLACED", detail: "Another device" }));
    const { r, onReplaced } = make();
    r.report(ev("window_blur", 1));
    r.report(ev("face_away", 2));
    await vi.advanceTimersByTimeAsync(0);
    expect(onReplaced).toHaveBeenCalledTimes(1);
    expect(r.stopped).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    r.report(ev("tab_hidden", 3));
    await r.flush();
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onReplaced).toHaveBeenCalledTimes(1);
  });

  it("also reads the code inside detail", async () => {
    fetchMock.mockResolvedValueOnce(json(409, { detail: { code: "SESSION_REPLACED" } }));
    const { r, onReplaced } = make();
    r.report(ev("camera_lost"));
    await vi.advanceTimersByTimeAsync(0);
    expect(onReplaced).toHaveBeenCalledTimes(1);
    expect(r.stopped).toBe(true);
  });

  it("a 409 with another code does not stop the reporter", async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: "SOMETHING_ELSE" }));
    const { r, onReplaced } = make();
    r.report(ev("camera_lost"));
    await vi.advanceTimersByTimeAsync(0);
    expect(onReplaced).not.toHaveBeenCalled();
    expect(r.stopped).toBe(false);
    r.report(ev("face_away"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    r.stop();
  });
});
