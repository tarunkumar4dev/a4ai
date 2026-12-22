// The red ring a teacher draws round the total, for the report's own total marks.
//
// Four rings, each one traced by hand and stored as the points it passes through. No random jitter: a
// computer wobbling a perfect ellipse looks like a computer wobbling a perfect ellipse. What makes a
// drawn ring read as drawn is that the pen starts somewhere, goes round at a slight tilt, and comes back
// past where it began — so that is what these are.
//
// Which ring a copy gets is fixed by its id, so the same report downloaded twice is identical, while a
// stack of copies from one batch is not four of the same ring in a row.

/** The off switch. A drawing choice rather than an env flag, so turning it off is a one-line revert and
 *  not a deploy setting. Off puts every export back exactly as it was: the report's plain total, and the
 *  marked copy's double underline. */
export const REPORT_OVAL = true;

export const OVAL_VARIANTS = 4;

/** How far the ring stands off the number, as a share of the number's font size. A teacher's circle is
 *  not snug: it is clearly bigger than what it rings, roughly twice the height of the digits and with a
 *  comfortable gap at each end. Both exports size their ring with this, so they read as the same hand. */
export const RING_PAD_X = 0.85;
export const RING_PAD_Y = 0.42;

/** The box a ring needs round text `textW` wide set at `fontPx`. */
export function ringSize(textW: number, fontPx: number) {
  const padX = fontPx * RING_PAD_X, padY = fontPx * RING_PAD_Y;
  return { w: textW + 2 * padX, h: fontPx + 2 * padY, padX, padY };
}

/** Points on the unit box (0..1), in pen order. The last few pass the first again: the overshoot. */
const RINGS: [number, number][][] = [
  // 1 — starts low left, tilts up to the right, closes long over the top
  [[0.07, 0.62], [0.05, 0.36], [0.14, 0.14], [0.36, 0.04], [0.63, 0.03], [0.86, 0.10], [0.96, 0.30],
   [0.97, 0.56], [0.89, 0.80], [0.68, 0.94], [0.42, 0.97], [0.19, 0.91], [0.07, 0.74], [0.05, 0.52],
   [0.10, 0.30], [0.22, 0.16]],
  // 2 — rounder, pen lifts late at the bottom left
  [[0.50, 0.03], [0.74, 0.07], [0.92, 0.22], [0.97, 0.47], [0.92, 0.72], [0.74, 0.91], [0.48, 0.97],
   [0.24, 0.92], [0.07, 0.75], [0.03, 0.50], [0.08, 0.26], [0.26, 0.09], [0.52, 0.04], [0.72, 0.09],
   [0.84, 0.19]],
  // 3 — narrower and taller, a flat run along the bottom
  [[0.16, 0.22], [0.40, 0.06], [0.68, 0.05], [0.89, 0.18], [0.96, 0.42], [0.93, 0.68], [0.78, 0.88],
   [0.52, 0.96], [0.27, 0.93], [0.10, 0.78], [0.04, 0.54], [0.08, 0.31], [0.21, 0.15], [0.44, 0.07]],
  // 4 — flatter, doubles back across the top right
  [[0.10, 0.48], [0.16, 0.22], [0.38, 0.07], [0.66, 0.04], [0.90, 0.14], [0.98, 0.38], [0.94, 0.63],
   [0.80, 0.85], [0.55, 0.96], [0.29, 0.94], [0.11, 0.82], [0.04, 0.60], [0.07, 0.38], [0.20, 0.19],
   [0.45, 0.08], [0.70, 0.08]],
];

/** FNV-1a: a small, stable spread so neighbouring copy ids do not land on neighbouring rings. */
export function variantFor(copyId: string, sessionId: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${copyId}:${sessionId}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % OVAL_VARIANTS;
}

export type Box = { x: number; y: number; w: number; h: number };

/** Draw ring `variant` around `box`. Red, 3px at the report's 150 dpi — a fine-liner, not a marker.
 *  The ring is smoothed through its points with quadratic midpoints, which is what gives it the uneven
 *  curvature of a hand rather than the even curvature of an ellipse. */
export function drawOval(ctx: CanvasRenderingContext2D, box: Box, variant: number,
                         color = "#C0392B", width = 3): void {
  const pts = RINGS[((variant % OVAL_VARIANTS) + OVAL_VARIANTS) % OVAL_VARIANTS];
  const at = (p: [number, number]) => ({ x: box.x + p[0] * box.w, y: box.y + p[1] * box.h });

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  const first = at(pts[0]);
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < pts.length - 1; i++) {
    const a = at(pts[i]), b = at(pts[i + 1]);
    ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  const last = at(pts[pts.length - 1]);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}
