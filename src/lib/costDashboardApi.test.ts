import { describe, expect, it, vi } from "vitest";
import { CostApiError, CostReportCache, fetchCostReport, parseCostReport, type CostReport } from "./costDashboardApi";

const RANGE = { from: "2026-11-26", to: "2026-12-25" };

const FULL = {
  currency: "INR", from: "2026-11-26", to: "2026-12-25", generated_at: "2026-12-25T10:15:00Z",
  totals: { calls: 10, input_tokens: 1000, output_tokens: 500, cost_inr: 12.5 },
  by_feature: [{ feature: "paper_generator", label: "Paper generator", calls: 10, input_tokens: 1000, output_tokens: 500, cost_inr: 12.5, cost_per_call_inr: 1.25 }],
  by_day: [{ day: "2026-12-24", feature: "paper_generator", calls: 10, cost_inr: 12.5 }],
  by_model: [{ model: "gemini-3.5-flash-lite", calls: 10, input_tokens: 1000, output_tokens: 500, cost_inr: 12.5 }],
  top_institutes: [{ institute_id: "i1", name: "Education Beast", calls: 10, cost_inr: 12.5 }],
  top_teachers: [{ teacher_id: "t1", name: "Rahul Sir", institute_name: "Education Beast", calls: 10, cost_inr: 12.5 }],
  unattributed_cost_inr: 1.5,
};

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

describe("parseCostReport", () => {
  it("reads the full contract unchanged", () => {
    expect(parseCostReport(FULL)).toEqual(FULL);
  });
  it("survives missing arrays and nulls", () => {
    const r = parseCostReport({ currency: "INR", totals: null, by_feature: null, by_day: undefined, by_model: "x", top_institutes: [null, 3], unattributed_cost_inr: null }, RANGE);
    expect(r.by_feature).toEqual([]);
    expect(r.by_day).toEqual([]);
    expect(r.by_model).toEqual([]);
    expect(r.top_institutes).toEqual([]);
    expect(r.top_teachers).toEqual([]);
    expect(r.totals).toEqual({ calls: 0, input_tokens: 0, output_tokens: 0, cost_inr: 0 });
    expect(r.unattributed_cost_inr).toBe(0);
    expect(r.from).toBe(RANGE.from); // filled from the request
    expect(r.to).toBe(RANGE.to);
  });
  it("turns bad numbers into 0 and reads numeric strings", () => {
    const r = parseCostReport({
      by_feature: [{ feature: "a", calls: "7", cost_inr: "12.50", input_tokens: null, output_tokens: "abc", cost_per_call_inr: null }],
    });
    expect(r.by_feature[0]).toMatchObject({ calls: 7, cost_inr: 12.5, input_tokens: 0, output_tokens: 0 });
    expect(r.by_feature[0].cost_per_call_inr).toBeCloseTo(12.5 / 7);
  });
  it("cost per call is 0, not NaN, when there were no calls", () => {
    const r = parseCostReport({ by_feature: [{ feature: "a", calls: 0, cost_inr: 0 }] });
    expect(r.by_feature[0].cost_per_call_inr).toBe(0);
  });
  it("sums the totals from the features when the totals are missing", () => {
    const r = parseCostReport({ by_feature: [{ feature: "a", calls: 2, cost_inr: 1 }, { feature: "b", calls: 3, cost_inr: 2 }] });
    expect(r.totals).toMatchObject({ calls: 5, cost_inr: 3 });
  });
  it("drops day rows with no real day, trims timestamps, defaults blank names", () => {
    const r = parseCostReport({
      by_day: [{ day: "2026-12-01T00:00:00+05:30", feature: "a", cost_inr: 1 }, { day: "soon", feature: "a", cost_inr: 1 }, { feature: "a" }, { day: "2026-12-02", cost_inr: 2 }],
      by_model: [{ cost_inr: 1 }],
    });
    expect(r.by_day.map((d) => [d.day, d.feature])).toEqual([["2026-12-01", "a"], ["2026-12-02", "other"]]);
    expect(r.by_model[0].model).toBe("unknown");
  });
  it("rejects a non-object and a non-rupee currency", () => {
    for (const bad of [null, "html", [], 5]) expect(() => parseCostReport(bad)).toThrow(CostApiError);
    expect(() => parseCostReport({ currency: "USD" })).toThrow(/rupees/);
  });
});

