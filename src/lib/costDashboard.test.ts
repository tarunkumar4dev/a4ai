import { describe, expect, it } from "vitest";
import {
  addDays, buildCostQuery, buildDailySeries, chartSummary, costPerCall, detectPreset, eachDay, featureColor, featureLabel,
  formatCount, formatDayLong, formatGeneratedAt, formatInr, formatInrCompact, formatInrPerCall, formatPercent, formatRangeLabel,
  isIsoDay, istToday, mostExpensiveFeature, parseCostQuery, presetRange, seriesKey, sortByCost, spanDays, topN, usedModels, validateRange,
} from "./costDashboard";
import type { CostByFeature } from "./costDashboardApi";

describe("IST days", () => {
  it("reads today in India whatever the browser zone is", () => {
    expect(istToday(new Date("2026-12-24T18:29:59Z"))).toBe("2026-12-24"); // 23:59:59 IST
    expect(istToday(new Date("2026-12-24T18:30:00Z"))).toBe("2026-12-25"); // midnight IST
    expect(istToday(new Date("2026-12-31T19:00:00Z"))).toBe("2027-01-01");
  });
  it("adds days across month, year and leap days", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(spanDays("2026-12-01", "2026-12-01")).toBe(1);
    expect(spanDays("2026-11-26", "2026-12-25")).toBe(30);
  });
  it("accepts real days only", () => {
    expect(isIsoDay("2026-02-28")).toBe(true);
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("26-12-2026")).toBe(false);
    expect(isIsoDay(null)).toBe(false);
    expect(eachDay("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(eachDay("2026-12-02", "2026-12-01")).toEqual([]);
  });
});

describe("presets", () => {
  it("counts today as the last day", () => {
    expect(presetRange("7d", "2026-12-25")).toEqual({ from: "2026-12-19", to: "2026-12-25" });
    expect(presetRange("30d", "2026-12-25")).toEqual({ from: "2026-11-26", to: "2026-12-25" });
    expect(presetRange("month", "2026-12-25")).toEqual({ from: "2026-12-01", to: "2026-12-25" });
    expect(presetRange("30d", "2027-01-10")).toEqual({ from: "2026-12-12", to: "2027-01-10" });
  });
  it("the clicked preset wins when two cover the same days", () => {
    const r = presetRange("month", "2026-12-07"); // = last 7 days
    expect(detectPreset(r, "2026-12-07")).toBe("7d");
    expect(detectPreset(r, "2026-12-07", "month")).toBe("month");
    expect(detectPreset({ from: "2026-12-02", to: "2026-12-07" }, "2026-12-07")).toBe("custom");
  });
  it("validates a custom range", () => {
    expect(validateRange("2026-12-01", "2026-12-25", "2026-12-25")).toBeNull();
    expect(validateRange("", "2026-12-25", "2026-12-25")).toMatch(/both/);
    expect(validateRange("2026-12-25", "2026-12-01", "2026-12-25")).toMatch(/start date/);
    expect(validateRange("2026-12-01", "2026-12-26", "2026-12-25")).toMatch(/after today/);
    expect(validateRange("2025-01-01", "2026-12-25", "2026-12-25")).toMatch(/at most 366/);
  });
});

describe("URL query", () => {
  const today = "2026-12-25";
  it("defaults to the last 30 days", () => {
    const q = parseCostQuery(new URLSearchParams(""), today);
    expect(q).toMatchObject({ range: { from: "2026-11-26", to: today }, preset: "30d", explicit: false, invalid: false });
  });
  it("reads from / to and finds the preset", () => {
    const q = parseCostQuery(new URLSearchParams("from=2026-12-19&to=2026-12-25"), today);
    expect(q).toMatchObject({ preset: "7d", explicit: true, invalid: false });
    expect(parseCostQuery(new URLSearchParams("from=2026-12-01&to=2026-12-10"), today).preset).toBe("custom");
  });
  it("range=7d alone works; junk falls back and says so", () => {
    expect(parseCostQuery(new URLSearchParams("range=7d"), today).range.from).toBe("2026-12-19");
    const bad = parseCostQuery(new URLSearchParams("from=2026-12-25&to=2026-12-01"), today);
    expect(bad).toMatchObject({ preset: "30d", invalid: true, explicit: false });
    expect(parseCostQuery(new URLSearchParams("from=2026-12-01"), today).invalid).toBe(true);
  });
  it("round-trips", () => {
    const p = buildCostQuery({ from: "2026-12-19", to: today }, "7d");
    expect(p.toString()).toBe("range=7d&from=2026-12-19&to=2026-12-25");
    expect(buildCostQuery({ from: "2026-12-01", to: "2026-12-10" }, "custom").has("range")).toBe(false);
  });
});

