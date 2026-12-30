import { describe, expect, it } from "vitest";
import { computeUsability, fetchQuestionRows, sortByUsability, PAGE } from "./testUsability";
import { notQueuedNotice } from "./queueNotice";

const ids = ["a", "b", "c"];
const rows = (...t: string[]) => t.map(test_id => ({ test_id }));

describe("computeUsability", () => {
  it("a failed lookup makes every test unknown, never usable", () => {
    expect([...computeUsability(ids, null, true).values()]).toEqual(["unknown", "unknown", "unknown"]);
    // an error with rows in hand is still an error
    expect([...computeUsability(ids, rows("a"), true).values()]).toEqual(["unknown", "unknown", "unknown"]);
  });
  it("an empty result while tests exist is unknown, not usable", () => {
    expect([...computeUsability(ids, [], false).values()]).toEqual(["unknown", "unknown", "unknown"]);
  });
  it("a mix: tests with rows are yes, tests without are no", () => {
    const u = computeUsability(ids, rows("a", "a", "c"), false);
    expect(u.get("a")).toBe("yes");
    expect(u.get("b")).toBe("no");
    expect(u.get("c")).toBe("yes");
  });
  it("every test has rows: all yes", () => {
    expect([...computeUsability(ids, rows("a", "b", "c"), false).values()]).toEqual(["yes", "yes", "yes"]);
  });
  it("no tests at all: nothing to say", () => {
    expect(computeUsability([], [], false).size).toBe(0);
  });
});

describe("sortByUsability", () => {
  it("usable first, unknown next, no-questions last; order kept inside a group", () => {
    const list = [
      { id: "1", usability: "no" as const }, { id: "2", usability: "yes" as const }, { id: "3", usability: "unknown" as const },
      { id: "4", usability: "yes" as const }, { id: "5", usability: "no" as const },
    ];
    expect(sortByUsability(list).map(t => t.id)).toEqual(["2", "4", "3", "1", "5"]);
  });
});

describe("fetchQuestionRows", () => {
  it("reads past the 1000-row page cap", async () => {
    const calls: [number, number][] = [];
    const { rows: got, failed } = await fetchQuestionRows(async (from, to) => {
      calls.push([from, to]);
      const n = from === 0 ? PAGE : 250;
      return { data: Array.from({ length: n }, () => ({ test_id: from === 0 ? "a" : "z" })), error: null };
    });
    expect(failed).toBe(false);
    expect(got).toHaveLength(PAGE + 250);
    expect(calls).toEqual([[0, 999], [1000, 1999]]);
    // a test whose rows sit only on page 2 is still found
    expect(computeUsability(["z"], got, false).get("z")).toBe("yes");
  });
  it("an error on any page, or a throw, is a failure", async () => {
    const e1 = await fetchQuestionRows(async from => from === 0 ? { data: Array.from({ length: PAGE }, () => ({ test_id: "a" })), error: null } : { data: null, error: { message: "boom" } });
    expect(e1).toEqual({ rows: null, failed: true });
    const e2 = await fetchQuestionRows(async () => { throw new Error("net"); });
    expect(e2).toEqual({ rows: null, failed: true });
  });
});

describe("notQueuedNotice", () => {
  it("is silent when everything was queued", () => {
    expect(notQueuedNotice(3, 3)).toBeNull();
    expect(notQueuedNotice(0, 0)).toBeNull();
    expect(notQueuedNotice(2, undefined as unknown as number)).toBeNull();
  });
  it("queued 0 says the copies have no page photos", () => {
    expect(notQueuedNotice(4, 0)).toMatch(/4 copies have no page photos/);
    expect(notQueuedNotice(1, 0)).toMatch(/this copy has no page photos/);
  });
  it("partial says how many were left out", () => {
    expect(notQueuedNotice(5, 3)).toMatch(/3 copies sent.*2 copies were left out/);
    expect(notQueuedNotice(2, 1)).toMatch(/1 copy was left out/);
  });
});
