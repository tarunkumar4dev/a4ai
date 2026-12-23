import { describe, expect, it } from "vitest";
import { createFaceMachine, startFaceWatch, type Clock, type Detector, type FaceEvent, type FaceFrame } from "./faceWatch";

// a clock that only moves when the test says so
function fakeClock() {
  let t = 0;
  const timers = new Map<number, { fn: () => void; ms: number; next: number }>();
  let id = 0;
  const clock: Clock = {
    now: () => t,
    setInterval: (fn, ms) => { timers.set(++id, { fn, ms, next: t + ms }); return id; },
    clearInterval: (h) => { timers.delete(h as number); },
  };
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  const advance = async (ms: number) => {
    const end = t + ms;
    for (;;) {
      let nextAt = Infinity;
      for (const x of timers.values()) nextAt = Math.min(nextAt, x.next);
      if (nextAt > end) break;
      t = nextAt;
      for (const x of [...timers.values()]) if (x.next === t) { x.next += x.ms; x.fn(); }
      await flush();
    }
    t = end;
  };
  return { clock, advance, flush, timers };
}

const FRAME = {} as FaceFrame;

function setup(counts: () => number | Error, extra: { hidden?: () => boolean } = {}) {
  const fc = fakeClock();
  const events: FaceEvent[] = [];
  const detector: Detector = { detect: async () => { const c = counts(); if (c instanceof Error) throw c; return c; } };
  const w = startFaceWatch({ detector, grab: () => FRAME, onEvent: (e) => events.push(e), clock: fc.clock, isHidden: extra.hidden });
  return { ...fc, events, w };
}

describe("createFaceMachine", () => {
  it("face_away only after 5 s of zero faces, then face_back when one returns", () => {
    const ev: FaceEvent[] = [];
    const m = createFaceMachine((e) => ev.push(e));
    m.observe(1, 0);
    m.observe(0, 2000);
    m.observe(0, 4000);
    m.observe(0, 6999);              // 4999 ms since the first zero
    expect(ev).toEqual([]);
    m.observe(0, 7000);              // exactly 5000 ms
    expect(ev).toEqual([{ type: "face_away", at: 7000, durationMs: 5000 }]);
    m.observe(0, 9000);              // same episode: no repeat
    expect(ev).toHaveLength(1);
    m.observe(1, 11000);
    expect(ev[1]).toEqual({ type: "face_back", at: 11000, durationMs: 9000 });
    expect(ev).toHaveLength(2);
  });

  it("a short absence (< 5 s) raises nothing, not even face_back", () => {
    const ev: FaceEvent[] = [];
    const m = createFaceMachine((e) => ev.push(e));
    m.observe(0, 0); m.observe(0, 2000); m.observe(0, 4000); m.observe(1, 6000);
    m.observe(0, 8000); m.observe(0, 10000); m.observe(0, 12000);   // a second, separate 4 s gap
    expect(ev).toEqual([]);
  });

  it("a new absence after face_back is a new episode", () => {
    const ev: FaceEvent[] = [];
    const m = createFaceMachine((e) => ev.push(e));
    m.observe(0, 0); m.observe(0, 5000); m.observe(1, 6000);
    m.observe(0, 8000); m.observe(0, 13000);
    expect(ev.map((e) => e.type)).toEqual(["face_away", "face_back", "face_away"]);
  });

  it("multiple_faces after 3 s of more than one face, once per episode, with the max count", () => {
    const ev: FaceEvent[] = [];
    const m = createFaceMachine((e) => ev.push(e));
    m.observe(2, 0);
    m.observe(3, 2000);
    expect(ev).toEqual([]);
    m.observe(2, 3000);
    expect(ev).toEqual([{ type: "multiple_faces", at: 3000, durationMs: 3000, faces: 3 }]);
    m.observe(2, 5000);
    expect(ev).toHaveLength(1);
    m.observe(1, 7000);              // episode ends quietly
    m.observe(2, 9000); m.observe(2, 12000);
    expect(ev.map((e) => e.type)).toEqual(["multiple_faces", "multiple_faces"]);
  });

  it("two faces for under 3 s then one face raises nothing", () => {
    const ev: FaceEvent[] = [];
    const m = createFaceMachine((e) => ev.push(e));
    m.observe(2, 0); m.observe(2, 2000); m.observe(1, 4000); m.observe(2, 6000); m.observe(2, 8000);
    expect(ev).toEqual([]);
  });

  it("fail() emits face_check_unavailable once and silences the machine", () => {
    const ev: FaceEvent[] = [];
    const m = createFaceMachine((e) => ev.push(e));
    m.fail(100, "load"); m.fail(200, "detect");
    m.observe(0, 300); m.observe(0, 9000);
    expect(ev).toEqual([{ type: "face_check_unavailable", at: 100, reason: "load" }]);
    expect(m.dead).toBe(true);
  });

  it("pause() restarts an episode that has not fired but keeps an open face_away", () => {
    const ev: FaceEvent[] = [];
    const m = createFaceMachine((e) => ev.push(e));
    m.observe(0, 0); m.observe(0, 4000); m.pause(); m.observe(0, 8000); m.observe(0, 10000);
    expect(ev).toEqual([]);                          // clock restarted at 8000
    m.observe(0, 13000);
    expect(ev.map((e) => e.type)).toEqual(["face_away"]);
    m.pause();
    m.observe(1, 20000);
    expect(ev.map((e) => e.type)).toEqual(["face_away", "face_back"]);
  });
});

