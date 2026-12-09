import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));

import { ranks, sortSheet, testNumbers, type SheetRow } from "./classTestRegister";

const row = (studentId: string, rollNo: string, marks: number | null, absent = false): SheetRow =>
  ({ studentId, name: studentId, rollNo, parentPhone: null, parentName: null, marks, absent, inClass: true });

describe("testNumbers", () => {
  it("average / highest / lowest over marked students; absent counted apart", () => {
    expect(testNumbers([{ marks: "18.00", absent: false }, { marks: 12, absent: false }, { marks: null, absent: true }]))
      .toEqual({ scored: 2, absent: 1, avg: 15, highest: 18, lowest: 12 });
  });
  it("no results → nulls", () => {
    expect(testNumbers([])).toEqual({ scored: 0, absent: 0, avg: null, highest: null, lowest: null });
  });
});

describe("sortSheet", () => {
  it("numeric roll order (2 before 10), then name", () => {
    expect(sortSheet([row("c", "10", 1), row("a", "2", 1), row("b", "", 1)]).map((r) => r.studentId)).toEqual(["b", "a", "c"]);
  });
});

describe("ranks", () => {
  it("highest = 1, ties share a rank, absent / not entered have none", () => {
    const r = ranks([row("a", "1", 18), row("b", "2", 20), row("c", "3", 18), row("d", "4", 9), row("e", "5", null, true), row("f", "6", null)]);
    expect(Object.fromEntries(r)).toEqual({ b: 1, a: 2, c: 2, d: 4 });
  });
});
