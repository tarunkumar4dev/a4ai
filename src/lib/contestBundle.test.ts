import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getBackendApiBase } from "@/lib/apiBase";
import { clearPrefetchedBundles, getPrefetchedBundle, openBundle, prefetchBundle, type ContestBundle } from "./contestBundle";

// jsdom may not ship crypto.subtle: use node's WebCrypto
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

// Cross-repo vector, produced by the backend
const KEY = new Uint8Array(32).map((_, i) => i);
const KEY_B64 = btoa(String.fromCharCode(...KEY));
const IV = new Uint8Array(12).map((_, i) => 0xa0 + i);
const IV_B64 = "oKGio6Slpqeoqaqr";
const PLAIN = '{"v":"t","questions":[]}';
const CT_B64 = "nToKD3/pdp1OR/amYgm0tx/CKjKo7B8RS/x5SRH+cf2CZJ2rLjyhtw==";
const bundle: ContestBundle = { v: "t", alg: "AES-256-GCM", iv: IV_B64, ct: CT_B64 };

const toB64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));

describe("bundle crypto: backend test vector", () => {
  it("plaintext is the 24 exact bytes", () => {
    expect(new TextEncoder().encode(PLAIN).length).toBe(24);
    expect(btoa(String.fromCharCode(...IV))).toBe(IV_B64);
  });

  it("WebCrypto encrypt gives the identical ciphertext", async () => {
    const key = await crypto.subtle.importKey("raw", KEY, { name: "AES-GCM" }, false, ["encrypt"]);
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: IV, tagLength: 128 }, key, new TextEncoder().encode(PLAIN));
    expect(toB64(ct)).toBe(CT_B64);
  });

  it("openBundle decrypts it back", async () => {
    expect(await openBundle(bundle, KEY_B64)).toEqual([]);
    expect(await openBundle(bundle, KEY_B64, "t")).toEqual([]);
  });

  it("returns the questions of a real bundle", async () => {
    const key = await crypto.subtle.importKey("raw", KEY, { name: "AES-GCM" }, false, ["encrypt"]);
    const qs = [{ id: "q1", text: "2+2?", options: ["3", "4"] }];
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: IV, tagLength: 128 }, key, new TextEncoder().encode(JSON.stringify({ v: "t", questions: qs })));
    expect(await openBundle({ ...bundle, ct: toB64(ct) }, KEY_B64)).toEqual(qs);
  });

  it("a wrong key gives null", async () => {
    const wrong = btoa(String.fromCharCode(...KEY.map((b) => b ^ 1)));
    expect(await openBundle(bundle, wrong)).toBeNull();
  });

  it("a version mismatch gives null", async () => {
    expect(await openBundle(bundle, KEY_B64, "other")).toBeNull();
    expect(await openBundle({ ...bundle, v: "other" }, KEY_B64)).toBeNull();   // sealed "t" is not the envelope's "other"
  });

  it("damaged or malformed input gives null, never throws", async () => {
    expect(await openBundle({ ...bundle, ct: CT_B64.replace("nToK", "nToJ") }, KEY_B64)).toBeNull();
    expect(await openBundle({ ...bundle, ct: "!!not base64!!" }, KEY_B64)).toBeNull();
    expect(await openBundle({ ...bundle, iv: "AAAA" }, KEY_B64)).toBeNull();
    expect(await openBundle({ ...bundle, alg: "AES-128-CBC" as any }, KEY_B64)).toBeNull();
    expect(await openBundle(bundle, "short")).toBeNull();
    expect(await openBundle(bundle, "")).toBeNull();
    expect(await openBundle(null, KEY_B64)).toBeNull();
  });
});

describe("bundle prefetch", () => {
  beforeEach(() => clearPrefetchedBundles());
  const ok = () => vi.fn(async () => new Response(JSON.stringify(bundle), { status: 200 }));

  it("fetches GET /contests/{code}/bundle?v= once and keeps it in memory", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(bundle), { status: 200 }));
    const got = await prefetchBundle("ABC123", "t", { jitterMs: 0, fetchImpl: f as any });
    expect(got).toEqual(bundle);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe(`${getBackendApiBase()}/v1/contests/ABC123/bundle?v=t`);
    // second and concurrent calls do not fetch again
    await prefetchBundle("ABC123", "t", { jitterMs: 0, fetchImpl: f as any });
    await Promise.all([prefetchBundle("ABC123", "t", { fetchImpl: f as any }), prefetchBundle("ABC123", "t", { fetchImpl: f as any })]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(getPrefetchedBundle("ABC123", "t")).toEqual(bundle);
    expect(getPrefetchedBundle("ABC123", "other")).toBeNull();
  });

  it("waits the injected jitter before the request, and the default jitter is within 0-30 s", async () => {
    const f = ok();
    const sleep = vi.fn(async () => {});
    await prefetchBundle("J1", "t", { jitterMs: 12345, sleep, fetchImpl: f as any });
    expect(sleep).toHaveBeenCalledWith(12345);
    const order: string[] = [];
    const s2 = vi.fn(async (ms: number) => { order.push(`sleep ${ms}`); });
    const f2 = vi.fn(async () => { order.push("fetch"); return new Response(JSON.stringify(bundle)); });
    await prefetchBundle("J2", "t", { sleep: s2, fetchImpl: f2 as any });
    expect(order[0]).toMatch(/^sleep /);
    expect(order[1]).toBe("fetch");
    const ms = Number(order[0].slice(6));
    expect(ms).toBeGreaterThanOrEqual(0);
    expect(ms).toBeLessThanOrEqual(30000);
  });

  it("a failed download gives null and may be tried again; a wrong version in the answer is refused", async () => {
    const bad = vi.fn(async () => new Response("no", { status: 404 }));
    expect(await prefetchBundle("F1", "t", { jitterMs: 0, fetchImpl: bad as any })).toBeNull();
    await Promise.resolve();
    const f = ok();
    expect(await prefetchBundle("F1", "t", { jitterMs: 0, fetchImpl: f as any })).toEqual(bundle);
    expect(await prefetchBundle("F2", "zzz", { jitterMs: 0, fetchImpl: f as any })).toBeNull();   // answer says v "t"
    const boom = vi.fn(async () => { throw new Error("offline"); });
    expect(await prefetchBundle("F3", "t", { jitterMs: 0, fetchImpl: boom as any })).toBeNull();
  });
});
