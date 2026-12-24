// D6: a tab running an old build must not make a PDF — it reloads onto the live build first.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const contest = vi.hoisted(() => ({ active: false }));
vi.mock("./contestGuard", () => ({ isContestActive: () => contest.active }));

import { ensureLatestBuild, liveBuildId, StaleBuildError, BUILD_ID } from "./buildVersion";

function store(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}
const serving = (build: string | null, status = 200) => vi.fn(async () => (
  { ok: status === 200, json: async () => (build == null ? {} : { build }) } as unknown as Response));

afterEach(() => { contest.active = false; });

describe("ensureLatestBuild", () => {
  it("the live build: the PDF is made, nothing reloads", async () => {
    const reload = vi.fn();
    await expect(ensureLatestBuild({ current: "abc123", fetchImpl: serving("abc123"), reload, storage: store() })).resolves.toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
  });

  it("a newer build is live: the page reloads and no PDF is made with the old code", async () => {
    const reload = vi.fn();
    const notify = vi.fn();
    const s = store();
    await expect(ensureLatestBuild({ current: "old111", fetchImpl: serving("new222"), reload, notify, storage: s }))
      .rejects.toBeInstanceOf(StaleBuildError);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/reloading/i));
    expect(s.m.get("a4ai:build-reload")).toBe("new222");
  });

  it("reloads once per live build: still old after the reload (CDN lag) → the PDF is made", async () => {
    const reload = vi.fn();
    const s = store({ "a4ai:build-reload": "new222" });
    await expect(ensureLatestBuild({ current: "old111", fetchImpl: serving("new222"), reload, storage: s })).resolves.toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
    // …but a build newer still gets its own reload
    await expect(ensureLatestBuild({ current: "old111", fetchImpl: serving("new333"), reload, notify: () => {}, storage: s }))
      .rejects.toBeInstanceOf(StaleBuildError);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("can't tell (no version.json, 404, offline, junk) → never in the way", async () => {
    const reload = vi.fn();
    for (const fetchImpl of [serving(null), serving("x", 404), vi.fn(async () => { throw new TypeError("offline"); })]) {
      await expect(ensureLatestBuild({ current: "old111", fetchImpl: fetchImpl as never, reload, storage: store() })).resolves.toBeUndefined();
    }
    expect(reload).not.toHaveBeenCalled();
  });

  it("dev builds and tests skip the check entirely", async () => {
    const fetchImpl = serving("new222");
    await ensureLatestBuild({ current: "dev", fetchImpl, reload: vi.fn() });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(BUILD_ID).toBe("dev");                      // vitest has no __A4AI_BUILD_ID__
  });

  it("never reloads a contest attempt", async () => {
    contest.active = true;
    const reload = vi.fn();
    await expect(ensureLatestBuild({ current: "old111", fetchImpl: serving("new222"), reload, storage: store() })).resolves.toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
  });

  it("storage blocked: no reload (a loop can't be ruled out)", async () => {
    const reload = vi.fn();
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    await expect(ensureLatestBuild({ current: "old111", fetchImpl: serving("new222"), reload, storage: blocked })).resolves.toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reads version.json uncached", async () => {
    const fetchImpl = serving("abc");
    expect(await liveBuildId(fetchImpl as never)).toBe("abc");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/^\/version\.json\?t=\d+$/);
    expect(init.cache).toBe("no-store");
  });
});

// ── every PDF the browser makes runs the check first ──

describe("every PDF path checks the build first", () => {
  it("no file makes a PDF with jsPDF without calling ensureLatestBuild", () => {
    const root = join(__dirname, "..");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n)) files.push(p);
      }
    };
    walk(root);
    // pdfCompress.ts re-encodes a PDF the teacher uploads (smaller pages, same content): no wording of ours in it
    const EXEMPT = new Set(["lib/pdfCompress.ts"]);
    const makers = files.filter(f => /import\(\s*["']jspdf["']\s*\)|from\s+["']jspdf["']/.test(readFileSync(f, "utf8")));
    expect(makers.length).toBeGreaterThanOrEqual(5);
    const unguarded = makers
      .map(f => relative(root, f).replace(/\\/g, "/"))
      .filter(f => !EXEMPT.has(f) && !readFileSync(join(root, f), "utf8").includes("ensureLatestBuild("));
    expect(unguarded).toEqual([]);
  });
});
