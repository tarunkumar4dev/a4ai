// Contest mode: the question bundle is downloaded early (encrypted) and opened only when the contest starts.
// prefetchBundle: one GET per (code, version), after a random 0-30 s wait so a whole class does not hit the server together.
// openBundle: AES-256-GCM (12-byte IV, 128-bit tag appended to the ciphertext, no additional data). Any failure -> null,
// and the caller falls back to /start without bundle_version.
import { getBackendApiBase } from "@/lib/apiBase";

export interface ContestBundle {
  v: string;
  alg: "AES-256-GCM";
  /** base64, 12 bytes */
  iv: string;
  /** base64, ciphertext with the 16-byte tag appended */
  ct: string;
}

export const MAX_PREFETCH_JITTER_MS = 30000;

export interface PrefetchOptions {
  /** wait before the request, in ms (default: random 0-30 s). Tests pass 0. */
  jitterMs?: number;
  /** replaces the wait itself (tests) */
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
}

// ciphertext kept in memory per "code:version"; the promise is stored so a second call never fetches again
const cache = new Map<string, Promise<ContestBundle | null>>();
const ready = new Map<string, ContestBundle>();

const keyOf = (code: string, version: string) => `${code}:${version}`;

function isBundle(x: any): x is ContestBundle {
  return !!x && typeof x === "object" && typeof x.v === "string" && x.alg === "AES-256-GCM" && typeof x.iv === "string" && typeof x.ct === "string";
}

/** Start (once) the download of the bundle. Resolves to the bundle, or null if it could not be fetched. Never rejects. */
export function prefetchBundle(code: string, version: string, opts: PrefetchOptions = {}): Promise<ContestBundle | null> {
  const k = keyOf(code, version);
  const existing = cache.get(k);
  if (existing) return existing;
  const p = (async () => {
    try {
      const wait = opts.jitterMs ?? Math.random() * MAX_PREFETCH_JITTER_MS;
      if (wait > 0) await (opts.sleep ? opts.sleep(wait) : new Promise<void>((r) => setTimeout(r, wait)));
      const f = opts.fetchImpl ?? fetch;
      const res = await f(`${getBackendApiBase()}/v1/contests/${encodeURIComponent(code)}/bundle?v=${encodeURIComponent(version)}`, { cache: "no-store" });
      if (!res.ok) return null;
      const body = await res.json();
      if (!isBundle(body) || body.v !== version) return null;
      ready.set(k, body);
      return body;
    } catch {
      return null;
    }
  })();
  cache.set(k, p);
  // a failed download may be tried again later; a good one is never fetched twice
  void p.then((b) => { if (!b && cache.get(k) === p) cache.delete(k); });
  return p;
}

/** The bundle if its download has finished, else null (never waits). */
export function getPrefetchedBundle(code: string, version: string): ContestBundle | null {
  return ready.get(keyOf(code, version)) ?? null;
}

/** Forget what was kept (after the contest starts, or in tests). */
export function clearPrefetchedBundles(): void {
  cache.clear();
  ready.clear();
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Decrypt a bundle with the key from /start. Returns the questions, or null on ANY problem
 * (wrong key, damaged data, unknown algorithm, no WebCrypto, bundle version not the expected one).
 * expectedVersion: the version the caller asked for; a different bundle.v (or a different "v" inside) gives null.
 */
export async function openBundle<Q = unknown>(bundle: ContestBundle | null | undefined, keyB64: string, expectedVersion?: string): Promise<Q[] | null> {
  try {
    if (!isBundle(bundle)) return null;
    if (expectedVersion !== undefined && bundle.v !== expectedVersion) return null;
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const keyBytes = b64ToBytes(keyB64);
    const iv = b64ToBytes(bundle.iv);
    if (keyBytes.length !== 32 || iv.length !== 12) return null;
    const key = await subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"]);
    const plain = await subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, b64ToBytes(bundle.ct));
    const parsed = JSON.parse(new TextDecoder().decode(plain));
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.questions)) return null;
    if (parsed.v !== bundle.v) return null;   // the sealed version must be the one on the envelope
    return parsed.questions as Q[];
  } catch {
    return null;
  }
}
