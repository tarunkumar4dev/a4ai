// Contest face check (alerts only). Every few seconds a small frame of the camera goes to a face
// detector; the state machine below turns the counts into four events for the proctoring log:
//   face_away             no face for >= 5 s          (closed by face_back when a face returns)
//   multiple_faces        more than one face for >= 3 s
//   face_check_unavailable the model could not load / a detection failed (sent once, then the watch stops)
// These events NEVER add warnings: lighting, glasses and skin tone make this check wrong too often.
//
// The machine is pure (counts + timestamps in, events out). startFaceWatch wires it to a detector, a frame
// source and an injected clock; startFaceCheck adds the real camera stream and the lazily loaded detector.

export type FaceEventType = "face_away" | "face_back" | "multiple_faces" | "face_check_unavailable";

export interface FaceEvent {
  type: FaceEventType;
  /** clock time (ms) the event was raised */
  at: number;
  /** face_away: how long the face had been gone; face_back: the whole absence; multiple_faces: how long so far */
  durationMs?: number;
  /** multiple_faces: most faces seen in the episode */
  faces?: number;
  /** face_check_unavailable: "load" | "detect" */
  reason?: string;
}

/** What the detector is given: the small canvas, or raw pixels in tests. */
export type FaceFrame = HTMLCanvasElement | ImageData;

export interface Detector {
  detect(frame: FaceFrame): Promise<number>;
}

