import { describe, expect, it } from "vitest";
import { buildDailyReport, localToday, paginate, wrapText, type RawRecord } from "./dailyReport";

const rec = (session_id: string, status: string, name: string, roll_no: string): RawRecord => ({ session_id, status, students: { name, roll_no } });

const input = {
  sessions: [{ id: "s1", batch_id: "b1", subject_id: "sub", teacher_id: "t1", marked_at: null, created_at: "2026-12-05T04:00:00Z" }],
  records: [rec("s1", "present", "Ayush", "AM15"), rec("s1", "absent", "Ayush", "AM06"), rec("s1", "late", "Daksh", "AM11"), rec("s1", "leave", "Riya", "AM20")],
  assignments: [
    { teacher_id: "t1", batch_id: "b1", subject_id: "sub" },
    { teacher_id: "t2", batch_id: "b2", subject_id: null },
    { teacher_id: "t2", batch_id: "b2", subject_id: "sub" },
    { teacher_id: "gone", batch_id: "b2", subject_id: null },
  ],
  batches: [{ id: "b1", name: "9th Maths", department: "9th" }, { id: "b2", name: "10th Maths", department: "10th" }],
  subjects: new Map([["sub", "Maths"]]),
  teachers: new Map([["t1", "Abhishek"], ["t2", "Rahul"]]),
};

describe("buildDailyReport", () => {
  const r = buildDailyReport(input);

  it("counts late as present and keeps leave in the total", () => {
    expect(r.totals).toEqual({ classes: 1, teachers: 1, present: 2, absent: 1, leave: 1, pct: 50 });
  });

  it("adds the roll number only to repeated names, in roll order", () => {
    expect(r.classes[0].present).toEqual(["Daksh", "Ayush (AM15)"]);
    expect(r.classes[0].absent).toEqual(["Ayush (AM06)"]);
  });

  it("lists each unsaved teacher + batch once, active teachers only", () => {
    expect(r.pending).toEqual([{ batch: "10th Maths", subject: "—", teacher: "Rahul" }]);
  });

  it("has no percentage for an empty day", () => {
    expect(buildDailyReport({ ...input, sessions: [], records: [] }).totals.pct).toBeNull();
  });
});

describe("layout helpers", () => {
  it("wraps by width", () => {
    expect(wrapText("aa bb cc", 5, (s) => s.length)).toEqual(["aa bb", "cc"]);
  });

  it("paginates without splitting or losing blocks", () => {
    expect(paginate([60, 60, 60, 500], 130, 200)).toEqual([[0, 1], [2], [3]]);
  });

  it("uses the local calendar day", () => {
    expect(localToday(new Date(2026, 11, 6, 0, 30))).toBe("2026-12-06");
  });
});
