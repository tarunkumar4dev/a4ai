// Browser recorder: getUserMedia (noise suppression, echo cancellation, AGC) → MediaRecorder → one Blob.
// Level meter from an AnalyserNode (RMS 0..1, ~20×/s) drives the SilenceDetector (./ptt.ts) for auto-stop and the UI
// meter. Audio stays in memory; the Blob is handed to the caller and dropped. Loaded lazily (never in the main bundle).
import { AUDIO_CONSTRAINTS, BargeInDetector, MAX_MS, SilenceDetector, pickMimeType } from "./ptt";

export interface Recording {
  mimeType: string;
  /** stop now; resolves with the audio (empty Blob when nothing was captured) */
  stop(): Promise<Blob>;
  /** release the mic without a result */
  cancel(): void;
}

export interface RecorderOptions {
  onLevel?: (rms: number) => void;             // for the meter (skipped on lite mode by the caller)
  onAutoStop?: (reason: "stop" | "empty") => void;
  meter?: boolean;                              // false = no AnalyserNode at all (slow phones / lite)
  stream?: MediaStream;                         // an already-open mic (barge-in hand-over): no second getUserMedia
}

export class MicDenied extends Error { constructor() { super("mic_denied"); } }
export class MicUnsupported extends Error { constructor() { super("mic_unsupported"); } }

export async function startRecording(opts: RecorderOptions = {}): Promise<Recording> {
  if (typeof MediaRecorder !== "function" || !navigator.mediaDevices?.getUserMedia) throw new MicUnsupported();
  const mime = pickMimeType((t) => MediaRecorder.isTypeSupported(t));
  if (!mime) throw new MicUnsupported();
  let stream: MediaStream;
  const handed = opts.stream && opts.stream.getAudioTracks().some((t) => t.readyState === "live") ? opts.stream : null;
  if (handed) stream = handed;
  else {
    opts.stream?.getTracks().forEach((t) => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS });
    } catch (e) {
      const name = (e as { name?: string })?.name;
      if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") throw new MicDenied();
      throw new MicUnsupported();
    }
  }
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 24_000 });
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    throw new MicUnsupported();
  }
  const chunks: BlobPart[] = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  // Capture first, everything else after: the teacher starts talking the moment the mic looks live, and words said
  // while the meter is being built would otherwise be lost.
  rec.start(250);
  try { navigator.vibrate?.(15); } catch { /* no haptics */ }   // "now speak" cue on Android

  let ctx: AudioContext | null = null;
  let raf = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const detector = new SilenceDetector();
  let stopped = false;
  let done: ((b: Blob) => void) | null = null;
  const finished = new Promise<Blob>((resolve) => { done = resolve; });

  const release = () => {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    stream.getTracks().forEach((t) => t.stop());
    if (ctx) { void ctx.close().catch(() => { /* already closed */ }); ctx = null; }
  };
  rec.onstop = () => {
    release();
    done?.(new Blob(chunks, { type: mime.split(";")[0] }));
  };
  const stopNow = () => {
    if (stopped) return;
    stopped = true;
    try { if (rec.state !== "inactive") rec.stop(); else rec.onstop?.(new Event("stop")); } catch { release(); done?.(new Blob([], { type: mime })); }
  };

  // level meter + silence detection (transform-only UI on the other side; here just numbers)
  let metering = false;
  if (opts.meter !== false && typeof AudioContext === "function") {
    try {
      ctx = new AudioContext();
      // created after an await (getUserMedia), so iOS Safari / some Android WebViews start it "suspended": the
      // analyser would read zeros and the clip would look silent. The detector also treats an all-zero meter as dead.
      if (ctx.state === "suspended") void ctx.resume().catch(() => { /* meterDead covers it */ });
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      let last = 0;
      const tick = (now: number) => {
        if (stopped) return;
        raf = requestAnimationFrame(tick);
        if (now - last < 50) return; // ~20×/s is enough for a meter and for silence detection
        last = now;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        opts.onLevel?.(rms);
        const verdict = detector.feed(rms, now);
        if (verdict) { opts.onAutoStop?.(verdict); stopNow(); }
      };
      raf = requestAnimationFrame(tick);
      metering = true;
    } catch { /* no meter: the hard timer below still stops the recording */ }
  }
  // without a working meter nothing can say the clip is silent: upload it and let STT decide
  timer = setTimeout(() => { opts.onAutoStop?.(detector.worthUploading || !metering ? "stop" : "empty"); stopNow(); }, MAX_MS);

  return {
    mimeType: mime,
    stop: () => { stopNow(); return finished; },
    cancel: () => { stopped = true; try { if (rec.state !== "inactive") rec.stop(); } catch { /* ignore */ } release(); },
  };
}

/** Hot mic while the answer is spoken (barge-in): level only, nothing is recorded or sent. `onBargeIn` fires once
 *  when BargeInDetector hears the user talking over the answer and HANDS OVER the open mic stream, so the recording
 *  starts at once (no second permission round-trip that would swallow the first words); the caller owns it then.
 *  Echo cancellation (AUDIO_CONSTRAINTS) keeps the answer's own audio mostly out of the mic. Returns stop(). */
export async function startBargeInMonitor(onBargeIn: (stream: MediaStream) => void): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext !== "function") return () => undefined;
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS }); } catch { return () => undefined; }
  const ctx = new AudioContext();
  if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const det = new BargeInDetector();
  let raf = 0;
  let last = 0;
  let live = true;
  const stop = () => {
    if (!live) return;
    live = false;
    cancelAnimationFrame(raf);
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => undefined);
  };
  const tick = (now: number) => {
    if (!live) return;
    raf = requestAnimationFrame(tick);
    if (now - last < 50) return;
    last = now;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    if (det.feed(Math.sqrt(sum / buf.length), now)) {
      live = false;                       // stop listening, but keep the tracks: the recording takes this stream
      cancelAnimationFrame(raf);
      void ctx.close().catch(() => undefined);
      onBargeIn(stream);
    }
  };
  raf = requestAnimationFrame(tick);
  return stop;
}