export interface Clock {
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export const FACE_SAMPLE_MS = 2000;
export const FACE_AWAY_MS = 5000;
export const FACE_MULTI_MS = 3000;
export const FACE_FRAME_W = 160;
export const FACE_FRAME_H = 120;

export const realClock: Clock = {
  now: () => Date.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

export interface FaceMachineConfig {
  awayMs?: number;
  multiMs?: number;
}

export interface FaceMachine {
  /** a detection result: how many faces were in the frame at time `now` */
  observe(faces: number, now: number): void;
  /** sampling is paused (tab hidden): an episode that has not fired yet starts over; one already open stays open */
  pause(): void;
  /** the model failed: emits face_check_unavailable once, then ignores everything */
  fail(now: number, reason: string): void;
  readonly dead: boolean;
}

export function createFaceMachine(onEvent: (e: FaceEvent) => void, cfg: FaceMachineConfig = {}): FaceMachine {
  const awayMs = cfg.awayMs ?? FACE_AWAY_MS;
  const multiMs = cfg.multiMs ?? FACE_MULTI_MS;
  let dead = false;
  // zero faces: when it started, and whether face_away was already sent for it
  let zeroSince: number | null = null;
  let awaySent = false;
  // more than one face
  let multiSince: number | null = null;
  let multiSent = false;
  let multiMax = 0;

  return {
    get dead() { return dead; },
    observe(faces, now) {
      if (dead) return;
      // ── no face ──
      if (faces === 0) {
        if (zeroSince === null) zeroSince = now;
        if (!awaySent && now - zeroSince >= awayMs) {
          awaySent = true;
          onEvent({ type: "face_away", at: now, durationMs: now - zeroSince });
        }
      } else if (zeroSince !== null) {
        if (awaySent) onEvent({ type: "face_back", at: now, durationMs: now - zeroSince });
        zeroSince = null;
        awaySent = false;
      }
      // ── more than one face ──
      if (faces > 1) {
        if (multiSince === null) { multiSince = now; multiMax = 0; }
        multiMax = Math.max(multiMax, faces);
        if (!multiSent && now - multiSince >= multiMs) {
          multiSent = true;
          onEvent({ type: "multiple_faces", at: now, durationMs: now - multiSince, faces: multiMax });
        }
      } else {
        multiSince = null;
        multiSent = false;
        multiMax = 0;
      }
    },
    pause() {
      if (!awaySent) zeroSince = null;
      if (!multiSent) { multiSince = null; multiMax = 0; }
    },
    fail(now, reason) {
      if (dead) return;
      dead = true;
      onEvent({ type: "face_check_unavailable", at: now, reason });
    },
  };
}

export interface FaceWatchOptions {
  /** the detector, or a loader for it (called once; a rejection means face_check_unavailable) */
  detector: Detector | (() => Promise<Detector>);
  /** a small frame of the camera now, or null when the video has no picture yet (that sample is skipped, not counted as "no face") */
  grab: () => FaceFrame | null;
  onEvent: (e: FaceEvent) => void;
  intervalMs?: number;
  awayMs?: number;
  multiMs?: number;
  clock?: Clock;
  isHidden?: () => boolean;
}

export interface FaceWatch {
  stop(): void;
}

export function startFaceWatch(opts: FaceWatchOptions): FaceWatch {
  const clock = opts.clock ?? realClock;
  const isHidden = opts.isHidden ?? (() => typeof document !== "undefined" && document.hidden);
  const machine = createFaceMachine(opts.onEvent, { awayMs: opts.awayMs, multiMs: opts.multiMs });
  let stopped = false;
  let busy = false;
  let timer: unknown = null;
  let detector: Detector | null = null;

  const halt = () => {
    stopped = true;
    if (timer !== null) { clock.clearInterval(timer); timer = null; }
  };

  const tick = async () => {
    if (stopped || busy || !detector || machine.dead) return;
    if (isHidden()) { machine.pause(); return; }
    let frame: FaceFrame | null;
    try { frame = opts.grab(); } catch { frame = null; }
    if (!frame) return;
    busy = true;
    try {
      const faces = await detector.detect(frame);
      if (stopped) return;
      // the tab was hidden while the detector ran: that frame says nothing
      if (isHidden()) { machine.pause(); return; }
      machine.observe(faces, clock.now());
    } catch {
      if (!stopped) { machine.fail(clock.now(), "detect"); halt(); }
    } finally {
      busy = false;
    }
  };

  (async () => {
    try {
      detector = typeof opts.detector === "function" ? await opts.detector() : opts.detector;
    } catch {
      if (!stopped) { machine.fail(clock.now(), "load"); halt(); }
      return;
    }
    if (stopped) return;
    timer = clock.setInterval(() => { void tick(); }, opts.intervalMs ?? FACE_SAMPLE_MS);
  })();

  return { stop: halt };
}

// ── real camera ──

export interface StreamGrabber {
  grab: () => HTMLCanvasElement | null;
  dispose: () => void;
}

/** Draws the camera stream onto a canvas of at most 160x120 (aspect kept). Uses its own muted, detached <video>. */
export function createStreamGrabber(stream: MediaStream, doc: Document = document): StreamGrabber {
  const video = doc.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  void video.play().catch(() => { /* retried on the next grab */ });
  const canvas = doc.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return {
    grab() {
      if (!ctx || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        if (video.paused) void video.play().catch(() => {});
        return null;
      }
      let w = FACE_FRAME_W;
      let h = Math.round((FACE_FRAME_W * video.videoHeight) / video.videoWidth);
      if (h > FACE_FRAME_H) { h = FACE_FRAME_H; w = Math.round((FACE_FRAME_H * video.videoWidth) / video.videoHeight); }
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.drawImage(video, 0, 0, w, h);
      return canvas;
    },
    dispose() {
      video.pause();
      video.srcObject = null;
    },
  };
}

/**
 * The call the contest page makes when face_check is on: watches `stream` and reports events.
 * The detector (and the model) are fetched only now, through a dynamic import, so contests without
 * face_check never download them.
 */
export function startFaceCheck(stream: MediaStream, onEvent: (e: FaceEvent) => void): FaceWatch {
  let grabber: StreamGrabber;
  try {
    grabber = createStreamGrabber(stream);
  } catch {
    onEvent({ type: "face_check_unavailable", at: Date.now(), reason: "load" });
    return { stop() {} };
  }
  const watch = startFaceWatch({
    detector: async () => (await import("./faceDetector")).loadFaceDetector(),
    grab: grabber.grab,
    onEvent,
  });
  return {
    stop() {
      watch.stop();
      grabber.dispose();
    },
  };
}
