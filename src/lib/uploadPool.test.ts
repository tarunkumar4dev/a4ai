import { describe, expect, it, vi } from "vitest";
import {
  createGate, createLatestWriter, isDuplicateUploadError, isTransientUploadError, mapPool, retryTransient,
} from "./uploadPool";

const tick = () => new Promise<void>(r => setTimeout(r, 0));
/** a promise the test settles by hand */
const deferred = <T = void>() => {
  let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

describe("mapPool", () => {
  it("never has more than `limit` in flight, and uses all of them", async () => {
    let inFlight = 0, peak = 0;
    const gates = Array.from({ length: 8 }, () => deferred());
    const run = mapPool(gates, 3, async (g) => {
      peak = Math.max(peak, ++inFlight);
      await g.promise;
      inFlight--;
    });
    await tick();
    expect(inFlight).toBe(3);
    gates.forEach(g => g.resolve());
    await run;
    expect(peak).toBe(3);
  });

  it("starts items in order and returns results in item order, not completion order", async () => {
    const started: number[] = [];
    const done = [deferred<string>(), deferred<string>(), deferred<string>()];
    const run = mapPool([0, 1, 2], 3, async i => { started.push(i); return done[i].promise; });
    await tick();
    done[2].resolve("c"); done[0].resolve("a"); done[1].resolve("b");     // finish backwards
    const out = await run;
    expect(started).toEqual([0, 1, 2]);
    expect(out.map(r => r.value)).toEqual(["a", "b", "c"]);
  });

  it("isolates failures: one bad item does not stop or reject the rest", async () => {
    const out = await mapPool([1, 2, 3, 4], 2, async n => { if (n === 2) throw new Error("boom"); return n * 10; });
    expect(out.map(r => r.ok)).toEqual([true, false, true, true]);
    expect((out[1].error as Error).message).toBe("boom");
    expect(out.filter(r => r.ok).map(r => r.value)).toEqual([10, 30, 40]);
  });

  it("reports each result as it settles, and a throwing callback does not stop the queue", async () => {
    const seen: number[] = [];
    const out = await mapPool([5, 6, 7], 1, async n => n, i => { seen.push(i); if (i === 0) throw new Error("ui"); });
    expect(seen).toEqual([0, 1, 2]);
    expect(out.every(r => r.ok)).toBe(true);
  });

  it("handles an empty list and a limit larger than the list", async () => {
    expect(await mapPool([], 3, async () => 1)).toEqual([]);
    expect((await mapPool([1], 10, async n => n))[0].value).toBe(1);
  });
});

describe("createGate", () => {
  it("lets only `limit` holders in at once and hands the slot to the next waiter", async () => {
    const gate = createGate(1);
    const order: string[] = [];
    const a = deferred();
    const first = gate.run(async () => { order.push("a:start"); await a.promise; order.push("a:end"); });
    const second = gate.run(async () => { order.push("b:start"); });
    await tick();
    expect(order).toEqual(["a:start"]);                          // b waits
    a.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(["a:start", "a:end", "b:start"]);
  });

  it("frees the slot when the work throws, and a release is idempotent", async () => {
    const gate = createGate(1);
    await expect(gate.run(async () => { throw new Error("x"); })).rejects.toThrow("x");
    await expect(gate.run(async () => "ok")).resolves.toBe("ok");
    const release = await gate.acquire();
    release(); release();                                         // second call must not free a slot twice
    const r1 = await gate.acquire();
    let secondIn = false;
    void gate.acquire().then(() => { secondIn = true; });
    await tick();
    expect(secondIn).toBe(false);
    r1();
  });
});

describe("createLatestWriter", () => {
  it("coalesces a burst into two writes and ends with the latest value", async () => {
    const writes: number[] = [];
    const gate = deferred();
    let first = true;
    const w = createLatestWriter<number>(async v => { writes.push(v); if (first) { first = false; await gate.promise; } });
    w.push(1);
    await tick();
    w.push(2); w.push(3); w.push(4);                              // while write(1) is still running
    gate.resolve();
    await w.flush();
    expect(writes).toEqual([1, 4]);
  });

  it("never runs two writes at the same time", async () => {
    let running = 0, peak = 0;
    const w = createLatestWriter<number>(async () => { peak = Math.max(peak, ++running); await tick(); running--; });
    for (let i = 0; i < 20; i++) { w.push(i); if (i % 5 === 0) await tick(); }
    await w.flush();
    expect(peak).toBe(1);
  });

  it("says when a write is running or waiting", async () => {
    const gate = deferred();
    const w = createLatestWriter<number>(async () => { await gate.promise; });
    expect(w.busy()).toBe(false);
    w.push(1);
    expect(w.busy()).toBe(true);
    gate.resolve();
    await w.flush();
    expect(w.busy()).toBe(false);
  });

  it("flush resolves at once when nothing was pushed", async () => {
    const write = vi.fn(async () => {});
    await createLatestWriter(write).flush();
    expect(write).not.toHaveBeenCalled();
  });

  it("retries a failed last write once at flush, then reports the error", async () => {
    const write = vi.fn(async () => { throw new Error("db down"); });
    const w = createLatestWriter<number>(write);
    w.push(1);
    await expect(w.flush()).rejects.toThrow("db down");
    expect(write).toHaveBeenCalledTimes(2);                       // the push + the one retry
  });

  it("a later good value supersedes an earlier failure (no error, no retry)", async () => {
    const seen: number[] = [];
    const w = createLatestWriter<number>(async v => { seen.push(v); if (v === 1) throw new Error("blip"); });
    w.push(1);
    await tick();
    w.push(2);
    await w.flush();
    expect(seen).toEqual([1, 2]);
  });

  it("a failed write that is healed by the flush retry succeeds", async () => {
    let calls = 0;
    const w = createLatestWriter<number>(async () => { if (++calls === 1) throw new Error("blip"); });
    w.push(1);
    await expect(w.flush()).resolves.toBeUndefined();
    expect(calls).toBe(2);
  });
});

describe("retryTransient", () => {
  const noWait = { delay: async () => {} };

  it("retries a transient failure and returns the first success", async () => {
    let n = 0;
    const out = await retryTransient(async () => { if (++n < 3) throw { status: 503 }; return "ok"; }, noWait);
    expect(out).toBe("ok");
    expect(n).toBe(3);
  });

  it("gives up after the retries and throws the last error", async () => {
    let n = 0;
    await expect(retryTransient(async () => { n++; throw { status: 500, message: "bad" }; }, { ...noWait, retries: 2 }))
      .rejects.toMatchObject({ message: "bad" });
    expect(n).toBe(3);
  });

  it("does not retry a refusal", async () => {
    let n = 0;
    await expect(retryTransient(async () => { n++; throw { status: 403 }; }, noWait)).rejects.toMatchObject({ status: 403 });
    expect(n).toBe(1);
  });

  it("waits longer each time and tells the callback the attempt number", async () => {
    const waits: number[] = []; const attempts: number[] = [];
    await retryTransient(async a => { attempts.push(a); if (a < 3) throw { status: 502 }; },
      { delay: async a => { waits.push(a); } });
    expect(waits).toEqual([1, 2]);
    expect(attempts).toEqual([1, 2, 3]);
  });
});

describe("error classification", () => {
  it("treats network drops, timeouts and 5xx / 408 / 429 as transient", () => {
    for (const e of [{ message: "Failed to fetch" }, { name: "StorageUnknownError", message: "Load failed" },
                     { originalError: { message: "NetworkError when attempting to fetch" } }, { statusCode: "503" },
                     { status: 500 }, { status: 408 }, { status: 429 }, new TypeError("fetch failed")]) {
      expect(isTransientUploadError(e)).toBe(true);
    }
  });
  it("does not retry auth, size, policy or bad-request refusals", () => {
    for (const e of [{ status: 400 }, { statusCode: "401" }, { status: 403, message: "row-level security" },
                     { status: 413 }, { status: 409 }, null, undefined, "x"]) {
      expect(isTransientUploadError(e)).toBe(false);
    }
  });
  it("recognises an already-existing object", () => {
    expect(isDuplicateUploadError({ statusCode: "409" })).toBe(true);
    expect(isDuplicateUploadError({ message: "The resource already exists" })).toBe(true);
    expect(isDuplicateUploadError({ status: 500, message: "boom" })).toBe(false);
    expect(isDuplicateUploadError(null)).toBe(false);
  });
});
