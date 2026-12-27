import { describe, expect, it } from "vitest";
import { buildAchievementsFromCount, getNextBadgeTarget } from "./achievements";

describe("achievement milestones", () => {
  it("enforces exact milestone boundaries 100 / 500 / 1000 / 2500", () => {
    const at99 = buildAchievementsFromCount(99);
    expect(at99.highest_tier).toBeNull();
    expect(at99.badges.map((b) => b.unlocked)).toEqual([false, false, false, false]);

    const at100 = buildAchievementsFromCount(100);
    expect(at100.highest_tier).toBe("bronze");
    expect(at100.badges.map((b) => b.unlocked)).toEqual([true, false, false, false]);

    const at500 = buildAchievementsFromCount(500);
    expect(at500.highest_tier).toBe("silver");
    expect(at500.badges.map((b) => b.unlocked)).toEqual([true, true, false, false]);

    const at1000 = buildAchievementsFromCount(1000);
    expect(at1000.highest_tier).toBe("gold");
    expect(at1000.badges.map((b) => b.unlocked)).toEqual([true, true, true, false]);

    const at2500 = buildAchievementsFromCount(2500);
    expect(at2500.highest_tier).toBe("platinum");
    expect(at2500.badges.map((b) => b.unlocked)).toEqual([true, true, true, true]);
  });

  it("computes remaining solves & percentage progress accurately", () => {
    const at250 = buildAchievementsFromCount(250);
    const target = getNextBadgeTarget(250, at250.badges);
    expect(target.currentBadge?.tier).toBe("bronze");
    expect(target.nextBadge?.tier).toBe("silver");
    expect(target.remaining).toBe(250);
    // (250 - 100) / (500 - 100) = 150 / 400 = 37.5 -> 38%
    expect(target.progressPct).toBe(38);

    const maxed = buildAchievementsFromCount(3000);
    expect(getNextBadgeTarget(3000, maxed.badges)).toMatchObject({
      nextBadge: null,
      remaining: 0,
      progressPct: 100,
    });
  });
});
