import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));

import {
  classTestErrorText, formatMarks, isMissingFunction, isMissingTable, markStats, marksRow, parseMarks, parseMaxMarks,
  savedInput, summarizeBySubject, type StudentTestResult,
} from "./classTests";

describe("parseMaxMarks (the 'Out of' box)", () => {
  it("accepts whole and half marks", () => {
    expect(parseMaxMarks("20")).toEqual({ value: 20, error: null });
    expect(parseMaxMarks(" 12.5 ")).toEqual({ value: 12.5, error: null });
  });
  it("refuses empty, 0, too big, junk and 3 decimals", () => {
    expect(parseMaxMarks("").error).toMatch(/Enter the total/);
    expect(parseMaxMarks("0").error).toMatch(/between 1 and 1000/);
    expect(parseMaxMarks("1001").error).toMatch(/between 1 and 1000/);
    expect(parseMaxMarks("2a").error).toMatch(/number/);
    expect(parseMaxMarks("1.234").error).toMatch(/number/);
    expect(parseMaxMarks(".5").error).toMatch(/number/);
  });
});

describe("parseMarks (a student's box)", () => {
  it("blank = nothing entered, not an error", () => {
    expect(parseMarks("", 20)).toEqual({ value: null, error: null });
    expect(parseMarks("   ", 20)).toEqual({ value: null, error: null });
  });
  it("0 .. max, decimals up to 2", () => {
    expect(parseMarks("0", 20).value).toBe(0);
    expect(parseMarks("20", 20).value).toBe(20);
    expect(parseMarks("7.25", 20).value).toBe(7.25);
  });
  it("above max / junk are errors", () => {
    expect(parseMarks("21", 20).error).toBe("Max 20");
    expect(parseMarks("12.5", 12).error).toBe("Max 12");
    expect(parseMarks("1..2", 20).error).toBe("Numbers only");
  });
  it("no max yet: only the number format is checked", () => {
    expect(parseMarks("55", null)).toEqual({ value: 55, error: null });
  });
});

describe("marksRow (what save_class_test gets)", () => {
  it("typed marks win, even for an absent student", () => {
    expect(marksRow("s", "15", "present", 20)).toEqual({ student_id: "s", marks: 15, absent: false });
    expect(marksRow("s", "15", "absent", 20)).toEqual({ student_id: "s", marks: 15, absent: false });
  });
  it("blank: absent / leave → absent for the test, present → nothing entered", () => {
    expect(marksRow("s", "", "absent", 20)).toEqual({ student_id: "s", marks: null, absent: true });
    expect(marksRow("s", "", "leave", 20)).toEqual({ student_id: "s", marks: null, absent: true });
    expect(marksRow("s", "", "present", 20)).toEqual({ student_id: "s", marks: null, absent: false });
  });
  it("an invalid box is never sent", () => {
    expect(marksRow("s", "25", "present", 20)).toBeNull();
  });
});

describe("markStats (the bar under the tick)", () => {
  const students = [
    { id: "a", status: "present" as const }, { id: "b", status: "present" as const },
    { id: "c", status: "absent" as const }, { id: "d", status: "absent" as const },
  ];
  it("counts entered marks out of present students (+ absent ones who got marks)", () => {
    expect(markStats(students, { a: "10", b: "", c: "", d: "5" }, 20)).toEqual({ entered: 2, expected: 3, avg: 7.5, highest: 10 });
  });
  it("invalid boxes don't count", () => {
    expect(markStats(students, { a: "99" }, 20)).toEqual({ entered: 0, expected: 2, avg: null, highest: null });
  });
});

describe("formatting", () => {
  it("formatMarks drops trailing zeros", () => {
    expect(formatMarks(20)).toBe("20");
    expect(formatMarks(12.5)).toBe("12.5");
    expect(formatMarks(7.25)).toBe("7.25");
    expect(formatMarks(null)).toBe("");
  });
  it("savedInput: absent shows a blank box (the P/A/L status says absent)", () => {
    expect(savedInput({ marks: 12.5, absent: false })).toBe("12.5");
    expect(savedInput({ marks: null, absent: true })).toBe("");
    expect(savedInput(undefined)).toBe("");
  });
});

