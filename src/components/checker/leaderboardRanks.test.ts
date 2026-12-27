import { describe, expect, it } from "vitest";
import {
  assignBatches, averagePct, buildBoards, defaultScope, NO_CLASS, OVERALL, pickRows, placeLabel, placeOf, podiumOf,
  posterFileName, rankSheets, shareScopes,
} from "./leaderboardRanks";
import type { CheckSheet } from "./copyCheckerApi";
import { isPublishable } from "./checkerExport";

/** A checked copy: marks come from final_marks (status "approved"), grace marks on top. */
const sheet = (id: string, marks: number | null, extra: Partial<CheckSheet> = {}): CheckSheet => ({
  id, session_id: "ck", student_id: `st-${id}`, student_name: id.toUpperCase(), roll_no: null, pages: [],
  status: marks == null ? "uploaded" : "approved", ai_result: null, ai_marks: null, max_marks: 30,
  final_marks: marks, feedback: null, error: null, created_at: "", updated_at: "", ...extra,
} as CheckSheet);
const name = (s: CheckSheet) => s.student_name;
const ids = (rows: { s: CheckSheet }[]) => rows.map(r => r.s.id);

describe("rankSheets", () => {
  it("ranks by score; equal scores share a rank (1, 2, 2, 4)", () => {
    const rows = rankSheets([sheet("a", 20), sheet("b", 27), sheet("c", 24), sheet("d", 24), sheet("e", 10)], 30, name);
    expect(ids(rows)).toEqual(["b", "c", "d", "a", "e"]);
    expect(rows.map(r => r.rank)).toEqual([1, 2, 2, 4, 5]);
    expect(rows.map(r => r.tied)).toEqual([false, true, true, false, false]);
  });

  it("keeps a copy the check held back for the teacher, but the shared poster leaves it out", () => {
    // A held-back copy (migration 55) was missing from both the leaderboard and the "not checked" list, so the
    // teacher could not see the student at all. The teacher's ranking shows it; the poster parents see filters it
    // with the same isPublishable test ShareLeaderboard.tsx applies.
    const rows = rankSheets([
      sheet("a", 25), sheet("b", 28, { review_blocked: true }), sheet("c", 20, { review_blocked: false }),
    ], 30, name);
    expect(ids(rows)).toEqual(["b", "a", "c"]);
    expect(rows.map(r => r.rank)).toEqual([1, 2, 3]);
    expect(ids(rows.filter(r => isPublishable(r.s)))).toEqual(["a", "c"]);
  });

  it("counts grace marks, leaves out copies that are not checked, orders ties by name like before", () => {
    // an approved copy's final_marks already holds the grace marks: 25 from the AI + 2 grace = 27
    const rows = rankSheets([
      sheet("a", 25), sheet("b", 27, { grace_marks: 2 }), sheet("c", null), sheet("d", 25), sheet("e", 1, { status: "failed" }),
    ], 30, name);
    expect(ids(rows)).toEqual(["b", "a", "d"]);
    expect(rows.map(r => r.total)).toEqual([27, 25, 25]);
    expect(rows.map(r => r.rank)).toEqual([1, 2, 2]);
  });

  it("orders names the way people count: Student 2 before Student 10", () => {
    const a = sheet("x10", 20, { student_name: "Student 10" });
    const b = sheet("x2", 20, { student_name: "Student 2" });
    expect(ids(rankSheets([a, b], 30, name))).toEqual(["x2", "x10"]);
  });

  it("works out the percentage from the paper's marks, falling back to the copy's own maximum", () => {
    expect(rankSheets([sheet("a", 15)], 30, name)[0]).toMatchObject({ pct: 50, max: 30 });
    expect(rankSheets([sheet("a", 15, { max_marks: 20 })], null, name)[0]).toMatchObject({ pct: 75, max: 20 });
  });

  it("averagePct is rounded to one decimal, null for nobody", () => {
    expect(averagePct(rankSheets([sheet("a", 30), sheet("b", 20), sheet("c", 10)], 30, name))).toBe(66.7);
    expect(averagePct([])).toBeNull();
  });
});

