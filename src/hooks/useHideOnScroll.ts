// Hides a floating control while the page scrolls down and brings it back on scroll up or when scrolling stops
// (FloatingMic on phones). Listens in the capture phase on document, so it sees scrolls of <main>, the test
// generator's own scroll box and the window alike. `keep` = never hide (e.g. while listening or speaking).
import { useEffect, useRef, useState } from "react";

/** px of downward movement before hiding / upward before showing — ignores jitter and rubber-banding */
export const SCROLL_HIDE_THRESHOLD = 8;
/** ms after the last scroll event: scrolling has stopped → show again */
export const SCROLL_STOP_MS = 600;

/** Pure step: given the last and current scroll offset, should the control be hidden? null = no decision yet. */
export function nextHidden(prevTop: number, top: number, hidden: boolean): boolean {
  const d = top - prevTop;
  if (top <= 0) return false; // at the top: always visible
  if (d > SCROLL_HIDE_THRESHOLD) return true;
  if (d < -SCROLL_HIDE_THRESHOLD) return false;
  return hidden;
}

export function useHideOnScroll(keep: boolean): boolean {
  const [hidden, setHidden] = useState(false);
  const last = useRef(new WeakMap<EventTarget, number>());
  const stopTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keepRef = useRef(keep);
  keepRef.current = keep;

  useEffect(() => {
    if (keep) setHidden(false);
  }, [keep]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onScroll = (e: Event) => {
      const t = e.target;
      const el = t === document || t === document.documentElement ? document.scrollingElement : (t as Element | null);
      if (!el || !(el instanceof Element)) return;
      const top = el.scrollTop;
      const prev = last.current.get(el) ?? top;
      last.current.set(el, top);
      clearTimeout(stopTimer.current);
      stopTimer.current = setTimeout(() => setHidden(false), SCROLL_STOP_MS);
      if (keepRef.current) return;
      setHidden((h) => nextHidden(prev, top, h));
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true } as EventListenerOptions);
      clearTimeout(stopTimer.current);
    };
  }, []);

  return hidden && !keep;
}
