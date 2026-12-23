import { describe, expect, it } from "vitest";
import { posterLayout, posterScale } from "./leaderboardPoster";

describe("posterLayout", () => {
  it("grows by one row height for every listed student", () => {
    const a = posterLayout(3, 0);
    const b = posterLayout(4, 0);
    expect(b.height - a.height).toBe(96);
    expect(b.rowsEnd - a.rowsEnd).toBe(96);
  });

  it("makes room for the podium and the footer under the card (no grace footnote: the marks are one number)", () => {
    const plain = posterLayout(5, 0);
    const podium = posterLayout(5, 3);
    expect(podium.rowsTop - plain.rowsTop).toBe(425 + 32);            // the tallest card + the gap
    expect(plain.cardBottom - plain.rowsEnd).toBe(32);
    expect(plain.height - plain.cardBottom).toBe(96);
    expect(plain.rowsTop).toBe(plain.podiumTop);                      // no podium: the list starts where it would be
  });

  it("is only a podium for the top three", () => {
    expect(posterLayout(0, 3).rowsEnd).toBe(posterLayout(0, 3).rowsTop);
  });
});

describe("posterScale", () => {
  it("is sharp (2×) for a normal picture", () => {
    expect(posterScale(posterLayout(10, 3).height)).toBe(2);
  });

  it("shrinks for a very long list so the canvas stays drawable, never below 1×", () => {
    const long = posterScale(posterLayout(60, 3).height);          // ~6,600 px tall
    expect(long).toBeGreaterThan(1);
    expect(long).toBeLessThan(2);
    const w = 1080, h = posterLayout(60, 3).height;
    expect((w * long) * (h * long)).toBeLessThanOrEqual(12_000_001);    // within what phones draw
    expect(posterScale(posterLayout(400, 0).height)).toBe(1);
  });
});
