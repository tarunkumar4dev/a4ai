// The real GET /contests/{id}/proctor and POST .../events shapes (backend, 24 Dec 2026), pushed through the data
// mapping the teacher's live panel uses (createProctorFeed -> state.attempts) and through the event reporter.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProctorFeed, type ChannelLike, type ProctorSnapshot } from "./proctorChannel";
import { createProctorReporter } from "./contestProctorEvents";

const SAMPLE = JSON.parse(`{
  "contest_id": "3f2a9c10-7b1d-4e55-9a0c-5d6e7f8a9b01",
  "attempts": [
    {"attempt_id": "a-quiet", "student_name": "Quiet Kid", "status": "submitted", "warning_count": 0, "device_switches": 0, "last_event_at": null, "counts": {}},
    {"attempt_id": "a-tab", "student_name": null, "status": "in_progress", "warning_count": 2, "device_switches": 0, "last_event_at": "2026-12-24T10:05:00+00:00", "counts": {"tab_hidden": 2, "paste_blocked": 1}},
    {"attempt_id": "a-face", "student_name": "Asha Verma", "status": "in_progress", "warning_count": 0, "device_switches": 1, "last_event_at": "2026-12-24T10:07:00+00:00", "counts": {"multiple_faces": 1, "device_switch": 1}}
  ],
  "events": [
    {"attempt_id": "a-tab", "student_name": null, "type": "tab_hidden", "at": "2026-12-24T10:04:00+00:00", "detail": null},
    {"attempt_id": "a-face", "student_name": "Asha Verma", "type": "multiple_faces", "at": "2026-12-24T10:07:00+00:00", "detail": {"faces": 2}}
  ]
}`);

const channel: ChannelLike = { on: () => channel, subscribe: () => undefined };
const supabase = { channel: () => channel, removeChannel: () => undefined };

describe("/proctor body -> the panel's rows", () => {
  it("maps every field, handles null name / last_event_at, sorts by severity, and remembers the newest event time", async () => {
    const seen: (string | undefined)[] = [];
    const feed = createProctorFeed(SAMPLE.contest_id, {
      supabase,
      fetchSnapshot: async (_id, since) => { seen.push(since); return SAMPLE as ProctorSnapshot; },
      isVisible: () => true,
      onVisibilityChange: () => () => {},
    });
    feed.start();
    await feed.refresh();
    const rows = feed.getState().attempts;
    expect(rows.map((r) => r.attempt_id)).toEqual(["a-face", "a-tab", "a-quiet"]);   // more than one face first
    expect(rows[0]).toEqual({
      attempt_id: "a-face", student_name: "Asha Verma", status: "in_progress", warning_count: 0, device_switches: 1,
      last_event_at: "2026-12-24T10:07:00+00:00", counts: { multiple_faces: 1, device_switch: 1 },
    });
    expect(rows[1].student_name).toBeNull();
    expect(rows[2].last_event_at).toBeNull();
    expect(feed.getState().error).toBeNull();
    await feed.refresh();
    expect(seen[0]).toBeUndefined();
    expect(seen[seen.length - 1]).toBe("2026-12-24T10:07:00+00:00");   // the next read asks only for newer events
    feed.stop();
  });
});

describe("POST /events replies", () => {
  afterEach(() => vi.unstubAllGlobals());
  const make = (res: () => Response) => {
    const onReplaced = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => res()));
    const r = createProctorReporter({ contestId: "c", attemptId: "a", sessionToken: "t", onReplaced });
    return { r, onReplaced };
  };
  it("202 {accepted:n} is success: the queue is not re-sent", async () => {
    const { r, onReplaced } = make(() => new Response(JSON.stringify({ accepted: 1 }), { status: 202 }));
    r.report({ type: "tab_hidden", at: 1 });   // an alert: sent at once
    await vi.waitFor(() => expect((fetch as any).mock.calls).toHaveLength(1));
    await new Promise((res) => setTimeout(res, 50));
    await r.flush();
    expect((fetch as any).mock.calls).toHaveLength(1);
    expect(onReplaced).not.toHaveBeenCalled();
    r.stop();
  });
  it("409 {code:SESSION_REPLACED, detail} stops the reporter and tells the page", async () => {
    const { r, onReplaced } = make(() => new Response(JSON.stringify({ code: "SESSION_REPLACED", detail: "x" }), { status: 409 }));
    r.report({ type: "tab_hidden", at: 1 });
    await vi.waitFor(() => expect(onReplaced).toHaveBeenCalledTimes(1));
    expect(r.stopped).toBe(true);
  });
  it("404 and 422 are dropped, not retried, and do not look like a device switch", async () => {
    for (const status of [404, 422]) {
      const { r, onReplaced } = make(() => new Response(JSON.stringify({ detail: "bad" }), { status }));
      r.report({ type: "paste_blocked", at: 1 });
      await r.flush();
      await new Promise((res) => setTimeout(res, 50));
      await r.flush();
      expect((fetch as any).mock.calls).toHaveLength(1);
      expect(onReplaced).not.toHaveBeenCalled();
      r.stop();
    }
  });
});
