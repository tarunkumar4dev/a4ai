import { describe, expect, it } from "vitest";
import { performanceBand } from "./performanceBand";

describe("performanceBand", () => {
  it("red under 60, amber from 60, green from 80", () => {
    expect([0, 59.9, 60, 79.9, 80, 100].map(performanceBand)).toEqual(["low", "low", "fair", "fair", "good", "good"]);
  });
});
