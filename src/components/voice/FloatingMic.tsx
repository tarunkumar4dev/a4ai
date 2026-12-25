// src/components/voice/FloatingMic.tsx
// Floating voice button for the a4ai agent (staff dashboards, phones only).
// Features:
// - Design tokens: ink circle with an accent ring at rest (the colour picker reaches it); no glow, halo or ripples.
//   Each state has its own icon AND a text label (not colour alone): listening, thinking, speaking, voice
//   unavailable, mic blocked.
// - 56px circle. Institute / HOD: docked at the centre of their bottom nav. Teacher and other routes: bottom-right,
//   left of the help bubble. z-45: below every modal, menu, drawer and bottom action bar (z-50+).
// - Long-press (380ms) to pick up and drag; a plain tap always opens the agent sheet
// - Magnetic snapping to the nearest screen edge or back to the bottom dock on release
// - Audio-reactive animation rings and state indicators (idle, listening, processing, speaking)
// - Architectural obstruction hiding: smoothly vanishes when the mobile sidebar / drawer opens
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useHideOnScroll } from "@/hooks/useHideOnScroll";
import { AlertTriangle, Loader2, Mic, MicOff, Volume2 } from "lucide-react";
import { useVoiceConfig } from "@/lib/voice/useVoiceConfig";
import { recordingSupported } from "@/lib/voice/ptt";
import {
  requestVoiceStart,
  useVoiceAgentObstructed,
  useVoiceStatus,
  type VoiceStatus,
} from "@/lib/voice/surface";

interface FloatingMicProps {
  uid: string | null;
  onOpen: () => void;
  /**
   * Where the docked mic sits.
   * - "center" (default): bottom-center, above the 5-slot mobile nav on Institute / HOD.
   * - "right": bottom-right, tucked to the left of the help bot on Teacher dashboard where
   *   there is no bottom nav and a center-docked mic would overlap page CTAs like "Create Test".
   */
  dockVariant?: "center" | "right";
}

const BUTTON_SIZE = 56; // px
// routes with a 5-slot bottom nav, where the mic sits in its centre notch
const BOTTOM_NAV_ROUTES = /^\/(institute|hod)(\/|$)/;
// routes whose phone layout has a fixed bottom action bar (Generate / New check / Done & next…): the mic sits
// above it instead of on its right-hand button (TestGeneratorForm, GeneratedTestView, checker/*, TestBuilderPage)
const ACTION_BAR_ROUTES = /^\/dashboard\/(test-generator|test-builder)(\/|$)/;
const ACTION_BAR_CLEARANCE_PX = 96;
// A short, deliberate press before the mic can be dragged. A tap never moves it; a scroll never
// moves it; only a hold. Matches the Zomato / Material "pick up" gesture.
const LONG_PRESS_MS = 380;
// If the finger moves more than this before the long-press timer fires, cancel the pick-up and
// let the browser treat the gesture as a scroll instead.
const PRE_HOLD_SLOP = 10;
const SAFE_MARGIN_X = 14;
const SAFE_TOP = 64; // below mobile sticky header
// Space the docked mic reserves at the bottom of the viewport. Institute + HOD have a 5-slot
// bottom nav (~56px tall + safe-area); the mic sits visually on top of it as a Zomato-style notch.
// Teacher dashboard has no bottom nav → the mic just floats a bit higher than before.
const DOCK_BOTTOM_PX = 32;

