// Contest mode: the attempt runs in full screen. Pure DOM helpers (no React), written against an injectable `Document`
// so they can be tested without a browser.
//
//   enterFullscreen   asks the browser for full screen. It MUST be called synchronously inside the Start / Continue tap
//                     (a user gesture); it never rejects: false = refused or not supported (iPhone Safari, a blocked
//                     permission policy ...). A student on such a device is never blocked, only not held to full screen.
//   exitFullscreen    leaves full screen (end of the attempt); never rejects.
//   createFullscreenGuard   remembers whether the attempt is "in full screen" and tells apart a real exit from the
//                     browser's repeated events. check() re-reads the real state, so it can be called from
//                     fullscreenchange, blur, focus and visibilitychange alike (a missed event is caught by the next one).

type FsDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

export const FULLSCREEN_EVENTS = ["fullscreenchange", "webkitfullscreenchange"] as const;

/** how long to wait for the change event after the old prefixed API (it returns no promise) */
export const PREFIXED_WAIT_MS = 1000;

export function isFullscreen(doc: Document = document): boolean {
  return !!(doc.fullscreenElement || (doc as FsDocument).webkitFullscreenElement);
}

/** The browser can do full screen for a page (and has not been told not to). */
export function fullscreenSupported(doc: Document = document): boolean {
  const el = doc.documentElement as FsElement | null;
  if (!el) return false;
  const enabled = (doc.fullscreenEnabled as boolean | undefined) ?? (doc as FsDocument).webkitFullscreenEnabled;
  if (enabled === false) return false;
  return typeof el.requestFullscreen === "function" || typeof el.webkitRequestFullscreen === "function";
}

/** calls cb on every full-screen change (standard and prefixed event); returns the unsubscribe */
export function onFullscreenChange(cb: () => void, doc: Document = document): () => void {
  for (const e of FULLSCREEN_EVENTS) doc.addEventListener(e, cb);
  return () => { for (const e of FULLSCREEN_EVENTS) doc.removeEventListener(e, cb); };
}

function settle(doc: Document, request: unknown, waitMs: number): Promise<boolean> {
  if (request && typeof (request as Promise<void>).then === "function") {
    return (request as Promise<void>).then(() => true, () => false);
  }
  // the old prefixed API returns nothing: the change event (or its absence) is the answer
  return new Promise<boolean>((resolve) => {
    let done = false;
    let off: () => void = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      off();
      if (timer !== undefined) clearTimeout(timer);
      resolve(isFullscreen(doc));
    };
    off = onFullscreenChange(finish, doc);
    timer = setTimeout(finish, waitMs);
  });
}

/**
 * Full screen for the whole page. Call it first thing in the tap's handler, before any await: browsers only allow it
 * during a user gesture. true = the page is in full screen; false = refused or not supported. Never rejects.
 */
export function enterFullscreen(doc: Document = document, waitMs: number = PREFIXED_WAIT_MS): Promise<boolean> {
  try {
    if (isFullscreen(doc)) return Promise.resolve(true);
    if (!fullscreenSupported(doc)) return Promise.resolve(false);
    const el = doc.documentElement as FsElement;
    const request = typeof el.requestFullscreen === "function"
      ? el.requestFullscreen({ navigationUI: "hide" })
      : el.webkitRequestFullscreen!();
    return settle(doc, request, waitMs).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

/** Leave full screen (the attempt is over). Does nothing when the page is not in full screen. Never rejects. */
export function exitFullscreen(doc: Document = document): Promise<void> {
  try {
    if (!isFullscreen(doc)) return Promise.resolve();
    const out = typeof doc.exitFullscreen === "function" ? doc.exitFullscreen() : (doc as FsDocument).webkitExitFullscreen?.();
    return Promise.resolve(out).then(() => undefined, () => undefined);
  } catch {
    return Promise.resolve();
  }
}

export interface FullscreenGuardOptions {
  isFullscreen: () => boolean;
  /** the attempt was in full screen and is not any more (called once per exit) */
  onExit: () => void;
  /** the attempt is back in full screen after an exit (called once per return) */
  onEnter: () => void;
}

export interface FullscreenGuard {
  /** start watching. Armed only if the page is in full screen right now: a device that refused full screen is never held to it. */
  arm(): boolean;
  /** stop watching (attempt over, replaced by another device): later exits are ignored */
  disarm(): void;
  /** re-read the real state; fires onExit / onEnter when it changed since the last check */
  check(): void;
  readonly armed: boolean;
  /** the last state seen */
  readonly inside: boolean;
}

export function createFullscreenGuard(opts: FullscreenGuardOptions): FullscreenGuard {
  let armed = false;
  let inside = false;
  return {
    arm() {
      inside = opts.isFullscreen();
      armed = inside;
      return armed;
    },
    disarm() { armed = false; },
    check() {
      if (!armed) return;
      const now = opts.isFullscreen();
      if (inside && !now) { inside = false; opts.onExit(); }
      else if (!inside && now) { inside = true; opts.onEnter(); }
    },
    get armed() { return armed; },
    get inside() { return inside; },
  };
}