describe("errors", () => {
  it("missing table / function = migration 49 not applied", () => {
    expect(isMissingTable({ code: "PGRST205", message: "Could not find the table 'public.class_tests' in the schema cache" })).toBe(true);
    expect(isMissingTable({ code: "42P01", message: 'relation "class_tests" does not exist' })).toBe(true);
    expect(isMissingTable({ message: 'relation "public.class_tests" does not exist' })).toBe(true);
    expect(isMissingTable({ code: "42703", message: 'column "absent" does not exist' })).toBe(false);
    expect(isMissingTable(null)).toBe(false);
    expect(isMissingFunction({ code: "PGRST202", message: "Could not find the function public.save_class_test" })).toBe(true);
  });
  it("classTestErrorText: server sentence, or a plain fallback", () => {
    expect(classTestErrorText({ message: "Marks for Aman must be between 0 and 20" })).toBe("Marks for Aman must be between 0 and 20");
    expect(classTestErrorText({ code: "PGRST202", message: "x" })).toMatch(/isn't installed/);
    expect(classTestErrorText({})).toBe("Marks not saved");
  });
});

describe("summarizeBySubject (report card)", () => {
  const r = (subject: string, marks: number | null, max: number, absent = false): StudentTestResult =>
    ({ testId: `${subject}${marks}${max}`, date: "2026-12-06", title: "t", maxMarks: max, marks, absent, subjectName: subject, batchName: "",
       pct: absent ? null : (marks! / max) * 100 });
  it("marks scored / possible per subject; absent tests don't count in the %", () => {
    const { subjects, overall } = summarizeBySubject([r("Maths", 18, 20), r("Maths", 5, 10), r("Science", null, 20, true), r("Science", 30, 40)]);
    expect(subjects).toEqual([
      { subject: "Maths", tests: 2, taken: 2, scored: 23, outOf: 30, pct: 76.7 },
      { subject: "Science", tests: 2, taken: 1, scored: 30, outOf: 40, pct: 75 },
    ]);
    expect(overall).toBe(75.7);
  });
  it("only absences → no %", () => {
    const { subjects, overall } = summarizeBySubject([r("SST", null, 20, true)]);
    expect(subjects[0].pct).toBeNull();
    expect(overall).toBeNull();
  });
});

import { buildReportCardMessage, buildTestMarksMessage, parseStudentMarks } from "./classTests";

describe("parseStudentMarks (get_portal_test_marks / get_my_test_marks rows)", () => {
  it("maps a row, keeps class numbers, computes %", () => {
    const [r] = parseStudentMarks([{ test_id: "t", test_date: "2026-12-06", title: "Sunday test", subject_name: "Physics",
      max_marks: "20.00", marks: "18.00", absent: false, class_avg: "15.0", class_highest: "20.00", class_taken: 6 }]);
    expect(r).toMatchObject({ testId: "t", maxMarks: 20, marks: 18, pct: 90, classAvg: 15, classHighest: 20, classTaken: 6, subjectName: "Physics" });
  });
  it("absent → no %; hidden class numbers stay null; junk rows are dropped", () => {
    const rows = parseStudentMarks([
      { test_id: "a", test_date: "2026-12-01", title: "", max_marks: 10, marks: null, absent: true, class_avg: null, class_highest: null, class_taken: 2 },
      { nope: true }, null,
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ absent: true, pct: null, classAvg: null, title: "Class test" });
    expect(parseStudentMarks("not a list")).toEqual([]);
  });
});

describe("WhatsApp messages", () => {
  const base = { guardianName: "Mrs Rao", instituteName: "MSIT", studentName: "Asha", className: "ECE-2", subjectName: "Physics",
    testTitle: "Sunday test", date: "2026-12-06", maxMarks: 20, teacherName: "Priya" };
  it("test marks: marks, %, class average", () => {
    const m = buildTestMarksMessage({ ...base, marks: 18, absent: false, classAvg: 14.5 });
    expect(m).toContain("Hi Mrs Rao, this is a message from MSIT.");
    expect(m).toContain('Asha (ECE-2) scored *18 / 20* (90%) in the Physics test "Sunday test"');
    expect(m).toContain("Class average: 14.5.");
    expect(m).toContain("\n\n— MSIT");
  });
  it("test marks: absent, no class average line without it", () => {
    const m = buildTestMarksMessage({ ...base, guardianName: "", marks: null, absent: true });
    expect(m).toContain("Hi Parent/Guardian");
    expect(m).toContain("*ABSENT*");
    expect(m).not.toContain("Class average");
  });
  it("report card: attendance, overall, per subject, latest tests", () => {
    const r = (subjectName: string, marks: number | null, maxMarks: number, absent = false) =>
      ({ testId: subjectName + marks, date: "2026-12-06", title: "T", maxMarks, marks, absent, subjectName, batchName: "", pct: null });
    const m = buildReportCardMessage({ guardianName: null, instituteName: "MSIT", studentName: "Asha", className: "ECE-2",
      attendancePct: 82, results: [r("Maths", 18, 20), r("SST", null, 20, true)] });
    expect(m).toContain("Attendance: *82%*");
    expect(m).toContain("Test marks overall: *90%*");
    expect(m).toContain("• Maths: 18/20 (90%)");
    expect(m).toContain("• SST: absent in every test");
    expect(m).toContain("SST – T: Absent");
    expect(m.split("\n").length).toBeGreaterThan(5);
  });
});