export default function FloatingMic({ uid, onOpen, dockVariant: dockProp = "center" }: FloatingMicProps) {
  const { pathname } = useLocation();
  // centre only where there is a bottom nav to sit on; elsewhere a centred mic covered page buttons (teacher Home)
  const dockVariant = dockProp === "center" && BOTTOM_NAV_ROUTES.test(pathname) ? "center" : "right";
  const dockBottomPx = ACTION_BAR_ROUTES.test(pathname) ? ACTION_BAR_CLEARANCE_PX : 12;
  const canRecord = recordingSupported();
  const config = useVoiceConfig(canRecord ? uid : null);
  const isObstructed = useVoiceAgentObstructed();
  const voiceStatus: VoiceStatus = useVoiceStatus();

  // Position coordinates: null means default docked position at bottom center
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const startPointerRef = useRef<{ x: number; y: number } | null>(null);
  const startPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hasDraggedRef = useRef(false);
  const holdArmedRef = useRef(false); // true after the long-press timer fires = pickup engaged
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [heldDown, setHeldDown] = useState(false); // drives the pre-pickup "swell" animation

  // Clamp any (x, y) to safe viewport bounds. The bottom bound reserves room for the mobile
  // bottom nav on Institute/HOD so a dragged mic never gets dropped under it.
  const clampPosition = useCallback((x: number, y: number) => {
    if (typeof window === "undefined") return { x, y };
    const maxX = window.innerWidth - BUTTON_SIZE - SAFE_MARGIN_X;
    const minX = SAFE_MARGIN_X;
    const maxY = window.innerHeight - BUTTON_SIZE - DOCK_BOTTOM_PX;
    const minY = SAFE_TOP;
    return {
      x: Math.max(minX, Math.min(x, maxX)),
      y: Math.max(minY, Math.min(y, maxY)),
    };
  }, []);

  // Keep button inside screen on resize / orientation change
  useEffect(() => {
    const handleResize = () => {
      setPos((prev) => {
        if (!prev) return null;
        return clampPosition(prev.x, prev.y);
      });
    };
    window.addEventListener("resize", handleResize);
    window.addEventListener("orientationchange", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("orientationchange", handleResize);
    };
  }, [clampPosition]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== undefined) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = undefined;
    }
  };

  // Pointer Down: start the long-press timer. Dragging only engages once the timer fires —
  // a plain tap (release before LONG_PRESS_MS) always opens the sheet.
  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return; // primary button only
    let current = pos;
    if (!current && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      current = { x: rect.left, y: rect.top };
    }
    const safeCurrent = current || (dockVariant === "right"
      ? {
          // bottom-right dock: 78 px from the right edge leaves room for the help-bot bubble
          x: Math.round(window.innerWidth - BUTTON_SIZE - 78),
          y: Math.round(window.innerHeight - BUTTON_SIZE - 16),
        }
      : {
          x: Math.round((window.innerWidth - BUTTON_SIZE) / 2),
          y: Math.round(window.innerHeight - BUTTON_SIZE - DOCK_BOTTOM_PX),
        });
    startPointerRef.current = { x: e.clientX, y: e.clientY };
    startPosRef.current = { ...safeCurrent };
    hasDraggedRef.current = false;
    holdArmedRef.current = false;
    setHeldDown(true);
    clearHoldTimer();
    const pointerId = e.pointerId;
    const target = e.currentTarget;
    holdTimerRef.current = setTimeout(() => {
      if (!startPointerRef.current) return;
      holdArmedRef.current = true;
      // Capture only once the gesture has committed to drag — a tap never captures the pointer,
      // so taps don't block scrolling or get swallowed by iOS's touch delays.
      try { target.setPointerCapture(pointerId); } catch { /* noop */ }
      try { navigator.vibrate?.(10); } catch { /* noop */ }
    }, LONG_PRESS_MS);
  };

  // Pointer Move: before pickup, cancel on any real movement (= it's a scroll, not a drag).
  // After pickup, follow the finger.
  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!startPointerRef.current) return;
    const dx = e.clientX - startPointerRef.current.x;
    const dy = e.clientY - startPointerRef.current.y;

    if (!holdArmedRef.current) {
      // Still waiting for the long press to fire. If the finger moves, the user is scrolling —
      // bail out of the pickup attempt entirely.
      if (Math.hypot(dx, dy) > PRE_HOLD_SLOP) {
        clearHoldTimer();
        startPointerRef.current = null;
        setHeldDown(false);
      }
      return;
    }

    if (!hasDraggedRef.current) {
      hasDraggedRef.current = true;
      setIsDragging(true);
    }

    const targetX = startPosRef.current.x + dx;
    const targetY = startPosRef.current.y + dy;
    setPos(clampPosition(targetX, targetY));
  };

  // Pointer Up / Cancel: snap to nearest edge or bottom dock; a release before the long-press
  // timer fires is treated as a tap and opens the sheet.
  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const wasTracking = !!startPointerRef.current;
    const wasDragging = hasDraggedRef.current;
    const wasArmed = holdArmedRef.current;

    clearHoldTimer();
    setHeldDown(false);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch { /* noop */ }

    startPointerRef.current = null;
    hasDraggedRef.current = false;
    holdArmedRef.current = false;
    setIsDragging(false);

    if (!wasTracking) return;

    if (wasDragging && pos) {
      // Snapping: dropped in the bottom 160 px AND close to the dock anchor → back to the
      // default dock; else snap to the nearest side edge. The dock anchor's x depends on
      // the variant (centre vs. right-side next to the help bot).
      const anchorX = dockVariant === "right"
        ? window.innerWidth - BUTTON_SIZE - 78
        : (window.innerWidth - BUTTON_SIZE) / 2;
      const distFromAnchor = Math.abs(pos.x - anchorX);
      const isNearBottom = pos.y > window.innerHeight - 160;
      if (isNearBottom && distFromAnchor < 90) {
        setPos(null);
      } else {
        const snapLeft = SAFE_MARGIN_X;
        const snapRight = window.innerWidth - BUTTON_SIZE - SAFE_MARGIN_X;
        const snappedX = pos.x < window.innerWidth / 2 ? snapLeft : snapRight;
        setPos(clampPosition(snappedX, pos.y));
      }
      return;
    }

    // Not dragged. If the long-press pickup had already armed, the user picked it up and let go
    // in place — don't open the sheet. Otherwise this was a tap → open the sheet.
    if (wasArmed) return;
    onOpen();
    if (canRecord && config?.enabled !== false) {
      requestVoiceStart();
    }
  };

  // Tidy up the timer if the component unmounts mid-press.
  useEffect(() => clearHoldTimer, []);

  const isListening = voiceStatus === "listening";
  const isProcessing = voiceStatus === "processing";
  const isSpeaking = voiceStatus === "speaking";
  const isError = voiceStatus === "error";
  const isDenied = voiceStatus === "denied";
  // what the state is called (shown in a label above the button and read by screen readers)
  const stateLabel = isListening ? "Listening…" : isProcessing ? "Thinking…" : isSpeaking ? "Speaking…"
    : isDenied ? "Mic blocked" : isError ? "Voice unavailable" : null;
  // scrolling down on a phone: slide the mic out of the way; back on scroll up / when scrolling stops.
  // Never while it is busy (listening, thinking, speaking) or being dragged.
  const scrolledAway = useHideOnScroll(isListening || isProcessing || isSpeaking || isDragging || heldDown);
  const hidden = isObstructed || scrolledAway;

  return (
    <div
      className={`fixed z-[45] select-none transition-[opacity,transform] duration-200 ease-out sm:hidden ${
        hidden ? "pointer-events-none translate-y-6 opacity-0" : "opacity-100"
      }`}
      data-scrolled-away={scrolledAway || undefined}
      style={
        pos
          ? {
              left: `${pos.x}px`,
              top: `${pos.y}px`,
              width: `${BUTTON_SIZE}px`,
              height: `${BUTTON_SIZE}px`,
            }
          : dockVariant === "right"
          ? {
              // bottom-right, left of the help bubble (48px at right-4 / bottom-4): centres line up
              right: `calc(16px + 48px + 12px + env(safe-area-inset-right, 0px))`,
              bottom: `calc(${dockBottomPx}px + env(safe-area-inset-bottom, 0px))`,
              width: `${BUTTON_SIZE}px`,
              height: `${BUTTON_SIZE}px`,
            }
          : {
              // centre notch of the Institute / HOD 5-slot nav (translate on the mic itself, not on an ancestor)
              bottom: `calc(${DOCK_BOTTOM_PX}px + env(safe-area-inset-bottom, 0px))`,
              left: `calc(50% - ${BUTTON_SIZE / 2}px)`,
              width: `${BUTTON_SIZE}px`,
              height: `${BUTTON_SIZE}px`,
            }
      }
      aria-hidden={hidden}
    >
      <span className="sr-only" aria-live="polite">{stateLabel ?? ""}</span>
      {stateLabel && !hidden && (
        <span
          className={`pointer-events-none absolute bottom-full mb-2 whitespace-nowrap rounded-ds-full border px-2.5 py-1 text-ds-xs font-semibold shadow-ds-sm ${
            dockVariant === "right" ? "right-0" : "left-1/2 -translate-x-1/2"
          } ${isError || isDenied ? "border-line bg-surface-raised text-status-danger" : "border-line bg-surface-raised text-ink"}`}
          aria-hidden="true"
        >
          {stateLabel}
        </span>
      )}

      <button
        ref={buttonRef}
        type="button"
        data-testid="floating-mic"
        data-state={voiceStatus}
        tabIndex={hidden ? -1 : 0}
        aria-label={stateLabel ? `Ask a4ai by voice — ${stateLabel}` : "Ask a4ai by voice"}
        title="Bol kar poochhiye"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative flex h-full w-full touch-none items-center justify-center rounded-ds-full shadow-ds-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 ${
          isListening
            ? "bg-brand text-brand-on ring-4 ring-brand-soft"
            : isError
            ? "border-2 border-status-danger bg-surface text-status-danger"
            : isDenied
            ? "border-2 border-line-strong bg-surface text-ink-secondary"
            : "bg-cta text-cta-fg ring-2 ring-brand"
        } ${isDragging ? "cursor-grabbing" : "cursor-pointer"} ${heldDown || isDragging ? "ring-offset-2" : ""}`}
      >
        {isProcessing ? (
          <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
        ) : isSpeaking ? (
          <Volume2 className="h-6 w-6" aria-hidden="true" />
        ) : isListening ? (
          <span className="flex items-center gap-1" aria-hidden="true">
            <span className="h-4 w-1 rounded-ds-full bg-current anim-agent-wave" />
            <span className="h-6 w-1 rounded-ds-full bg-current anim-agent-wave" style={{ animationDelay: "0.2s" }} />
            <span className="h-3 w-1 rounded-ds-full bg-current anim-agent-wave" style={{ animationDelay: "0.4s" }} />
          </span>
        ) : isError ? (
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        ) : isDenied ? (
          <MicOff className="h-6 w-6" aria-hidden="true" />
        ) : (
          <Mic className="h-6 w-6" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
