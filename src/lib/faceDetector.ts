// Face detector for the contest face check. Loaded ONLY through a dynamic import from faceWatch.startFaceCheck
// (when a contest has face_check on), so none of this is in the main bundle.
//
// 1. The browser's own Shape Detection FaceDetector, when it exists (Chrome on Android, Chrome with the flag): no download.
// 2. Otherwise BlazeFace (short range, 128x128 input) run by tfjs on the CPU backend. The model is self-hosted in
//    public/models/face/ (model.json + one 392 KB weights file); there is no CDN at runtime. The tfjs packages are
//    imported dynamically too, so the native path never fetches them.
// If the native detector exists but throws on its first frame (some devices expose it without a working service),
// we fall over to BlazeFace once.

import type { Detector, FaceFrame } from "./faceWatch";

interface NativeFaceDetector {
  detect(source: HTMLCanvasElement | ImageData): Promise<unknown[]>;
}
type NativeFaceDetectorCtor = new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => NativeFaceDetector;

export const FACE_MODEL_URL = `${import.meta.env.BASE_URL ?? "/"}models/face/model.json`;
const MAX_FACES = 5;
const SCORE_THRESHOLD = 0.75;

function nativeDetector(): Detector | null {
  const Ctor = (globalThis as { FaceDetector?: NativeFaceDetectorCtor }).FaceDetector;
  if (!Ctor) return null;
  try {
    const d = new Ctor({ fastMode: true, maxDetectedFaces: MAX_FACES });
    return { async detect(frame: FaceFrame) { return (await d.detect(frame)).length; } };
  } catch {
    return null;
  }
}

async function blazeFaceDetector(): Promise<Detector> {
  const [tf, , blazeface] = await Promise.all([
    import("@tensorflow/tfjs-core"),
    import("@tensorflow/tfjs-backend-cpu"),   // registers the "cpu" backend
    import("@tensorflow-models/blazeface"),
  ]);
  await tf.setBackend("cpu");
  await tf.ready();
  const model = await blazeface.load({ modelUrl: FACE_MODEL_URL, maxFaces: MAX_FACES, scoreThreshold: SCORE_THRESHOLD });
  return {
    async detect(frame: FaceFrame) {
      const faces = await model.estimateFaces(frame as HTMLCanvasElement, false, false, false);
      return faces.length;
    },
  };
}

export async function loadFaceDetector(): Promise<Detector> {
  const native = nativeDetector();
  if (!native) return blazeFaceDetector();
  let fallback: Promise<Detector> | null = null;
  let nativeWorks = true;
  return {
    async detect(frame: FaceFrame) {
      if (nativeWorks) {
        try { return await native.detect(frame); } catch { nativeWorks = false; }
      }
      fallback ??= blazeFaceDetector();
      return (await fallback).detect(frame);
    },
  };
}
