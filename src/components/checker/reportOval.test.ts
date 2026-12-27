// The teacher's ring round the total: which ring a copy gets, how big it is, and that it fits.
//
// The drawing itself is checked by rendering real pages (see the commit message for the sample). What can
// be held in a test is the geometry: it never leaves its box, it is clearly bigger than the number it
// rings, the same copy always gets the same ring, and the space a long total needs is really available on
// the page — including the long ones, 100/100 and 87.5/100, on a phone photo as well as an A4 scan.

import { describe, expect, it } from "vitest";
import {
  OVAL_VARIANTS, REPORT_OVAL, RING_PAD_X, RING_PAD_Y, drawOval, ringSize, variantFor,
} from "./reportOval";
import { findSpot, inkGridFromLuma } from "./markedCopyLayout";

/** A canvas context that only records where the pen went. */
function recorder() {
  const pts: [number, number][] = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, stroke() {},
    moveTo: (x: number, y: number) => pts.push([x, y]),
    lineTo: (x: number, y: number) => pts.push([x, y]),
    quadraticCurveTo: (_cx: number, _cy: number, x: number, y: number) => pts.push([x, y]),
    set strokeStyle(_: string) {}, set lineWidth(_: number) {}, set lineCap(_: string) {}, set lineJoin(_: string) {},
  } as unknown as CanvasRenderingContext2D;
  return { ctx, pts };
}

const BOX = { x: 100, y: 50, w: 300, h: 120 };

describe("which ring a copy gets", () => {
  it("is the same every time for the same copy, so a re-download is identical", () => {
    expect(variantFor("copy-1", "session-1")).toBe(variantFor("copy-1", "session-1"));
  });

  it("is always one of the rings", () => {
    for (let i = 0; i < 200; i++) {
      const v = variantFor(`c${i}`, "s");
      expect(Number.isInteger(v) && v >= 0 && v < OVAL_VARIANTS).toBe(true);
    }
  });

  it("is spread across a batch, not four of the same in a row", () => {
    // sequential-looking ids, as a batch of copies from one session would have
    const counts = new Array(OVAL_VARIANTS).fill(0);
    for (let i = 0; i < 400; i++) counts[variantFor(`00000000-0000-0000-0000-${String(i).padStart(12, "0")}`, "sess")]++;
    for (const c of counts) expect(c / 400).toBeGreaterThan(0.15);
    // and neighbours differ more often than they match
    let same = 0;
    for (let i = 0; i < 399; i++) {
      if (variantFor(`id-${i}`, "s") === variantFor(`id-${i + 1}`, "s")) same++;
    }
    expect(same / 399).toBeLessThan(0.45);
  });
});

