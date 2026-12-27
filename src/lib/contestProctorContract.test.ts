// Request contract: the REAL reporter sends bodies that the backend accepts (ProctorEventsRequest: session_token str,
// events <= 20, each {type in the client list, at ISO string, detail string <= 200 or absent}). A 4xx other than 409 /
// 429 is dropped silently by the reporter, so a wrong body would show up only as an empty teacher panel: this test
// is what catches it.
// Fixture src/lib/__fixtures__/frontend_event_payloads.json is a copy of the backend's
// RAG-BACKEND/test-generator-backend/tests/fixtures/contest_mode/frontend_event_payloads.json (it has no source note of
// its own, so the note lives here). Its `events` are the objects the page queues; `request_example` is the wrapper.
// The limits below (types, 20 per call, detail 200) are the backend's ProctorEvent / ProctorEventsRequest rules.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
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

const LIMITS = {
  client_types: ["tab_hidden", "window_blur", "fullscreen_exit", "camera_lost", "face_away", "face_back", "multiple_faces",
    "face_check_unavailable", "paste_blocked", "copy_blocked", "print_attempt"],
  max_events: 20, max_detail: 200, session_token_max_length: 256,
};

/** the backend's validation, written out; the wrapper's shape comes from the fixture's request_example */
function validate(body: any): string[] {
  const errs: string[] = [];
  const wrapperKeys = Object.keys(fixture.request_example).sort();
  if (JSON.stringify(Object.keys(body ?? {}).sort()) !== JSON.stringify(wrapperKeys)) errs.push(`wrapper keys ${Object.keys(body ?? {})}`);
  if (typeof body?.session_token !== "string" || !body.session_token || body.session_token.length > LIMITS.session_token_max_length) errs.push("session_token");
  if (!Array.isArray(body?.events)) return [...errs, "events"];
  if (body.events.length > LIMITS.max_events) errs.push("too many events");
  for (const e of body.events) {
    if (typeof e.type !== "string" || !LIMITS.client_types.includes(e.type)) errs.push(`type ${e.type}`);
    if (typeof e.at !== "string" || !ISO.test(e.at) || Number.isNaN(Date.parse(e.at))) errs.push(`at ${JSON.stringify(e.at)}`);
    if (e.detail !== undefined && (typeof e.detail !== "string" || e.detail.length > LIMITS.max_detail)) errs.push(`detail ${typeof e.detail}`);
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
  it("the backend's accepted types are the frontend's list", () => {
    expect([...PROCTOR_EVENT_TYPES].sort()).toEqual([...LIMITS.client_types].sort());
    for (const e of fixture.events) expect(LIMITS.client_types).toContain(e.type);
  });

  it("every fixture input goes out as a body the backend accepts", async () => {
    const bodies = await sendAll(fixture.events as unknown as ProctorEvent[]);
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) expect(validate(b)).toEqual([]);
    const events = bodies.flatMap((b) => b.events);
    expect(events).toHaveLength(fixture.events.length);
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
    expect(MAX_DETAIL_CHARS).toBeLessThanOrEqual(LIMITS.max_detail);
  });

  it("more than 20 events go out as several valid calls", async () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ type: "window_blur", at: 1000 + i }) as ProctorEvent);
    const bodies = await sendAll(many);
    expect(bodies.map((b) => b.events.length)).toEqual([20, 20, 5]);
    for (const b of bodies) expect(validate(b)).toEqual([]);
  });
});

// Cross-repo check. Compares the PARSED JSON, not the bytes: a Windows checkout turns LF into CRLF (774 vs 762 bytes
// for identical content), and a raw byte compare failed on that alone. Parsed values still catch any real drift
// (a key, a value, an added or removed event).
// Backend repo: env A4_BACKEND_REPO, default the shared sibling checkout ../backend_new/RAG-BACKEND. The fixture is
// looked up by its path inside the repo, never by a worktree name.
// Skip vs fail: skip ONLY when the backend repo is not on disk at all (CI, another machine). If the repo is there but
// the fixture is missing (checkout on a branch without it) or differs, FAIL: a silent skip is how this check died once.
describe("the fixture is the backend's", () => {
  const FIXTURE_IN_REPO = "test-generator-backend/tests/fixtures/contest_mode/frontend_event_payloads.json";
  const repo = resolve(process.env.A4_BACKEND_REPO ?? resolve(__dirname, "../../../../backend_new/RAG-BACKEND"));
  const repoPresent = existsSync(resolve(repo, "test-generator-backend"));
  const backendFile = resolve(repo, FIXTURE_IN_REPO);

  if (!repoPresent) {
    it.skip(`backend repo not found at ${repo} (looked for ${FIXTURE_IN_REPO} inside it); set A4_BACKEND_REPO to a RAG-BACKEND checkout to run the cross-repo check`, () => {});
  } else {
    it("is the same content as the backend's copy (line endings ignored)", () => {
      if (!existsSync(backendFile)) {
        throw new Error(`backend repo ${repo} is present but has no ${FIXTURE_IN_REPO}: check out a backend branch that has it (origin/main does) or point A4_BACKEND_REPO at one`);
      }
      const backend = JSON.parse(readFileSync(backendFile, "utf8"));
      expect(fixture).toEqual(backend);
    });
  }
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
