import { describe, expect, it } from "vitest";
import {
  ADDONS, addonsFor, defaultPlan, estimate, planFromParams, planText, planToParams, RANGES, rupees, stepCount, totalRupees,
  type CustomPlan,
} from "./customPlan";

const plan = (over: Partial<CustomPlan>): CustomPlan => ({
  ...defaultPlan("institute"), papers: 0, sheets: 0, agent: false, addons: [], ...over,
});
const total = (over: Partial<CustomPlan>) => estimate(plan(over)).totalPaise;

describe("custom plan estimate", () => {
  it("charges per paper and per sheet by type", () => {
    expect(total({ papers: 10, paperType: "standard" })).toBe(2000);
    expect(total({ papers: 10, paperType: "cbse" })).toBe(5000);
    expect(total({ sheets: 100, checkType: "simple" })).toBe(20000);
    expect(total({ sheets: 100, checkType: "advanced" })).toBe(40000);
  });

  it("gives 30 agent questions free, then ₹0.75 each, and nothing when the agent is off", () => {
    expect(total({ agent: true, agentQuestions: 30 })).toBe(0);
    expect(total({ agent: true, agentQuestions: 31 })).toBe(75);
    expect(total({ agent: true, agentQuestions: 130 })).toBe(7500);
    expect(total({ agent: false, agentQuestions: 130 })).toBe(0);
  });

  it("matches the published monthly prices", () => {
    expect(Object.fromEntries(ADDONS.map((a) => [a.id, a.paise / 100]))).toEqual({
      attendance: 49, builder: 49, analytics: 49, junior: 49, modules: 99, fees: 199,
    });
    expect(total({ addons: ADDONS.map((a) => a.id) })).toBe(49400);
  });

  it("adds everything up", () => {
    const e = estimate(plan({ papers: 40, paperType: "cbse", sheets: 600, checkType: "advanced", agent: true, agentQuestions: 200, addons: ["attendance", "fees"] }));
    expect(e.lines.map((l) => l.paise)).toEqual([20000, 240000, 12750, 24800]);
    expect(totalRupees(e)).toBe("₹2,975.50");
  });

  it("never charges a teacher for an institute-only feature", () => {
    expect(addonsFor("teacher").map((a) => a.id)).not.toContain("fees");
    expect(estimate({ ...plan({ addons: ["fees"] }), audience: "teacher" }).totalPaise).toBe(0);
  });
});

describe("numbers", () => {
  it("formats paise only when there are any", () => {
    expect(rupees(75)).toBe("₹0.75");
    expect(rupees(15000000)).toBe("₹1,50,000");
  });
  it("steps to round numbers and stays in range", () => {
    const r = RANGES.institute.papers;
    expect(stepCount(7, 1, r)).toBe(10);
    expect(stepCount(7, -1, r)).toBe(5);
    expect(stepCount(10, -1, r)).toBe(5);
    expect(stepCount(0, -1, r)).toBe(0);
    expect(stepCount(r.cap, 1, r)).toBe(r.cap);
  });
});

describe("plan link", () => {
  it("round-trips", () => {
    const p = plan({ papers: 45, paperType: "cbse", sheets: 1200, checkType: "advanced", agent: true, agentQuestions: 250, addons: ["attendance", "fees"] });
    expect(planFromParams(planToParams(p))).toEqual(p);
    const none = plan({ papers: 0, sheets: 0, addons: [] });
    expect(planFromParams(planToParams(none))).toMatchObject({ papers: 0, sheets: 0, agent: false, addons: [] });
  });
  it("ignores junk", () => {
    const q = new URLSearchParams("plan=custom&for=admin&papers=-5&sheets=99999999&paper=x&check=&agent=abc&features=fees.hack");
    expect(planFromParams(q, "teacher")).toEqual({ ...defaultPlan("teacher"), sheets: RANGES.teacher.sheets.cap, agent: true, addons: [] });
  });
});

it("plan text lists only what was picked", () => {
  const t = planText(plan({ papers: 5, agent: true, agentQuestions: 20 }), "https://a4ai.in/x");
  expect(t).toContain("Test papers: 5 × ₹2 (standard) = ₹10");
  expect(t).toContain("Personal AI agent: Within the 30 free questions = free");
  expect(t).not.toContain("Answer sheet");
  expect(t).toContain("Estimated total: ₹10 / month");
});