describe("fetchCostReport", () => {
  const token = () => Promise.resolve("jwt-1");

  it("sends from / to and the bearer token to /api/v1/admin/costs", async () => {
    const fetchImpl = vi.fn(() => reply(200, FULL));
    const r = await fetchCostReport(RANGE, { getToken: token, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r.totals.cost_inr).toBe(12.5);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.pathname).toBe("/api/v1/admin/costs");
    expect(u.searchParams.get("from")).toBe("2026-11-26");
    expect(u.searchParams.get("to")).toBe("2026-12-25");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer jwt-1");
    expect(init.method).toBe("GET");
  });
  it("with no session it does not call the server", async () => {
    const fetchImpl = vi.fn();
    await expect(fetchCostReport(RANGE, { getToken: () => Promise.resolve(null), fetchImpl: fetchImpl as unknown as typeof fetch }))
      .rejects.toMatchObject({ kind: "unauthenticated" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it.each([
    [401, "unauthenticated"], [403, "forbidden"], [500, "server"], [404, "server"],
  ])("maps HTTP %i to %s", async (status, kind) => {
    await expect(fetchCostReport(RANGE, { getToken: token, fetchImpl: (() => reply(status, { detail: "x" })) as unknown as typeof fetch }))
      .rejects.toMatchObject({ kind, status });
  });
  it("shows a 4xx detail but hides a 5xx one", async () => {
    const e4 = await fetchCostReport(RANGE, { getToken: token, fetchImpl: (() => reply(422, { detail: "from must be before to" })) as unknown as typeof fetch }).catch((e) => e);
    expect(e4.message).toBe("from must be before to");
    const e5 = await fetchCostReport(RANGE, { getToken: token, fetchImpl: (() => reply(500, { detail: "Traceback ..." })) as unknown as typeof fetch }).catch((e) => e);
    expect(e5.message).not.toContain("Traceback");
  });
  it("reports a network failure and an unreadable body", async () => {
    await expect(fetchCostReport(RANGE, { getToken: token, fetchImpl: (() => Promise.reject(new TypeError("Failed to fetch"))) as unknown as typeof fetch }))
      .rejects.toMatchObject({ kind: "network" });
    await expect(fetchCostReport(RANGE, { getToken: token, fetchImpl: (() => reply(200, "<html>")) as unknown as typeof fetch }))
      .rejects.toMatchObject({ kind: "bad_response" });
  });
});

describe("CostReportCache", () => {
  const report = (n: number) => ({ ...parseCostReport(FULL), unattributed_cost_inr: n }) as CostReport;

  it("asks once per range and answers the rest from memory", async () => {
    const c = new CostReportCache();
    const loader = vi.fn(() => Promise.resolve(report(1)));
    await c.load(RANGE, loader);
    await c.load(RANGE, loader);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(c.peek(RANGE)?.unattributed_cost_inr).toBe(1);
    await c.load({ from: "2026-12-19", to: "2026-12-25" }, loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });
  it("two callers at the same time share one request", async () => {
    const c = new CostReportCache();
    const loader = vi.fn(() => new Promise<CostReport>((r) => setTimeout(() => r(report(2)), 5)));
    const [a, b] = await Promise.all([c.load(RANGE, loader), c.load(RANGE, loader)]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });
  it("force asks again and keeps the new answer; a failure is not kept", async () => {
    const c = new CostReportCache();
    await c.load(RANGE, () => Promise.resolve(report(1)));
    await c.load(RANGE, () => Promise.resolve(report(2)), true);
    expect(c.peek(RANGE)?.unattributed_cost_inr).toBe(2);
    const c2 = new CostReportCache();
    await expect(c2.load(RANGE, () => Promise.reject(new CostApiError("server", "x")))).rejects.toThrow();
    expect(c2.peek(RANGE)).toBeUndefined();
    const again = vi.fn(() => Promise.resolve(report(3)));
    await c2.load(RANGE, again);
    expect(again).toHaveBeenCalledTimes(1);
  });
});