describe("startFaceWatch", () => {
  it("samples every 2 s and raises face_away at the first sample >= 5 s into the absence, then face_back", async () => {
    let faces = 0;
    const s = setup(() => faces);
    await s.advance(2000);   // zero since 2000
    await s.advance(2000);   // 4000
    await s.advance(2000);   // 6000: 4 s
    expect(s.events).toEqual([]);
    await s.advance(2000);   // 8000: 6 s
    expect(s.events).toEqual([{ type: "face_away", at: 8000, durationMs: 6000 }]);
    faces = 1;
    await s.advance(2000);
    expect(s.events.map((e) => e.type)).toEqual(["face_away", "face_back"]);
    s.w.stop();
  });

  it("sampling runs every 2 s (not more often)", async () => {
    let calls = 0;
    const s = setup(() => { calls++; return 1; });
    await s.advance(9000);
    expect(calls).toBe(4);
    s.w.stop();
  });

  it("multiple_faces after 3 s: the second sample that is >= 3 s from the first", async () => {
    const s = setup(() => 2);
    await s.advance(2000);
    await s.advance(2000);   // 2 s into the episode
    expect(s.events).toEqual([]);
    await s.advance(2000);   // 4 s
    expect(s.events).toEqual([{ type: "multiple_faces", at: 6000, durationMs: 4000, faces: 2 }]);
    s.w.stop();
  });

  it("does not sample while the tab is hidden and does not count that time as 'no face'", async () => {
    let hidden = true;
    let calls = 0;
    const s = setup(() => { calls++; return 0; }, { hidden: () => hidden });
    await s.advance(20000);
    expect(calls).toBe(0);
    expect(s.events).toEqual([]);
    hidden = false;
    await s.advance(2000);   // first zero sample
    await s.advance(2000);
    expect(s.events).toEqual([]);
    await s.advance(4000);   // 6 s of zero
    expect(s.events.map((e) => e.type)).toEqual(["face_away"]);
    s.w.stop();
  });

  it("skips a sample when the camera has no picture yet (null frame is not 'no face')", async () => {
    const fc = fakeClock();
    const events: FaceEvent[] = [];
    let calls = 0;
    const w = startFaceWatch({ detector: { detect: async () => { calls++; return 0; } }, grab: () => null, onEvent: (e) => events.push(e), clock: fc.clock, isHidden: () => false });
    await fc.advance(30000);
    expect(calls).toBe(0);
    expect(events).toEqual([]);
    w.stop();
  });

  it("a detection failure emits face_check_unavailable once and stops sampling", async () => {
    let calls = 0;
    const s = setup(() => { calls++; return calls === 1 ? 1 : new Error("boom"); });
    await s.advance(10000);
    expect(s.events).toEqual([{ type: "face_check_unavailable", at: 4000, reason: "detect" }]);
    expect(calls).toBe(2);
    expect(s.timers.size).toBe(0);
  });

  it("a detector that fails to load emits face_check_unavailable once and never samples", async () => {
    const fc = fakeClock();
    const events: FaceEvent[] = [];
    let grabs = 0;
    startFaceWatch({
      detector: async () => { throw new Error("model 404"); },
      grab: () => { grabs++; return FRAME; },
      onEvent: (e) => events.push(e), clock: fc.clock, isHidden: () => false,
    });
    await fc.flush();
    await fc.advance(20000);
    expect(events).toEqual([{ type: "face_check_unavailable", at: 0, reason: "load" }]);
    expect(grabs).toBe(0);
    expect(fc.timers.size).toBe(0);
  });

  it("stop() ends the interval; a stop during loading never starts it", async () => {
    const fc = fakeClock();
    let release!: (d: Detector) => void;
    const loading = new Promise<Detector>((r) => { release = r; });
    const w = startFaceWatch({ detector: () => loading, grab: () => FRAME, onEvent: () => {}, clock: fc.clock, isHidden: () => false });
    w.stop();
    release({ detect: async () => 1 });
    await fc.flush();
    expect(fc.timers.size).toBe(0);
  });

  it("does not overlap detections when one is slow", async () => {
    const fc = fakeClock();
    let active = 0, maxActive = 0;
    let finish: (() => void) | null = null;
    const w = startFaceWatch({
      detector: { detect: () => new Promise<number>((res) => { active++; maxActive = Math.max(maxActive, active); finish = () => { active--; res(1); }; }) },
      grab: () => FRAME, onEvent: () => {}, clock: fc.clock, isHidden: () => false,
    });
    await fc.flush();
    await fc.advance(8000);
    expect(maxActive).toBe(1);
    finish?.();
    w.stop();
  });
});
