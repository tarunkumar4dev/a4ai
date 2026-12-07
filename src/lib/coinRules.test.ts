import { describe, expect, it } from "vitest";
import { COIN_EVENT_LABEL, COIN_RULES, PRACTICE_NON_REWARD_RULES, normalizeEventType } from "./coinRules";

describe("coinRules", () => {
  it("keeps practice +1 coin active and contest +10 coin strictly inactive", () => {
    expect(COIN_RULES.PRACTICE_CORRECT.coins).toBe(1);
    expect(COIN_RULES.PRACTICE_CORRECT.active).toBe(true);
    expect(COIN_RULES.CONTEST_CORRECT.coins).toBe(10);
    expect(COIN_RULES.CONTEST_CORRECT.active).toBe(false);
    expect(PRACTICE_NON_REWARD_RULES.length).toBeGreaterThanOrEqual(3);
  });

  it("normalizes server event types and maps legacy fallbacks cleanly", () => {
    expect(normalizeEventType("PRACTICE_CORRECT", "earn", 1)).toBe("PRACTICE_CORRECT");
    expect(normalizeEventType("CONTEST_CORRECT", "earn", 10)).toBe("CONTEST_CORRECT");
    expect(normalizeEventType("REVERSAL", "spend", -1)).toBe("REVERSAL");
    expect(normalizeEventType(undefined, "spend", -50)).toBe("ADJUSTMENT");
    expect(normalizeEventType(undefined, "earn", -10)).toBe("ADJUSTMENT");
    expect(normalizeEventType(undefined, "earn", 100)).toBe("BONUS");
    expect(COIN_EVENT_LABEL.PRACTICE_CORRECT.badge).toBe("Practice");
  });
});
