// src/lib/buildVersion.ts — never make a PDF with an old build (D6, fix/marked-copy-render).
//
// A tab opened before a deploy keeps running the code it loaded: a marked copy it builds hours later carries the old
// wording (the incident PDF still said "Needs review" after fix/remove-ai-unsure-labels was live). Every build knows
// its own id (__A4AI_BUILD_ID__, vite.config.ts) and publishes it as /version.json. Before any PDF is generated in the
// browser, ensureLatestBuild() reads the live id: when a newer build is live, the page reloads (the browser picks up
// the new code) and the PDF is not made with the old one — the teacher downloads again after the reload.
//
// Never in the way:
//   * dev / tests ("dev" build id), version.json missing or unreachable, a slow network (3 s) → the PDF is made
//   * a contest attempt is never reloaded (same rule as chunkReload.ts)
//   * one reload per live build per tab: if the new build is still not served after it (CDN lag), the PDF is made

import { toast } from "sonner";
import { isContestActive } from "./contestGuard";

declare const __A4AI_BUILD_ID__: string | undefined;

/** This build's id: the commit on Vercel; "dev" under vite dev and vitest (no check then). */
export const BUILD_ID: string = typeof __A4AI_BUILD_ID__ === "string" && __A4AI_BUILD_ID__ ? __A4AI_BUILD_ID__ : "dev";

const RELOAD_KEY = "a4ai:build-reload";
export const VERSION_TIMEOUT_MS = 3000;

export class StaleBuildError extends Error {
  constructor() {
    super("a4ai was just updated. The page is reloading — download again in a moment.");
    this.name = "StaleBuildError";
  }
}

/** The live build's id from /version.json (never cached), or null when it can't be read. */
export async function liveBuildId(fetchImpl: typeof fetch = fetch, timeoutMs = VERSION_TIMEOUT_MS): Promise<string | null> {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`/version.json?t=${Date.now()}`, { cache: "no-store", signal: ctrl?.signal });
    if (!res.ok) return null;
    const body = await res.json() as { build?: unknown };
    return typeof body?.build === "string" && body.build ? body.build : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface EnsureDeps {
  current?: string;
  fetchImpl?: typeof fetch;
  reload?: () => void;
  notify?: (message: string) => void;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
}

/** Before generating a PDF: resolves when this tab runs the live build (or the check can't tell); when a newer build
 *  is live it reloads the page and rejects with StaleBuildError so nothing is generated with the old code. */
export async function ensureLatestBuild(deps: EnsureDeps = {}): Promise<void> {
  const current = deps.current ?? BUILD_ID;
  if (current === "dev") return;
  const live = await liveBuildId(deps.fetchImpl ?? fetch);
  if (!live || live === current) return;
  if (isContestActive()) return;
  let storage: EnsureDeps["storage"] = null;
  try { storage = deps.storage !== undefined ? deps.storage : window.sessionStorage; } catch { storage = null; }
  try {
    if (storage?.getItem(RELOAD_KEY) === live) return;     // reloaded for this build already and still served the old one
    storage?.setItem(RELOAD_KEY, live);
  } catch {
    return;                                                // storage blocked: don't risk a reload loop
  }
  const err = new StaleBuildError();
  (deps.notify ?? ((m: string) => { toast.info(m); }))(err.message);
  (deps.reload ?? (() => window.location.reload()))();
  throw err;
}
