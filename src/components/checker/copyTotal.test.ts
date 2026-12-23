// The one total rule, run over the case table shared with the backend (copyTotal.cases.json).
import { describe, expect, it } from "vitest";
import table from "./copyTotal.cases.json";
import { copyTotal, finalTotal, graceBreakdown, totalOutOf, totalText, type TotalInput } from "./copyTotal";

type Case = {
  name: string; sheet: TotalInput; paper_max: number | null;
  expect: { earned: number; grace: number; total: number; text: string; out_of: string; breakdown: string | null } | null;
};
const CASES = (table as { cases: Case[] }).cases;

describe("copyTotal — shared case table", () => {
  it.each(CASES.map(c => [c.name, c] as const))("%s", (_name, c) => {
    const got = copyTotal(c.sheet, c.paper_max);
    if (c.expect == null) {
      expect(got).toBeNull();
      expect(totalText(c.sheet, c.paper_max)).toBeNull();
      expect(totalOutOf(c.sheet, c.paper_max)).toBeNull();
      expect(graceBreakdown(c.sheet, c.paper_max)).toBeNull();
      return;
    }
    expect(got).toMatchObject({ earned: c.expect.earned, grace: c.expect.grace, total: c.expect.total });
    expect(finalTotal(c.sheet, c.paper_max)).toBe(c.expect.total);
    expect(totalText(c.sheet, c.paper_max)).toBe(c.expect.text);
    expect(totalOutOf(c.sheet, c.paper_max)).toBe(c.expect.out_of);
    expect(graceBreakdown(c.sheet, c.paper_max)).toBe(c.expect.breakdown);
  });

  it("has the cases the rule promises", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(15);
  });
});

describe("what students and parents see", () => {
  it.each(CASES.filter(c => c.expect).map(c => [c.name, c] as const))("%s: one number, no split", (_name, c) => {
    for (const s of [totalText(c.sheet, c.paper_max)!, totalOutOf(c.sheet, c.paper_max)!]) {
      expect(s).not.toMatch(/\+|\*/);
      expect(s).not.toMatch(/grace/i);
    }
  });

  it("never passes the paper maximum because of grace", () => {
    for (const c of CASES) {
      const t = copyTotal(c.sheet, c.paper_max);
      if (!t || t.max == null) continue;
      expect(t.total <= t.max || t.grace === 0).toBe(true);
    }
  });
});