describe("podium", () => {
  const rows = (marks: number[]) => rankSheets(marks.map((m, i) => sheet(`s${i}`, m)), 30, name);

  it("is the top three", () => {
    expect(ids(podiumOf(rows([10, 30, 20, 5])!))).toEqual(["s1", "s2", "s0"]);
  });

  it("is smaller for small classes", () => {
    expect(podiumOf(rows([30]))!).toHaveLength(1);
    expect(podiumOf(rows([30, 12]))!).toHaveLength(2);
    expect(podiumOf([])).toBeNull();
  });

  it("keeps ties together, as long as they fit three places", () => {
    expect(podiumOf(rows([30, 30, 12, 5]))!.map(r => r.rank)).toEqual([1, 1, 3]);   // gold, gold, bronze
    expect(podiumOf(rows([30, 20, 20, 5]))!.map(r => r.rank)).toEqual([1, 2, 2]);   // gold, silver, silver
  });

  it("gives way to medals in the list when four or more share the top three places", () => {
    expect(podiumOf(rows([30, 30, 30, 30, 5]))).toBeNull();
    expect(podiumOf(rows([30, 20, 10, 10, 5]))).toBeNull();                         // 1, 2, 3, 3
  });

  it("maps ranks to medals and names the places", () => {
    expect([1, 2, 3, 4].map(placeOf)).toEqual([1, 2, 3, null]);
    expect([1, 2, 3, 4, 11].map(placeLabel)).toEqual(["1st", "2nd", "3rd", "4th", "11th"]);
  });
});

describe("the shareable picture", () => {
  const rows = (marks: number[]) => rankSheets(marks.map((m, i) => sheet(`s${i}`, m)), 30, name);

  it("offers only the sizes that make sense for the class", () => {
    expect(shareScopes(2).map(s => s.id)).toEqual(["all"]);
    expect(shareScopes(3).map(s => s.id)).toEqual(["all"]);
    expect(shareScopes(8).map(s => s.id)).toEqual(["top3", "all"]);
    expect(shareScopes(10).map(s => s.id)).toEqual(["top3", "all"]);
    expect(shareScopes(23).map(s => [s.id, s.label])).toEqual([["top3", "Top 3"], ["top10", "Top 10"], ["all", "Everyone · 23"]]);
  });

  it("starts with ten for a big class and with everyone for a small one", () => {
    expect([5, 10, 11, 40].map(defaultScope)).toEqual(["all", "all", "top10", "top10"]);
  });

  it("picks the top students and keeps ties at the cut together", () => {
    const r = rows([30, 28, 26, 24, 22, 20, 18, 16, 14, 12, 10, 8]);          // 12 students, all different
    expect(pickRows(r, "top3")).toHaveLength(3);
    expect(pickRows(r, "top10")).toHaveLength(10);
    expect(pickRows(r, "all")).toHaveLength(12);
    const tied = rows([30, 28, 26, 26, 26, 20]);                                // third place shared by three
    expect(pickRows(tied, "top3").map(x => x.rank)).toEqual([1, 2, 3, 3, 3]);
    expect(pickRows(rows([30, 20]), "top3")).toHaveLength(2);                   // fewer than asked: everyone
  });

  it("names the file after the check and class, keeping any script", () => {
    expect(posterFileName("Unit Test 2 / Maths", "10-A")).toBe("Unit_Test_2_Maths_10-A_leaderboard.png");
    expect(posterFileName("इकाई परीक्षा", null)).toBe("इकाई_परीक्षा_leaderboard.png");
    expect(posterFileName("", null)).toBe("leaderboard_leaderboard.png");
    expect(posterFileName("x".repeat(200)).length).toBeLessThan(80);
  });
});

