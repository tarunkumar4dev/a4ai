import { describe, expect, it, vi, beforeEach } from "vitest";
import { DELIVERED_TESTS_FILTER } from "@/lib/paperQuality";

const fromMock = vi.fn();

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    from: (...args: unknown[]) => fromMock(...args),
  },
}));

import { fetchTeacherUsageCounts, teacherUsageCountsKey } from "./useTeacherUsageCounts";

function makeChain(result: { count: number | null; error: { message: string } | null }) {
  const calls: Array<[string, ...unknown[]]> = [];
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "or", "in"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return { chain, calls };
}

describe("useTeacherUsageCounts", () => {
  beforeEach(() => {
    fromMock.mockReset();
  });

  it("queries tests and check_sheets using HEAD exact counts with the expected filters", async () => {
    const testsChain = makeChain({ count: 27, error: null });
    const sheetsChain = makeChain({ count: 52, error: null });
    fromMock.mockImplementation((table: string) => (table === "tests" ? testsChain.chain : sheetsChain.chain));

    const res = await fetchTeacherUsageCounts("teacher-1");
    expect(res).toEqual({ papersCreated: 27, papersChecked: 52 });

    expect(testsChain.calls).toEqual([
      ["select", "id", { count: "exact", head: true }],
      ["eq", "teacher_id", "teacher-1"],
      ["or", DELIVERED_TESTS_FILTER],
    ]);
    expect(sheetsChain.calls).toEqual([
      ["select", "id", { count: "exact", head: true }],
      ["eq", "teacher_id", "teacher-1"],
      ["in", "status", ["checked", "approved"]],
    ]);
  });

  it("returns null for a metric whose query errors without failing the other metric", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const testsChain = makeChain({ count: 14, error: null });
    const sheetsChain = makeChain({ count: null, error: { message: "boom" } });
    fromMock.mockImplementation((table: string) => (table === "tests" ? testsChain.chain : sheetsChain.chain));

    const res = await fetchTeacherUsageCounts("teacher-2");
    expect(res).toEqual({ papersCreated: 14, papersChecked: null });
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it("keys cache entries by userId", () => {
    expect(teacherUsageCountsKey("u1")).toEqual(["teacher-usage-counts", "u1"]);
    expect(teacherUsageCountsKey(undefined)).toEqual(["teacher-usage-counts", ""]);
  });
});
