import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFullscreenGuard, enterFullscreen, exitFullscreen, fullscreenSupported, isFullscreen, onFullscreenChange,
} from "./contestFullscreen";

/** a document stand-in: an EventTarget with the full-screen members the helper reads */
function fakeDoc(over: Record<string, unknown> = {}, elOver: Record<string, unknown> = {}) {
  const doc: any = new EventTarget();
  doc.fullscreenElement = null;
  doc.fullscreenEnabled = true;
  doc.documentElement = {
    requestFullscreen: vi.fn(async () => { doc.fullscreenElement = doc.documentElement; doc.dispatchEvent(new Event("fullscreenchange")); }),
    ...elOver,
  };
  doc.exitFullscreen = vi.fn(async () => { doc.fullscreenElement = null; doc.dispatchEvent(new Event("fullscreenchange")); });
  Object.assign(doc, over);
  return doc as Document & Record<string, any>;
}

describe("support and state", () => {
  it("standard API: supported; fullscreenEnabled=false or no method: not supported", () => {
    expect(fullscreenSupported(fakeDoc())).toBe(true);
    expect(fullscreenSupported(fakeDoc({ fullscreenEnabled: false }))).toBe(false);
    expect(fullscreenSupported(fakeDoc({}, { requestFullscreen: undefined }))).toBe(false);   // iPhone Safari
    expect(fullscreenSupported(fakeDoc({ documentElement: null }))).toBe(false);
  });
  it("prefixed API counts, and a prefixed 'disabled' flag too", () => {
    const d = fakeDoc({ fullscreenEnabled: undefined }, { requestFullscreen: undefined, webkitRequestFullscreen: vi.fn() });
    expect(fullscreenSupported(d)).toBe(true);
    (d as any).webkitFullscreenEnabled = false;
    expect(fullscreenSupported(d)).toBe(false);
  });
  it("isFullscreen reads the standard and the prefixed element", () => {
    const d = fakeDoc();
    expect(isFullscreen(d)).toBe(false);
    (d as any).webkitFullscreenElement = {};
    expect(isFullscreen(d)).toBe(true);
  });
});

describe("enterFullscreen", () => {
  it("asks for full screen on the whole page, synchronously, and resolves true", async () => {
    const d = fakeDoc();
    const p = enterFullscreen(d);
    expect((d.documentElement as any).requestFullscreen).toHaveBeenCalledTimes(1);   // before anything is awaited
    expect((d.documentElement as any).requestFullscreen).toHaveBeenCalledWith({ navigationUI: "hide" });
    expect(await p).toBe(true);
    expect(isFullscreen(d)).toBe(true);
  });
  it("already in full screen: true, no second request", async () => {
    const d = fakeDoc();
    await enterFullscreen(d);
    expect(await enterFullscreen(d)).toBe(true);
    expect((d.documentElement as any).requestFullscreen).toHaveBeenCalledTimes(1);
  });
  it("refused (rejected promise) -> false, never throws", async () => {
    const d = fakeDoc({}, { requestFullscreen: vi.fn(() => Promise.reject(new TypeError("Permissions check failed"))) });
    expect(await enterFullscreen(d)).toBe(false);
  });
  it("throws synchronously -> false", async () => {
    const d = fakeDoc({}, { requestFullscreen: vi.fn(() => { throw new Error("nope"); }) });
    expect(await enterFullscreen(d)).toBe(false);
  });
  it("not supported -> false and nothing is called", async () => {
    const req = vi.fn();
    const d = fakeDoc({ fullscreenEnabled: false }, { requestFullscreen: req });
    expect(await enterFullscreen(d)).toBe(false);
    expect(req).not.toHaveBeenCalled();
  });
  describe("old prefixed API (returns no promise)", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    it("true when the change event arrives with full screen on", async () => {
      const d: any = fakeDoc({ fullscreenEnabled: undefined }, { requestFullscreen: undefined });
      d.documentElement.webkitRequestFullscreen = vi.fn(() => {
        setTimeout(() => { d.webkitFullscreenElement = d.documentElement; d.dispatchEvent(new Event("webkitfullscreenchange")); }, 50);
      });
      const p = enterFullscreen(d, 1000);
      await vi.advanceTimersByTimeAsync(60);
      expect(await p).toBe(true);
    });
    it("false when nothing happens within the wait (the request was refused silently)", async () => {
      const d: any = fakeDoc({ fullscreenEnabled: undefined }, { requestFullscreen: undefined, webkitRequestFullscreen: vi.fn() });
      const p = enterFullscreen(d, 1000);
      await vi.advanceTimersByTimeAsync(1100);
      expect(await p).toBe(false);
    });
  });
});

describe("exitFullscreen and the change events", () => {
  it("leaves full screen once; does nothing when not in full screen; swallows a rejection", async () => {
    const d = fakeDoc();
    await exitFullscreen(d);
    expect(d.exitFullscreen).not.toHaveBeenCalled();
    await enterFullscreen(d);
    await exitFullscreen(d);
    expect(d.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(isFullscreen(d)).toBe(false);
    const bad: any = fakeDoc({ exitFullscreen: vi.fn(() => Promise.reject(new Error("x"))) });
    bad.fullscreenElement = {};
    await expect(exitFullscreen(bad)).resolves.toBeUndefined();
  });
  it("onFullscreenChange hears both event names and unsubscribes", () => {
    const d = fakeDoc();
    const cb = vi.fn();
    const off = onFullscreenChange(cb, d);
    d.dispatchEvent(new Event("fullscreenchange"));
    d.dispatchEvent(new Event("webkitfullscreenchange"));
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    d.dispatchEvent(new Event("fullscreenchange"));
    expect(cb).toHaveBeenCalledTimes(2);
  });
});

describe("createFullscreenGuard", () => {
  const make = (initial: boolean) => {
    const state = { fs: initial };
    const onExit = vi.fn(), onEnter = vi.fn();
    const g = createFullscreenGuard({ isFullscreen: () => state.fs, onExit, onEnter });
    return { state, onExit, onEnter, g };
  };
  it("is not armed (and never fires) on a device that is not in full screen", () => {
    const { state, onExit, onEnter, g } = make(false);
    expect(g.arm()).toBe(false);
    g.check(); state.fs = true; g.check();
    expect(onExit).not.toHaveBeenCalled();
    expect(onEnter).not.toHaveBeenCalled();
  });
  it("fires onExit once per exit however many events re-check, and onEnter once per return", () => {
    const { state, onExit, onEnter, g } = make(true);
    expect(g.arm()).toBe(true);
    g.check();
    expect(onExit).not.toHaveBeenCalled();
    state.fs = false;
    g.check(); g.check(); g.check();           // fullscreenchange + blur + visibilitychange
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(g.inside).toBe(false);
    state.fs = true;
    g.check(); g.check();
    expect(onEnter).toHaveBeenCalledTimes(1);
    state.fs = false; g.check();
    expect(onExit).toHaveBeenCalledTimes(2);
  });
  it("an exit nobody got an event for is found by the next check (blur / focus)", () => {
    const { state, onExit, g } = make(true);
    g.arm();
    state.fs = false;                          // no fullscreenchange arrived
    g.check();                                 // the blur handler
    expect(onExit).toHaveBeenCalledTimes(1);
  });
  it("disarm: the attempt is over, later exits are ignored", () => {
    const { state, onExit, g } = make(true);
    g.arm();
    g.disarm();
    state.fs = false;
    g.check();
    expect(onExit).not.toHaveBeenCalled();
    expect(g.armed).toBe(false);
  });
});