describe("assignBatches", () => {
  const scope = [{ id: "A", name: "10-A" }, { id: "B", name: "10-B" }, { id: "L", name: "Lab 1" }];
  const m = (o: Record<string, string[]>) => new Map(Object.entries(o));

  it("puts each copy under the batch its student is in", () => {
    const sheets = [sheet("a", 1, { student_id: "s1" }), sheet("b", 1, { student_id: "s2" })];
    const got = assignBatches(sheets, m({ s1: ["A"], s2: ["B"] }), scope);
    expect([...got]).toEqual([["a", "A"], ["b", "B"]]);
  });

  it("ignores batches that are not the teacher's, students without one, and copies typed in by name", () => {
    const sheets = [sheet("a", 1, { student_id: "s1" }), sheet("b", 1, { student_id: "s2" }), sheet("c", 1, { student_id: null }),
      sheet("d", 1, { student_id: "s4" })];
    const got = assignBatches(sheets, m({ s1: ["elsewhere"], s2: [] }), scope);
    expect([...got.values()]).toEqual([null, null, null, null]);
  });

  it("keeps two classes apart even when a lab group spans both of them", () => {
    // the lab (3 of this check's students) is bigger than 10-B (2), yet must not swallow 10-B's students
    const sheets = ["a1", "a2", "a3", "b1", "b2"].map(id => sheet(id, 1, { student_id: id }));
    const got = assignBatches(sheets, m({ a1: ["A"], a2: ["A"], a3: ["A", "L"], b1: ["B", "L"], b2: ["B", "L"] }), scope);
    expect([...got]).toEqual([["a1", "A"], ["a2", "A"], ["a3", "A"], ["b1", "B"], ["b2", "B"]]);
  });

  it("keeps a lab group together when the check was taken by the lab only", () => {
    const sheets = ["s1", "s2", "s3"].map(id => sheet(id, 1, { student_id: id }));
    const got = assignBatches(sheets, m({ s1: ["A", "L"], s2: ["B", "L"], s3: ["A", "L"] }), scope);
    expect([...got.values()]).toEqual(["L", "L", "L"]);
  });

  it("leaves unrelated students where they are while others are shared", () => {
    const sheets = ["s1", "s2", "s3"].map(id => sheet(id, 1, { student_id: id }));
    const got = assignBatches(sheets, m({ s1: ["A", "L"], s2: ["A"], s3: ["B"] }), scope);
    expect([...got.values()]).toEqual(["A", "A", "B"]);
  });

  it("breaks an even split with the check's own class, then by name — the same every visit", () => {
    const sheets = [sheet("x", 1, { student_id: "x" })];
    expect(assignBatches(sheets, m({ x: ["B", "A"] }), scope).get("x")).toBe("A");                // by name
    expect(assignBatches(sheets, m({ x: ["B", "A"] }), scope, "B").get("x")).toBe("B");           // the check's class
    expect(assignBatches(sheets, m({ x: ["A", "B"] }), scope).get("x")).toBe("A");                // input order never matters
  });
});

describe("buildBoards", () => {
  const scope = [{ id: "A", name: "10-A" }, { id: "B", name: "10-B" }];
  const sheets = [sheet("a1", 27), sheet("a2", 18), sheet("b1", 29), sheet("b2", 12), sheet("b3", null), sheet("x", 20)];
  const batchOf = new Map<string, string | null>([["a1", "A"], ["a2", "A"], ["b1", "B"], ["b2", "B"], ["b3", "B"], ["x", null]]);

  it("ranks every class on its own, so each has its own first place", () => {
    const { overall, classes } = buildBoards(sheets, 30, name, batchOf, scope);
    expect(classes.map(c => [c.label, ids(c.rows), c.rows.map(r => r.rank)])).toEqual([
      ["10-A", ["a1", "a2"], [1, 2]],
      ["10-B", ["b1", "b2"], [1, 2]],
      ["Other students", ["x"], [1]],
    ]);
    expect(classes.map(c => c.key)).toEqual(["A", "B", NO_CLASS]);
    expect(overall).toMatchObject({ key: OVERALL, label: "Overall" });
    expect(ids(overall.rows)).toEqual(["b1", "a1", "x", "a2", "b2"]);                      // the old combined ranking
  });

  it("leaves out classes with nothing checked yet", () => {
    const only = [sheet("a1", 27), sheet("b1", null)];
    const { classes } = buildBoards(only, 30, name, new Map([["a1", "A"], ["b1", "B"]]), scope);
    expect(classes.map(c => c.label)).toEqual(["10-A"]);
  });

  it("sorts classes the way people count: 10-A, 10-B ... Class 2 before Class 10", () => {
    const sc = [{ id: "c10", name: "Class 10" }, { id: "c2", name: "Class 2" }];
    const { classes } = buildBoards([sheet("p", 20), sheet("q", 10)], 30, name, new Map([["p", "c10"], ["q", "c2"]]), sc);
    expect(classes.map(c => c.label)).toEqual(["Class 2", "Class 10"]);
  });
});