describe("the ring", () => {
  it("is clearly bigger than the number it rings", () => {
    const font = 62, textW = 130;
    const r = ringSize(textW, font);
    expect(r.w - textW).toBeGreaterThanOrEqual(1.5 * font);      // a real gap at each end
    expect(r.h).toBeGreaterThanOrEqual(1.8 * font);               // about twice the height of the digits
    expect(r.padX).toBe(font * RING_PAD_X);
    expect(r.padY).toBe(font * RING_PAD_Y);
  });

  it("scales with the number, so a phone photo gets a proportionally bigger ring", () => {
    const small = ringSize(100, 40), big = ringSize(250, 100);      // same text, 2.5x the size
    expect(big.w / small.w).toBeCloseTo(2.5, 5);
    expect(big.h / small.h).toBeCloseTo(2.5, 5);
  });

  it("never leaves its box, whichever ring it is", () => {
    for (let v = 0; v < OVAL_VARIANTS; v++) {
      const { ctx, pts } = recorder();
      drawOval(ctx, BOX, v, "#C0392B", 3);
      expect(pts.length).toBeGreaterThan(10);
      for (const [x, y] of pts) {
        expect(x).toBeGreaterThanOrEqual(BOX.x);
        expect(x).toBeLessThanOrEqual(BOX.x + BOX.w);
        expect(y).toBeGreaterThanOrEqual(BOX.y);
        expect(y).toBeLessThanOrEqual(BOX.y + BOX.h);
      }
    }
  });

  it("is drawn the same way each time: no random jitter", () => {
    const a = recorder(), b = recorder();
    drawOval(a.ctx, BOX, 2);
    drawOval(b.ctx, BOX, 2);
    expect(a.pts).toEqual(b.pts);
  });

  it("comes in four genuinely different rings", () => {
    const paths = Array.from({ length: OVAL_VARIANTS }, (_, v) => {
      const { ctx, pts } = recorder();
      drawOval(ctx, BOX, v);
      return JSON.stringify(pts);
    });
    expect(new Set(paths).size).toBe(OVAL_VARIANTS);
  });

  it("goes round past where it started, the way a pen does, instead of closing neatly", () => {
    for (let v = 0; v < OVAL_VARIANTS; v++) {
      const { ctx, pts } = recorder();
      drawOval(ctx, BOX, v);
      const [x0, y0] = pts[0], [x1, y1] = pts[pts.length - 1];
      expect(Math.hypot(x1 - x0, y1 - y0)).toBeGreaterThan(8);        // not a closed loop
      expect(Math.hypot(x1 - x0, y1 - y0)).toBeLessThan(BOX.w * 0.7); // but it does come back round
    }
  });

  it("wraps a variant number it is given rather than failing", () => {
    expect(() => drawOval(recorder().ctx, BOX, 7)).not.toThrow();
    expect(() => drawOval(recorder().ctx, BOX, -1)).not.toThrow();
  });

  it("has an off switch", () => {
    expect(typeof REPORT_OVAL).toBe("boolean");
  });
});

describe("room for a long total on the marked copy's first page", () => {
  // What markedCopyExport does: reserve the RING's box in the emptiest spot of the top band, right of 35%.
  const place = (text: string, pageW: number, taken: { x: number; y: number; w: number; h: number }[] = []) => {
    const s = Math.max(0.5, pageW / 1240), pageH = Math.round(pageW * 1.414), cell = 10 * s;
    const grid = inkGridFromLuma(new Array(Math.ceil(pageW / cell) * Math.ceil(pageH / cell)).fill(255),
      Math.ceil(pageW / cell), Math.ceil(pageH / cell), cell);
    const textW = text.length * 0.55 * 62 * s;                        // generous: handwriting is wide
    const ring = ringSize(textW, 62 * s);
    const pad = 18 * s;
    const spot = findSpot(grid, ring.w, ring.h, {
      anchorY: 0, minY: 8 * s, maxY: Math.max(pageH * 0.16, ring.h + 16 * s), minX: pageW * 0.35, pageW, pad, taken,
    });
    return { spot, pageW, pad, ring, band: Math.max(pageH * 0.16, ring.h + 16 * s) };
  };

  for (const text of ["7/10", "17/20", "100/100", "87.5/100", "100.5/100"]) {
    for (const pageW of [1240, 2480, 4000]) {
      it(`${text} fits, with room to spare, on a page ${pageW}px wide`, () => {
        const { spot, pad, ring, band } = place(text, pageW);
        expect(spot).not.toBeNull();
        expect(spot!.x).toBeGreaterThanOrEqual(pageW * 0.35);
        expect(spot!.x + ring.w).toBeLessThanOrEqual(pageW - pad + 1e-6);   // clear of the right edge
        expect(spot!.y).toBeGreaterThanOrEqual(0);
        expect(spot!.y + ring.h).toBeLessThanOrEqual(band + 1e-6);          // inside the top band
      });
    }
  }

  it("keeps clear of a mark already placed in the band", () => {
    const mark = { x: 900, y: 20, w: 200, h: 90 };
    const { spot, ring } = place("100/100", 1240, [mark]);
    expect(spot).not.toBeNull();
    const apart = spot!.x + ring.w <= mark.x || mark.x + mark.w <= spot!.x
      || spot!.y + ring.h <= mark.y || mark.y + mark.h <= spot!.y;
    expect(apart).toBe(true);
  });
});