describe("rupee and number text", () => {
  it("formats rupees in en-IN", () => {
    expect(formatInr(1234.5)).toBe("₹1,234.50");
    expect(formatInr(1234567.891)).toBe("₹12,34,567.89");
    expect(formatInr(0)).toBe("₹0.00");
    expect(formatInr(-0.001)).toBe("₹0.00");
    expect(formatInr(-5)).toBe("-₹5.00");
    expect(formatInr(null)).toBe("—");
    expect(formatInr(NaN)).toBe("—");
  });
  it("shows small per-call costs with 4 decimals", () => {
    expect(formatInrPerCall(0.0123)).toBe("₹0.0123");
    expect(formatInrPerCall(2.5)).toBe("₹2.50");
    expect(formatInrPerCall(0.00001)).toBe("<₹0.0001");
    expect(formatInrPerCall(null)).toBe("—");
  });
  it("shortens axis ticks", () => {
    expect(formatInrCompact(0)).toBe("₹0");
    expect(formatInrCompact(0.25)).toBe("₹0.25");
    expect(formatInrCompact(12.5)).toBe("₹12.5");
    expect(formatInrCompact(1200)).toBe("₹1.2k");
    expect(formatInrCompact(300000)).toBe("₹3L");
    expect(formatInrCompact(25000000)).toBe("₹2.5Cr");
  });
  it("counts and shares", () => {
    expect(formatCount(1234567)).toBe("12,34,567");
    expect(formatCount(undefined)).toBe("—");
    expect(formatPercent(1, 3)).toBe("33.3%");
    expect(formatPercent(1, 2)).toBe("50%");
    expect(formatPercent(1, 0)).toBe("—");
    expect(formatPercent(0, 10)).toBe("0%");
    expect(formatPercent(0.001, 10)).toBe("<0.1%");
    expect(formatPercent(0.01, 10)).toBe("0.1%");
  });
  it("cost per call with zero calls is null, never NaN", () => {
    expect(costPerCall(100, 4)).toBe(25);
    expect(costPerCall(100, 0)).toBeNull();
    expect(costPerCall(0, 0)).toBeNull();
    expect(costPerCall(NaN, 5)).toBeNull();
  });
  it("labels days and ranges", () => {
    expect(formatDayLong("2026-12-25", true)).toBe("Fri, 25 Dec 2026");
    expect(formatRangeLabel({ from: "2026-11-26", to: "2026-12-25" })).toBe("26 Nov – 25 Dec 2026");
    expect(formatRangeLabel({ from: "2025-12-28", to: "2026-01-03" })).toBe("28 Dec 2025 – 3 Jan 2026");
    expect(formatRangeLabel({ from: "2026-12-25", to: "2026-12-25" })).toBe("25 Dec 2026");
    expect(formatGeneratedAt("2026-12-25T10:15:00Z")).toBe("25 Dec 2026, 3:45 pm IST");
    expect(formatGeneratedAt("2026-12-25T18:30:00Z")).toBe("26 Dec 2026, 12:00 am IST");
    expect(formatGeneratedAt("nope")).toBe("");
  });
});

describe("feature labels and colours", () => {
  it("prefers the backend label, then the local map, then a readable key", () => {
    expect(featureLabel("paper_generator", "Question papers")).toBe("Question papers");
    expect(featureLabel("paper_generator", "  ")).toBe("Paper generator");
    expect(featureLabel("pyq_extract", null)).toBe("PYQ extraction");
    expect(featureLabel("new_thing_v2")).toBe("New thing v2");
    expect(featureLabel("")).toBe("Other");
  });
  it("gives an unknown feature one steady colour", () => {
    expect(featureColor("paper_generator")).toBe("#4f46e5");
    expect(featureColor("brand_new")).toBe(featureColor("brand_new"));
  });
});

