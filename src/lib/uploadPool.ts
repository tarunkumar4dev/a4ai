// src/lib/uploadPool.ts
// Small, dependency-free building blocks for uploading many pages quickly and safely (Check Copies): a bounded worker
// pool that keeps the order of the results, a gate for work that must not overlap, a writer that coalesces database
// saves, and a retry for the network errors a school Wi-Fi throws. Pure on purpose: tested without a browser.

/** Uploads in flight at once. Three keeps a phone's radio busy without starving the page (same as the student link). */
export const UPLOAD_PARALLEL = 3;

// `error` / `value` are on both sides (as undefined) so callers can read them without narrowing: the project does not
// use strictNullChecks, where a boolean discriminant does not narrow.
export type Settled<R> = { ok: true; value: R; error?: undefined } | { ok: false; error: unknown; value?: undefined };

/**
 * Runs `fn` over `items` with at most `limit` in flight. Items START in order; results come back in item order, not
 * completion order. Never rejects: one failing item does not stop the others. `onSettled` fires as each finishes.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  onSettled?: (index: number, result: Settled<R>) => void,
): Promise<Settled<R>[]> {
  const out: Settled<R>[] = new Array(items.length);
  let next = 0;
  const runner = async () => {
    while (next < items.length) {
      const i = next++;
      let result: Settled<R>;
      try {
        result = { ok: true, value: await fn(items[i], i) };
      } catch (error) {
        result = { ok: false, error };
      }
      out[i] = result;
      try { onSettled?.(i, result); } catch { /* a faulty callback must not stop the queue */ }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, runner));
  return out;
}

/** A semaphore: `acquire()` resolves with a release function once fewer than `limit` holders are inside. */
export function createGate(limit: number) {
  let inside = 0;
  const waiting: (() => void)[] = [];
  const acquire = async (): Promise<() => void> => {
    if (inside >= limit) await new Promise<void>(resolve => waiting.push(resolve));
    else inside++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const handoff = waiting.shift();
      if (handoff) handoff();             // the slot passes straight to the next waiter
      else inside--;
    };
  };
  /** run `fn` while holding a slot */
  const run = async <T,>(fn: () => Promise<T>): Promise<T> => {
    const release = await acquire();
    try { return await fn(); } finally { release(); }
  };
  return { acquire, run };
}

/**
 * Saves the latest value with at most ONE write in flight. Values pushed while a write runs replace each other, so
 * ten uploads that finish together cost two database round trips, not ten. `flush()` resolves when the last pushed
 * value is stored; if the last write failed it tries once more, then throws that error.
 */
export function createLatestWriter<T>(write: (value: T) => Promise<void>) {
  let pending: { value: T } | null = null;
  let failed: { value: T } | null = null;
  let loop: Promise<void> | null = null;

  const drain = async () => {
    while (pending) {
      const { value } = pending;
      pending = null;
      try {
        await write(value);
        failed = null;
      } catch {
        failed = { value };               // a newer push supersedes it; flush() retries it otherwise
      }
    }
  };
  const start = () => {
    if (!loop) loop = drain().finally(() => { loop = null; if (pending) start(); });
    return loop;
  };

  return {
    push(value: T) { pending = { value }; failed = null; void start(); },
    /** a write is running or waiting */
    busy: () => loop !== null || pending !== null,
    async flush(): Promise<void> {
      while (loop) await loop;
      if (failed) {
        const { value } = failed;
        failed = null;
        await write(value);               // one more try; a second failure is the caller's to report
      }
    },
  };
}

export interface RetryOptions {
  /** extra tries after the first (default 2) */
  retries?: number;
  isTransient?: (error: unknown) => boolean;
  /** wait before try number `attempt` (1-based); injectable so tests do not sleep */
  delay?: (attempt: number) => Promise<void>;
}

const backoff = (attempt: number) =>
  new Promise<void>(resolve => setTimeout(resolve, 400 * 2 ** (attempt - 1) + Math.random() * 250));

/** Runs `fn`; a transient failure is retried with a growing wait, anything else is thrown at once. */
export async function retryTransient<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 2;
  const isTransient = opts.isTransient ?? isTransientUploadError;
  const delay = opts.delay ?? backoff;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt > retries || !isTransient(error)) throw error;
      await delay(attempt);
    }
  }
}

type StorageErrorLike = { message?: unknown; status?: unknown; statusCode?: unknown; name?: unknown; originalError?: unknown };
const statusOf = (e: StorageErrorLike): number => {
  const n = Number(e.statusCode ?? e.status);
  return Number.isFinite(n) ? n : 0;
};

/** A dropped connection, a timeout, a busy server: worth another try. A refusal (auth, size, policy) is not. */
export function isTransientUploadError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as StorageErrorLike;
  const status = statusOf(e);
  if (status) return status >= 500 || status === 408 || status === 429;
  // no HTTP status at all: the request never got an answer (offline, reset, DNS, CORS-hidden 5xx)
  const text = `${String(e.message ?? "")} ${String((e.originalError as StorageErrorLike | undefined)?.message ?? "")}`;
  return /failed to fetch|network|load failed|timed? ?out|connection|ECONN|aborted|fetch/i.test(text) || e.name === "TypeError";
}

/** "The resource already exists": after a retry this means the earlier try did reach the server. */
export function isDuplicateUploadError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as StorageErrorLike;
  return statusOf(e) === 409 || /already exists|duplicate/i.test(String(e.message ?? ""));
}
