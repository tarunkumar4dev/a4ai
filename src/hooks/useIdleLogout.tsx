// src/hooks/useIdleLogout.ts
import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabaseClient";

const MIN_RESUME_CHECKS = 5;
const SLEEP_GAP_MS = 5_000;

type Opts = {
  /** Explicit opt-in only (e.g. shared/kiosk terminals); disabled by default for normal 7-day sessions. */
  enabled?: boolean;
  /** ms of visible inactivity before local logout when enabled; default 12 min */
  timeoutMs?: number;
  /** warn user before logout (ms before) */
  warnBeforeMs?: number;
  onWarn?: () => void;
  onLogout?: () => void;
};

export function useIdleLogout({
  enabled = false,
  timeoutMs = 12 * 60 * 1000, // 12 min
  warnBeforeMs = 60 * 1000,   // 1 min warning
  onWarn,
  onLogout,
}: Opts = {}) {
  const lastActiveRef = useRef<number>(Date.now());
  const lastTickRef = useRef<number>(Date.now());
  const warnedRef = useRef(false);
  const pausedRef = useRef(false);
  const postResumeChecksRef = useRef<number>(MIN_RESUME_CHECKS);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const nowInit = Date.now();
    lastActiveRef.current = nowInit;
    lastTickRef.current = nowInit;
    warnedRef.current = false;
    pausedRef.current = typeof document !== "undefined" && document.visibilityState !== "visible";
    postResumeChecksRef.current = pausedRef.current ? 0 : MIN_RESUME_CHECKS;

    const markActive = () => {
      const now = Date.now();
      lastActiveRef.current = now;
      lastTickRef.current = now;
      warnedRef.current = false;
    };

    // visibilitychange only dispatches on `document`, never `window`
    const handleVisibilityChange = () => {
      const now = Date.now();
      lastTickRef.current = now;
      if (document.visibilityState !== "visible") {
        pausedRef.current = true;
        postResumeChecksRef.current = 0;
        return;
      }
      // Returning from hidden/sleep: reset active baseline and require MIN_RESUME_CHECKS visible ticks
      pausedRef.current = false;
      postResumeChecksRef.current = 0;
      lastActiveRef.current = now;
      warnedRef.current = false;
    };

    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, markActive, { passive: true }));
    document.addEventListener("visibilitychange", handleVisibilityChange, { passive: true });

    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      const now = Date.now();
      const hidden = typeof document !== "undefined" && document.visibilityState !== "visible";

      if (hidden) {
        pausedRef.current = true;
        postResumeChecksRef.current = 0;
        lastTickRef.current = now;
        rafRef.current = window.requestAnimationFrame(tick);
        return;
      }

      // A large frame gap means the tab was suspended or device was asleep — treat as resume, never active idle
      if (pausedRef.current || now - lastTickRef.current > SLEEP_GAP_MS) {
        pausedRef.current = false;
        postResumeChecksRef.current = 0;
        lastActiveRef.current = now;
        warnedRef.current = false;
        lastTickRef.current = now;
        rafRef.current = window.requestAnimationFrame(tick);
        return;
      }

      lastTickRef.current = now;
      if (postResumeChecksRef.current < MIN_RESUME_CHECKS) {
        postResumeChecksRef.current += 1;
        lastActiveRef.current = now;
        rafRef.current = window.requestAnimationFrame(tick);
        return;
      }

      const idleFor = now - lastActiveRef.current;

      if (!warnedRef.current && idleFor >= timeoutMs - warnBeforeMs) {
        warnedRef.current = true;
        onWarn?.();
      }

      if (idleFor >= timeoutMs) {
        try {
          await supabase.auth.signOut({ scope: "local" });
        } finally {
          onLogout?.();
        }
        return; // stop after logout
      }

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      events.forEach((e) => window.removeEventListener(e, markActive));
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [enabled, timeoutMs, warnBeforeMs, onWarn, onLogout]);
}
