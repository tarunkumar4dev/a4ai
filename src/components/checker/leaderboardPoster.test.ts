import { describe, expect, it } from "vitest";
import { posterLayout, posterScale } from "./leaderboardPoster";

describe("posterLayout", () => {
  it("grows by one row height for every listed student", () => {
    const a = posterLayout(3, 0, false);
    const b = posterLayout(4, 0, false);
    expect(b.height - a.height).toBe(96);
    expect(b.rowsEnd - a.rowsEnd).toBe(96);
  });

  it("makes room for the podium, the grace-marks note and the footer under the card", () => {
    const plain = posterLayout(5, 0, false);
    const podium = posterLayout(5, 3, false);
    const grace = posterLayout(5, 0, true);
    expect(podium.rowsTop - plain.rowsTop).toBe(425 + 32);            // the tallest card + the gap
    expect(grace.cardBottom - plain.cardBottom).toBe(64);
    expect(plain.height - plain.cardBottom).toBe(96);
    expect(plain.rowsTop).toBe(plain.podiumTop);                      // no podium: the list starts where it would be
  });

  it("is only a podium for the top three", () => {
    expect(posterLayout(0, 3, false).rowsEnd).toBe(posterLayout(0, 3, false).rowsTop);
  });
});

describe("posterScale", () => {
  it("is sharp (2×) for a normal picture", () => {
    expect(posterScale(posterLayout(10, 3, false).height)).toBe(2);
  });

  it("shrinks for a very long list so the canvas stays drawable, never below 1×", () => {
    const long = posterScale(posterLayout(60, 3, true).height);          // ~6,700 px tall
    expect(long).toBeGreaterThan(1);
    expect(long).toBeLessThan(2);
    const w = 1080, h = posterLayout(60, 3, true).height;
    expect((w * long) * (h * long)).toBeLessThanOrEqual(12_000_001);    // within what phones draw
    expect(posterScale(posterLayout(400, 0, false).height)).toBe(1);
  });
});
