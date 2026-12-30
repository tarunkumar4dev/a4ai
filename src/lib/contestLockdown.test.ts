// Contest anti-cheat: browser lockdown handlers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COALESCE_MS, installLockdown, type BlockedKind } from "./contestLockdown";

let uninstall: (() => void) | null = null;
let blocked: BlockedKind[];
let clock: number;

const setup = () => installLockdown(document, { onBlocked: (k) => blocked.push(k), now: () => clock });

const fire = (target: EventTarget, type: string, init: EventInit & Record<string, unknown> = {}) => {
  const ev =
    type === "keydown" || type === "keyup"
      ? new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init })
      : new Event(type, { bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
  return ev;
};
const key = (key: string, mods: { ctrlKey?: boolean; metaKey?: boolean } = {}) => fire(document.body, "keydown", { key, ...mods });

beforeEach(() => {
  blocked = [];
  clock = 1_000_000;
  document.body.innerHTML = `<p id="q">question text</p><textarea id="ta"></textarea><input id="in" />`;
  uninstall = setup();
});
afterEach(() => {
  uninstall?.();
  uninstall = null;
});

describe("installLockdown: blocks", () => {
  it("blocks contextmenu, dragstart, copy, cut and paste", () => {
    for (const t of ["contextmenu", "dragstart", "copy", "cut", "paste"]) {
      expect(fire(document.getElementById("q")!, t).defaultPrevented, t).toBe(true);
    }
  });

  it("prevents paste into a textarea and an input (text answers)", () => {
    expect(fire(document.getElementById("ta")!, "paste").defaultPrevented).toBe(true);
    expect(fire(document.getElementById("in")!, "paste").defaultPrevented).toBe(true);
    expect(blocked).toEqual(["paste_blocked"]);
  });

  it("blocks selectstart outside inputs but allows it inside inputs and textareas", () => {
    expect(fire(document.getElementById("q")!, "selectstart").defaultPrevented).toBe(true);
    expect(fire(document.getElementById("ta")!, "selectstart").defaultPrevented).toBe(false);
    expect(fire(document.getElementById("in")!, "selectstart").defaultPrevented).toBe(false);
    const text = document.getElementById("q")!.firstChild!;
    expect(fire(text, "selectstart").defaultPrevented).toBe(true);
  });

  it.each(["c", "v", "x", "a", "p", "s", "u", "C", "V"])("blocks Ctrl+%s", (k) => {
    expect(key(k, { ctrlKey: true }).defaultPrevented).toBe(true);
  });

  it.each(["c", "v", "x", "a", "p", "s", "u"])("blocks Cmd(Meta)+%s", (k) => {
    expect(key(k, { metaKey: true }).defaultPrevented).toBe(true);
  });

  it("blocks F12", () => {
    expect(key("F12").defaultPrevented).toBe(true);
  });

  it("falls back to the physical key on a non-Latin layout", () => {
    expect(fire(document.body, "keydown", { key: "с", code: "KeyC", ctrlKey: true }).defaultPrevented).toBe(true);
  });

  it("allows select-all and caret keys inside inputs and textareas, still blocks them elsewhere and copy / cut / paste", () => {
    const ta = document.getElementById("ta")!;
    expect(fire(ta, "keydown", { key: "a", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(fire(ta, "keydown", { key: "A", metaKey: true }).defaultPrevented).toBe(false);
    for (const k of ["ArrowLeft", "ArrowRight", "Home", "End"]) {
      expect(fire(ta, "keydown", { key: k }).defaultPrevented).toBe(false);
      expect(fire(ta, "keydown", { key: k, ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    }
    expect(fire(document.body, "keydown", { key: "a", ctrlKey: true }).defaultPrevented).toBe(true);
    for (const k of ["c", "x", "v"]) expect(fire(ta, "keydown", { key: k, ctrlKey: true }).defaultPrevented).toBe(true);
  });

  it("blocks shortcuts typed inside a textarea too", () => {
    expect(fire(document.getElementById("ta")!, "keydown", { key: "v", ctrlKey: true }).defaultPrevented).toBe(true);
  });
});

describe("installLockdown: typing still works", () => {
  it("does not touch plain keys, shift, alt or other Ctrl combos", () => {
    for (const init of [
      { key: "a" }, { key: "v" }, { key: "Enter" }, { key: "Backspace" }, { key: "A", shiftKey: true },
      { key: "c", altKey: true }, { key: "z", ctrlKey: true }, { key: "y", metaKey: true }, { key: "1" },
    ]) {
      expect(fire(document.getElementById("ta")!, "keydown", init).defaultPrevented, JSON.stringify(init)).toBe(false);
    }
    expect(fire(document.getElementById("ta")!, "input").defaultPrevented).toBe(false);
    expect(blocked).toEqual([]);
  });
});

describe("installLockdown: reporting", () => {
  it("reports paste, copy and print by kind", () => {
    fire(document.body, "paste");
    fire(document.body, "copy");
    window.dispatchEvent(new Event("beforeprint"));
    expect(blocked).toEqual(["paste_blocked", "copy_blocked", "print_attempt"]);
  });

  it("maps shortcuts to the same kinds: Ctrl+V paste, Ctrl/Cmd+C and X copy, Ctrl+P print", () => {
    key("v", { ctrlKey: true });
    key("c", { metaKey: true });
    key("p", { ctrlKey: true });
    expect(blocked).toEqual(["paste_blocked", "copy_blocked", "print_attempt"]);
  });

  it("cut reports as copy_blocked", () => {
    fire(document.body, "cut");
    expect(blocked).toEqual(["copy_blocked"]);
  });

  it("reports PrintScreen keyup as print_attempt (not prevented)", () => {
    const ev = fire(document.body, "keyup", { key: "PrintScreen" });
    expect(blocked).toEqual(["print_attempt"]);
    expect(ev.defaultPrevented).toBe(false);
    fire(document.body, "keyup", { key: "a" });
    expect(blocked).toEqual(["print_attempt"]);
  });

  it("does not report silent blocks (contextmenu, F12, Ctrl+A/S/U, drag, select)", () => {
    fire(document.body, "contextmenu");
    fire(document.body, "dragstart");
    fire(document.getElementById("q")!, "selectstart");
    key("F12");
    for (const k of ["a", "s", "u"]) key(k, { ctrlKey: true });
    expect(blocked).toEqual([]);
  });

  it("coalesces to one report per kind per 5 s, and every attempt is still prevented", () => {
    for (let i = 0; i < 5; i++) {
      expect(fire(document.body, "paste").defaultPrevented).toBe(true);
      clock += 500;
    }
    expect(blocked).toEqual(["paste_blocked"]);
    // another kind is not suppressed by the first
    fire(document.body, "copy");
    expect(blocked).toEqual(["paste_blocked", "copy_blocked"]);
    // a Ctrl+V keydown shares the paste window
    key("v", { ctrlKey: true });
    expect(blocked).toEqual(["paste_blocked", "copy_blocked"]);
    // window measured from the last REPORT: reports again once 5 s have passed
    clock = 1_000_000 + COALESCE_MS - 1;
    fire(document.body, "paste");
    expect(blocked).toHaveLength(2);
    clock = 1_000_000 + COALESCE_MS;
    fire(document.body, "paste");
    expect(blocked).toEqual(["paste_blocked", "copy_blocked", "paste_blocked"]);
  });

  it("uses Date.now when no clock is given", () => {
    vi.useFakeTimers();
    try {
      uninstall?.();
      const got: BlockedKind[] = [];
      uninstall = installLockdown(document, { onBlocked: (k) => got.push(k) });
      fire(document.body, "copy");
      vi.advanceTimersByTime(4000);
      fire(document.body, "copy");
      vi.advanceTimersByTime(1001);
      fire(document.body, "copy");
      expect(got).toEqual(["copy_blocked", "copy_blocked"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a throwing onBlocked does not stop the block", () => {
    uninstall?.();
    uninstall = installLockdown(document, { onBlocked: () => { throw new Error("boom"); } });
    expect(fire(document.body, "paste").defaultPrevented).toBe(true);
  });

  it("works without onBlocked", () => {
    uninstall?.();
    uninstall = installLockdown(document);
    expect(fire(document.body, "copy").defaultPrevented).toBe(true);
  });
});

describe("installLockdown: uninstall", () => {
  it("removes every listener (document and window)", () => {
    const docAdd = vi.spyOn(document, "addEventListener");
    const docRemove = vi.spyOn(document, "removeEventListener");
    const winAdd = vi.spyOn(window, "addEventListener");
    const winRemove = vi.spyOn(window, "removeEventListener");
    const off = installLockdown(document, { onBlocked: () => {} });
    off();
    const pairs = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((c) => ({ type: c[0], fn: c[1], capture: c[2] }));
    expect(pairs(docAdd).length).toBeGreaterThanOrEqual(8);
    expect(pairs(docRemove)).toEqual(pairs(docAdd));
    expect(pairs(winAdd).filter((p) => p.type === "beforeprint")).toHaveLength(1);
    expect(pairs(winRemove)).toEqual(pairs(winAdd));
    vi.restoreAllMocks();
  });

  it("after uninstall nothing is blocked or reported", () => {
    uninstall!();
    uninstall = null;
    for (const t of ["contextmenu", "dragstart", "copy", "cut", "paste", "selectstart"]) {
      expect(fire(document.getElementById("q")!, t).defaultPrevented, t).toBe(false);
    }
    expect(key("v", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key("F12").defaultPrevented).toBe(false);
    fire(document.body, "keyup", { key: "PrintScreen" });
    window.dispatchEvent(new Event("beforeprint"));
    expect(blocked).toEqual([]);
  });

  it("is safe to call twice, and two installs are independent", () => {
    const off2 = setup();
    uninstall!();
    uninstall = null;
    off2();
    off2();
    expect(fire(document.body, "paste").defaultPrevented).toBe(false);
  });
});
