// Making a heavy advanced report fit, without making every report worse.
//
// The storage bucket takes 15 MB. A report of a long, detailed copy went past that (14 answer pages: 17 MB,
// 20 pages: 25 MB) and the download failed. A report that already fits is left exactly as it was, byte for
// byte. One that does not is shrunk page by page, and only as far as each page has to go:
//
//   * every page has a share of what is left; pages smaller than their share are untouched, and what they
//     do not use goes to the heavy ones;
//   * a heavy page is stepped down the ladder until it fits its share: first JPEG quality at full
//     resolution, only then resolution;
//   * pages that show the student's writing (answer crops, submitted pages) stop earlier on the ladder
//     than pages of typed text, so the evidence stays readable;
//   * if the total is still over, every page may go further. That last pass is what makes "never fails"
//     true. It IS reached at the top of the range: a detailed 30-page copy (the upload limit, about 190
//     report pages) ends with every page at 620 px wide, readable on screen but soft in print. 14 answer
//     pages keep full resolution and 20 keep 1054 px.
//
// Each step is encoded from the first encoding, never from the previous step, so a page loses one
// generation however far down it goes.

import { TARGET_BYTES, pageBudget } from "@/lib/pdfCompress";
import type { ReportPage } from "./advancedReportExport";

export type Step = { scale: number; quality: number };

export const STEPS: readonly Step[] = [
  { scale: 1, quality: 0.78 },
  { scale: 1, quality: 0.68 },
  { scale: 0.85, quality: 0.68 },     // ← as far as an evidence page goes in the first pass
  { scale: 0.75, quality: 0.62 },     // ← as far as a text page goes in the first pass
  { scale: 0.65, quality: 0.55 },
  { scale: 0.5, quality: 0.5 },
];
export const EVIDENCE_FLOOR = 2;      // 1054 px wide: handwriting keeps its strokes
export const TEXT_FLOOR = 3;          // 930 px wide: typed text stays crisp enough to read and print

/** Roughly what share of its first size a page has at each step (measured on report pages). Only used to
 *  choose where to start: every step taken is still encoded and measured. */
const EXPECTED = [0.8, 0.68, 0.55, 0.43, 0.33, 0.22];

/** Room the PDF needs per page besides the image itself (the same allowance pageBudget takes off). */
const PAGE_OVERHEAD = 4 * 1024;

export const jpegBytes = (dataUrl: string) => Math.ceil(((dataUrl.length - dataUrl.indexOf(",") - 1) * 3) / 4);

/** The last page decoded: a page stepped down twice is decoded once. An ImageBitmap, because it can be
 *  freed by hand — decoded <img> data is kept by the browser for as long as it likes, and fitting a long
 *  report that way held ~700 MB. */
let decoded: { src: string; bitmap: ImageBitmap } | null = null;

export function releaseDecoded(): void {
  decoded?.bitmap.close();
  decoded = null;
}

function toBlob(dataUrl: string): Blob {
  const raw = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: "image/jpeg" });
}

/** The same picture, smaller. */
export async function reencodeJpeg(jpeg: string, step: Step): Promise<string> {
  if (decoded?.src !== jpeg) {
    releaseDecoded();
    decoded = { src: jpeg, bitmap: await createImageBitmap(toBlob(jpeg)) };
  }
  const { bitmap } = decoded;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * step.scale);
  canvas.height = Math.round(bitmap.height * step.scale);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const out = canvas.toDataURL("image/jpeg", step.quality);
  canvas.width = canvas.height = 0;
  return out;
}

/** The JPEG to put on each page so that together they stay under `target`. */
export async function fitPages(
  pages: ReportPage[], encode: (jpeg: string, step: Step) => Promise<string> = reencodeJpeg, target = TARGET_BYTES,
): Promise<string[]> {
  const out = pages.map(p => p.jpeg);
  const size = (i: number) => jpegBytes(out[i]) + PAGE_OVERHEAD;
  let total = pages.reduce((sum, _, i) => sum + size(i), 0);
  if (total <= target) return out;

  const next = pages.map(() => 0);                       // the next ladder step each page has not tried
  const stepDown = async (i: number) => {
    const before = size(i);
    out[i] = await encode(pages[i].jpeg, STEPS[next[i]++]);
    total += size(i) - before;
  };

  // smallest first, so what the light pages leave unused is there for the heavy ones
  const order = pages.map((_, i) => i).sort((a, b) => size(a) - size(b));
  let used = 0;
  for (let k = 0; k < order.length; k++) {
    const i = order[k];
    const floor = pages[i].evidence ? EVIDENCE_FLOOR : TEXT_FLOOR;
    const share = pageBudget(used, order.length - k, target);
    if (jpegBytes(out[i]) > share) {
      // start one step above the one expected to fit, so a page is encoded once or twice, not four times
      const expected = EXPECTED.findIndex(f => jpegBytes(out[i]) * f <= share);
      next[i] = Math.max(0, Math.min(floor, (expected < 0 ? floor : expected) - 1));
    }
    while (next[i] <= floor && jpegBytes(out[i]) > share) await stepDown(i);
    used += size(i);
  }

  // still over: text pages go further first, evidence pages last, biggest first. A page goes straight to the
  // step expected to be enough (judged by how it has actually shrunk so far) instead of through each one:
  // every visit costs a decode and an encode, and a 30-page copy has about 190 report pages.
  const expectedAt = (i: number, step: number) =>
    jpegBytes(out[i]) * Math.min(1, EXPECTED[step] / (next[i] ? EXPECTED[next[i] - 1] : 1));
  for (const evidence of [false, true]) {
    const group = order.filter(i => pages[i].evidence === evidence).reverse();
    const left = group.filter(i => next[i] < STEPS.length);
    if (total <= target || !left.length) continue;
    let step = Math.min(...left.map(i => next[i]));
    const savedAt = (k: number) => left.reduce((sum, i) => sum + (next[i] <= k ? jpegBytes(out[i]) - expectedAt(i, k) : 0), 0);
    while (step < STEPS.length - 1 && total - savedAt(step) > target) step++;
    for (; step < STEPS.length && total > target; step++) {       // further only if the estimate fell short
      for (const i of group) {
        if (total <= target) break;
        if (next[i] <= step) { next[i] = step; await stepDown(i); }
      }
    }
  }
  releaseDecoded();
  return out;
}