const row = (feature: string, cost_inr: number, calls = 1): CostByFeature =>
  ({ feature, label: "", calls, input_tokens: 0, output_tokens: 0, cost_inr, cost_per_call_inr: 0 });

describe("sorting", () => {
  it("sorts by cost, ties by name, without touching the input", () => {
    const input = [{ n: "b", cost_inr: 5 }, { n: "a", cost_inr: 5 }, { n: "c", cost_inr: 9 }];
    expect(sortByCost(input, "desc", (r) => r.n).map((r) => r.n)).toEqual(["c", "a", "b"]);
    expect(sortByCost(input, "asc", (r) => r.n).map((r) => r.n)).toEqual(["a", "b", "c"]);
    expect(input[0].n).toBe("b");
    expect(topN(Array.from({ length: 15 }, (_, i) => ({ cost_inr: i })), 10)).toHaveLength(10);
  });
  it("picks the most expensive feature, or none when nothing was spent", () => {
    expect(mostExpensiveFeature([row("a", 1), row("b", 3)])?.feature).toBe("b");
    expect(mostExpensiveFeature([row("a", 0)])).toBeNull();
    expect(mostExpensiveFeature([])).toBeNull();
  });
});

describe("model rows", () => {
  it("leaves out a row with no calls and no cost, keeps any row that did something", () => {
    const rows = [{ m: "unknown", calls: 0, cost_inr: 0 }, { m: "a", calls: 3, cost_inr: 0 }, { m: "b", calls: 0, cost_inr: 0.5 }];
    expect(usedModels(rows).map((r) => r.m)).toEqual(["a", "b"]);
  });
});

describe("daily series", () => {
  const range = { from: "2026-12-01", to: "2026-12-04" };
  it("fills empty days and stacks biggest first", () => {
    const s = buildDailySeries([
      { day: "2026-12-02", feature: "a", calls: 1, cost_inr: 1.5 },
      { day: "2026-12-02", feature: "b", calls: 1, cost_inr: 3 },
      { day: "2026-12-04", feature: "a", calls: 1, cost_inr: 0.1 },
      { day: "2026-12-04", feature: "a", calls: 1, cost_inr: 0.2 },
    ], range, ["b", "a"]);
    expect(s.rows.map((r) => r.day)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(s.features).toEqual(["b", "a"]);
    expect(s.rows[0].total).toBe(0);
    expect(s.rows[1][seriesKey("b")]).toBe(3);
    expect(s.rows[3].total).toBe(0.3); // 0.1 + 0.2 without float noise
    expect(s.total).toBe(4.8);
    expect(s.peak).toEqual({ day: "2026-12-02", total: 4.5 });
  });
  it("keeps days outside the range, adds unlisted features, survives empty data", () => {
    const s = buildDailySeries([{ day: "2026-11-30", feature: "x", calls: 1, cost_inr: 2 }], range, []);
    expect(s.rows[0].day).toBe("2026-11-30");
    expect(s.features).toEqual(["x"]);
    const e = buildDailySeries([], range);
    expect(e.rows).toHaveLength(4);
    expect(e.peak).toBeNull();
    expect(chartSummary(e, range)).toMatch(/No cost in this range/);
  });
  it("a feature called day or total cannot clash with the row fields", () => {
    const s = buildDailySeries([{ day: "2026-12-01", feature: "total", calls: 1, cost_inr: 7 }], range);
    expect(s.rows[0].total).toBe(7);
    expect(s.rows[0].day).toBe("2026-12-01");
  });
  it("describes the chart in one sentence", () => {
    const s = buildDailySeries([{ day: "2026-12-02", feature: "a", calls: 1, cost_inr: 12.5 }], range);
    const t = chartSummary(s, range, { a: "Paper generator" });
    expect(t).toContain("1 Dec – 4 Dec 2026");
    expect(t).toContain("Total ₹12.50");
    expect(t).toContain("Highest day 2 Dec 2026: ₹12.50");
    expect(t).toContain("Paper generator");
  });
});
