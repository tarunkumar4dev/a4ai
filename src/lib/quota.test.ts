import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import {
  PlanLimitError, backendError, detailText, meterPercent, meterText, parsePlanLimit, planLimitOf, planLimitText, upgradePath,
} from "@/lib/quota";

// exactly what app/core/quota.py refusal() sends
const REFUSAL = {
  code: "limit_reached", feature_key: "test_generated", feature: "Test papers & worksheets", unit: "papers",
  plan: "free", limit: 2, used: 2, resets_at: "2027-01-01T00:00:00+00:00",
  upgrade_to: { slug: "starter", name: "Starter", price_paise: 19900, extra_paise: 19900, limit: 10 },
  error: "limit_reached", message: "Is mahine ki limit poori ho gayi. / Monthly limit reached.", upgrade_url: "/pricing",
};

describe("plan refusal", () => {
  it("builds the card from the payload", () => {
    const l = parsePlanLimit(REFUSAL)!;
    const t = planLimitText(l);
    expect(t.title).toBe("Monthly limit reached");
    expect(t.body).toBe("Test papers & worksheets: 2 of 2 used this month. Starter gives you 10 a month. Your limit resets on 1 January.");
    expect(t.action).toBe("Upgrade to Starter (₹199/month)");
    expect(upgradePath(l)).toBe("/payment?plan=starter&cycle=monthly");
  });

  it("says a locked feature is worth trying", () => {
    const l = parsePlanLimit({ ...REFUSAL, code: "feature_locked", limit: 0, used: 0, feature: "Voice questions", feature_key: "voice_query" })!;
    const t = planLimitText(l);
    expect(t.title).toBe("Not in your plan yet");
    expect(t.body).toBe("You should also try: Voice questions. It comes with the Starter plan.");
  });

  it("works without a bigger plan, for plans not sold online, and with an old backend", () => {
    const none = parsePlanLimit({ ...REFUSAL, upgrade_to: null })!;
    expect(planLimitText(none).action).toBe("See plans");
    expect(upgradePath(none)).toBe("/pricing");
    const inst = parsePlanLimit({ ...REFUSAL, upgrade_to: { ...REFUSAL.upgrade_to, slug: "institute_scale", limit: -1 } })!;
    expect(upgradePath(inst)).toBe("/pricing");
    expect(planLimitText(inst).body).toContain("has no monthly limit");
    const old = parsePlanLimit({ error: "limit_reached", message: "x", used: 2, limit: 2, upgrade_url: "/pricing" })!;
    expect(planLimitText(old).body).toBe("Test papers & worksheets: 2 of 2 used this month.");
  });

  it("is not confused by other errors", () => {
    for (const d of [null, "Module not found", [], { code: "slug_collision" }, { error: "duplicate_request" }, { code: "limit_reached" }])
      expect(parsePlanLimit(d)).toBeNull();
  });
});

describe("errors never read [object Object]", () => {
  it("ApiError keeps a string and carries the refusal", () => {
    const e = new ApiError(403, REFUSAL);
    expect(e.detail).toContain("2 of 2 used");
    expect(planLimitOf(e)?.limit).toBe(2);
    expect(new ApiError(503, { error: "service_error", message: "Thodi der baad. / Unable to verify usage." }).detail).toBe("Unable to verify usage.");
    expect(new ApiError(422, [{ loc: ["body"], msg: "bad" }]).detail).toContain("bad");
    expect(planLimitOf(new ApiError(500, "x"))).toBeNull();
  });

  it("backendError picks the right error", () => {
    const e = backendError({ detail: REFUSAL }, "Failed");
    expect(e).toBeInstanceOf(PlanLimitError);
    expect(planLimitOf(e)?.used).toBe(2);
    expect(backendError({ detail: "File too large" }, "Failed").message).toBe("File too large");
    expect(backendError({ detail: { foo: 1 } }, "Failed").message).toBe("Failed");
    expect(backendError(null, "Failed").message).toBe("Failed");
    expect(detailText({ message: "See https://a4ai.in/pricing" }, "")).toBe("See https://a4ai.in/pricing");
  });
});

describe("dashboard meter", () => {
  it("shows the server's numbers as they are", () => {
    expect(meterText({ used: 2, limit: 2 })).toBe("2/2 tests used");
    expect(meterText({ used: 0, limit: 0 })).toBe("0/0 tests used");
    expect(meterText({ used: 7, limit: -1 })).toBe("7 tests used · no monthly limit");
    expect(meterText(null)).toBeNull();
    expect([meterPercent({ used: 1, limit: 2 }), meterPercent({ used: 9, limit: 2 }), meterPercent({ used: 0, limit: 0 }),
      meterPercent({ used: 9, limit: -1 }), meterPercent(null)]).toEqual([50, 100, 100, 0, 0]);
  });
});
