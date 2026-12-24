// Request contract: the REAL reporter sends bodies that the backend accepts (ProctorEventsRequest: session_token str,
// events <= 20, each {type in the client list, at ISO string, detail string <= 200 or absent}). A 4xx other than 409 /
// 429 is dropped silently by the reporter, so a wrong body would show up only as an empty teacher panel: this test
// is what catches it. Fixture: see src/lib/__fixtures__/frontend_event_payloads.json (mirrors the backend's).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "./__fixtures__/frontend_event_payloads.json";

vi.mock("@/lib/contestApi", () => ({ getAuthHeaders: async () => ({ "Content-Type": "application/json" }) }));

import { createProctorReporter, MAX_DETAIL_CHARS, PROCTOR_EVENT_TYPES, type ProctorEvent } from "./contestProctorEvents";

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ accepted: 1 }), { status: 202 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** the backend's validation, written out */
function validate(body: any): string[] {
  const errs: string[] = [];
  if (typeof body?.session_token !== "string" || !body.session_token || body.session_token.length > fixture.session_token_max_length) errs.push("session_token");
  if (!Array.isArray(body?.events)) return [...errs, "events"];
  if (body.events.length > fixture.max_events) errs.push("too many events");
  for (const e of body.events) {
    if (typeof e.type !== "string" || !fixture.client_types.includes(e.type)) errs.push(`type ${e.type}`);
    if (typeof e.at !== "string" || !ISO.test(e.at) || Number.isNaN(Date.parse(e.at))) errs.push(`at ${JSON.stringify(e.at)}`);
    if (e.detail !== undefined && (typeof e.detail !== "string" || e.detail.length > fixture.max_detail)) errs.push(`detail ${typeof e.detail}`);
    const extra = Object.keys(e).filter((k) => !["type", "at", "detail"].includes(k));
    if (extra.length) errs.push(`extra keys ${extra}`);
  }
  return errs;
}

async function sendAll(events: ProctorEvent[]) {
  const r = createProctorReporter({ contestId: "c1", attemptId: "a1", sessionToken: "tok", onReplaced: () => {} });
  for (const e of events) r.report(e);
  await r.flush();
  await vi.advanceTimersByTimeAsync(0);
  r.stop();
  return fetchMock.mock.calls.map((c) => JSON.parse(c[1].body));
}

describe("proctor events request contract", () => {
  it("the fixture's list of types is the frontend's list", () => {
    expect([...PROCTOR_EVENT_TYPES].sort()).toEqual([...fixture.client_types].sort());
  });

  it("every fixture input goes out as a body the backend accepts", async () => {
    const bodies = await sendAll(fixture.inputs as unknown as ProctorEvent[]);
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) expect(validate(b)).toEqual([]);
    const events = bodies.flatMap((b) => b.events);
    expect(events).toHaveLength(fixture.inputs.length);
  });

  it("`at` is an ISO string of the same instant; `detail` is a string or absent", async () => {
    const bodies = await sendAll([
      { type: "tab_hidden", at: 1766570400000 },
      { type: "face_away", at: 1766570401000, detail: { durationMs: 5200 } },
      { type: "window_blur", at: 1766570402000, detail: "plain" },
    ]);
    const [a, b, c] = bodies.flatMap((x) => x.events);
    expect(a).toEqual({ type: "tab_hidden", at: new Date(1766570400000).toISOString() });
    expect("detail" in a).toBe(false);
    expect(typeof b.at).toBe("string");
    expect(b.detail).toBe(JSON.stringify({ durationMs: 5200 }));
    expect(c.detail).toBe("plain");
  });

  it("a long detail is cut to the backend's limit", async () => {
    const [body] = await sendAll([{ type: "print_attempt", at: 1, detail: { long: "x".repeat(900) } }]);
    expect(body.events[0].detail.length).toBe(MAX_DETAIL_CHARS);
    expect(MAX_DETAIL_CHARS).toBeLessThanOrEqual(fixture.max_detail);
  });

  it("more than 20 events go out as several valid calls", async () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ type: "window_blur", at: 1000 + i }) as ProctorEvent);
    const bodies = await sendAll(many);
    expect(bodies.map((b) => b.events.length)).toEqual([20, 20, 5]);
    for (const b of bodies) expect(validate(b)).toEqual([]);
  });
});

describe("a refused batch is counted and said once, never retried", () => {
  it("422: one console.warn with the status and the first error; droppedBatches counts it; no retry", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ detail: [{ loc: ["body", "events", 0, "at"], msg: "Input should be a valid string" }] }), { status: 422 }));
    const r = createProctorReporter({ contestId: "c1", attemptId: "a1", sessionToken: "tok", onReplaced: () => {} });
    r.report({ type: "tab_hidden", at: 1 });
    await vi.advanceTimersByTimeAsync(0);
    r.report({ type: "face_away", at: 2 });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetchMock).toHaveBeenCalledTimes(2);          // each batch once
    expect(r.droppedBatches).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/422/);
    expect(String(warn.mock.calls[0][0])).toMatch(/valid string/);
    r.stop();
  });

  it("404 is dropped and counted too; 202 and 5xx are not counted as dropped", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ detail: "Attempt not found" }), { status: 404 }));
    const r = createProctorReporter({ contestId: "c1", attemptId: "a1", sessionToken: "tok", onReplaced: () => {} });
    r.report({ type: "tab_hidden", at: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(r.droppedBatches).toBe(1);
    r.stop();

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response("{}", { status: 503 }));
    const r2 = createProctorReporter({ contestId: "c1", attemptId: "a1", sessionToken: "tok", onReplaced: () => {} });
    r2.report({ type: "tab_hidden", at: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(r2.droppedBatches).toBe(0);
    r2.stop();
  });
});
