// What a download does about a copy's advice. Advice is built on demand (migration 54), so the download is
// the only thing that ever pays for it: it must ask when there is nothing usable, wait when the answer is
// "building", and never draw advice that describes marks the copy no longer has.
//
// Before this change a failed build was never asked for again (the report silently came out without its
// tips), a status read before the request was trusted after it, and the teacher was told "Download
// started" either way.

import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { advice: unknown; advice_status: string };
const state = vi.hoisted(() => ({
  sheet: { advice: null, advice_status: "none" } as Row,
  session: { solutions: { by_leaf: {} }, solutions_status: "ready" },
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabaseClient", () => {
  const read = (table: string) => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({
      data: table === "check_sessions" ? state.session : state.sheet, error: null }) }) }),
  });
  return { supabase: { from: (t: string) => read(t), rpc: (...a: unknown[]) => state.rpc(...a) } };
});

import { adviceMissingNote, freshAdvancedParts } from "./copyCheckerApi";

const ADVICE = { by_leaf: { "1": { concept: "Laws of refraction" } } };
const noSleep = async () => {};
const run = (opts: { waitMs?: number; onWait?: () => void } = {}) =>
  freshAdvancedParts("session", "sheet", { sleep: noSleep, ...opts });

beforeEach(() => {
  state.sheet = { advice: null, advice_status: "none" };
  state.rpc.mockReset();
  state.rpc.mockResolvedValue({ data: { status: "building" }, error: null });
});

describe("asking for advice", () => {
  it("asks once for a copy that has none, and reads the answer the server gives back", async () => {
    state.rpc.mockImplementation(async () => {
      state.sheet = { advice: ADVICE, advice_status: "ready" };      // the build finished
      return { data: { status: "ready" }, error: null };
    });
    const parts = await run();

    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(parts.advice).toEqual(ADVICE);
    expect(parts.advice_status).toBe("ready");
  });

  it("asks again for a build that failed — once, not in a loop", async () => {
    state.sheet = { advice: null, advice_status: "failed" };
    state.rpc.mockImplementation(async () => {
      state.sheet = { advice: null, advice_status: "failed" };       // and it fails again
      return { data: { status: "building" }, error: null };
    });
    const parts = await run();

    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(parts.advice).toBeNull();
  });

  it("asks for a copy whose advice went stale, and does not draw the old advice meanwhile", async () => {
    state.sheet = { advice: ADVICE, advice_status: "stale" };
    state.rpc.mockImplementation(async () => {
      state.sheet = { advice: ADVICE, advice_status: "building" };   // old text still on the row
      return { data: { status: "building" }, error: null };
    });
    const parts = await run({ waitMs: 0 });                          // the wait runs out

    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(parts.advice).toBeNull();
  });

  it("uses the new advice once the stale copy has been rebuilt", async () => {
    const fresh = { by_leaf: { "1": { concept: "Snell's law" } } };
    state.sheet = { advice: ADVICE, advice_status: "stale" };
    state.rpc.mockImplementation(async () => {
      state.sheet = { advice: fresh, advice_status: "ready" };
      return { data: { status: "ready" }, error: null };
    });
    expect((await run()).advice).toEqual(fresh);
  });

  it("does not ask at all for a copy whose advice is already built", async () => {
    state.sheet = { advice: ADVICE, advice_status: "ready" };
    const parts = await run();

    expect(state.rpc).not.toHaveBeenCalled();      // a copy that has its advice costs nothing to download
    expect(parts.advice).toEqual(ADVICE);
  });

  it("does not ask while a build is already running", async () => {
    state.sheet = { advice: null, advice_status: "building" };
    await run({ waitMs: 0 });
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe("when the advice does not arrive", () => {
  it("gives up after the wait and returns no advice instead of throwing", async () => {
    state.sheet = { advice: null, advice_status: "building" };
    const onWait = vi.fn();
    // a real (short) wait: the budget is 50ms and each pause is 60ms, so exactly one pause happens
    const parts = await freshAdvancedParts("session", "sheet", {
      waitMs: 50, onWait, sleep: () => new Promise(r => setTimeout(r, 60)),
    });

    expect(parts.advice).toBeNull();
    expect(onWait).toHaveBeenCalledTimes(1);
  });

  it("does not announce a wait that is not going to happen", async () => {
    state.sheet = { advice: null, advice_status: "building" };
    const onWait = vi.fn();
    await run({ waitMs: 0, onWait });
    expect(onWait).not.toHaveBeenCalled();
  });

  it("waits while it builds and returns the advice the moment it is ready", async () => {
    state.sheet = { advice: null, advice_status: "building" };
    let reads = 0;
    const parts = await freshAdvancedParts("session", "sheet", {
      sleep: async () => {
        if (++reads === 2) state.sheet = { advice: ADVICE, advice_status: "ready" };
      },
    });
    expect(parts.advice).toEqual(ADVICE);
    expect(reads).toBe(2);
  });

  it("returns the report parts when the request itself fails — a server without migration 54", async () => {
    state.rpc.mockResolvedValue({ data: null, error: { message: "could not find the function", code: "PGRST202" } });
    const parts = await run();

    expect(parts.advice).toBeNull();
    expect(parts.solutions).toEqual(state.session.solutions);      // the model answers still come through
  });
});

describe("telling the teacher", () => {
  it("says nothing when the report has its advice", () => {
    expect(adviceMissingNote({ advice: ADVICE, advice_status: "ready" })).toBeNull();
  });

  it("says the tips are not ready yet, and to download again", () => {
    const note = adviceMissingNote({ advice: null, advice_status: "building" })!;
    expect(note).toMatch(/aren't ready yet/);
    expect(note).toMatch(/again/);
  });

  it("says they could not be prepared when the build failed", () => {
    expect(adviceMissingNote({ advice: null, advice_status: "failed" })).toMatch(/couldn't be prepared/);
  });

  it("never claims anything about AI, and never hedges", () => {
    for (const status of ["none", "building", "failed", "stale"] as const) {
      expect(adviceMissingNote({ advice: null, advice_status: status })).not.toMatch(/\bAI\b|might|may |seems/i);
    }
  });
});
