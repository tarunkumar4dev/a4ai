// src/lib/classTests.ts — class test marks entered on the attendance sheet ("Attendance & Marks").
// DB: supabase/migrations/49_class_test_marks.sql — one test per class (batch) + subject + day, marks 0..max_marks
// or absent. Reads go through RLS (a4_can_view_batch); writes only through save_class_test / delete_class_test.
// Before 49 is applied the tables don't exist: loadClassTest says `available: false` and the sheet hides the tick.

import { supabase } from "@/lib/supabaseClient";

export interface ClassTest { id: string; title: string; maxMarks: number }
/** a saved result: marks, or absent (no row = nothing entered) */
export interface SavedResult { marks: number | null; absent: boolean }
export interface LoadedClassTest {
  /** false = migration 49 isn't on this database yet */
  available: boolean;
  test: ClassTest | null;
  results: Record<string, SavedResult>;
}

export const DEFAULT_TEST_TITLE = "Class test";
export const MAX_TEST_MARKS = 1000;

type PgError = { code?: string; message?: string } | null;

/** "relation does not exist" (Postgres) / "Could not find the table … in the schema cache" (PostgREST) */
export function isMissingTable(e: PgError): boolean {
  if (!e) return false;
  return e.code === "42P01" || e.code === "PGRST205" || /could not find the table|relation "[^"]*" does not exist/i.test(e.message ?? "");
}

/** "Could not find the function …" — 49 not applied yet */
export function isMissingFunction(e: PgError): boolean {
  if (!e) return false;
  return e.code === "PGRST202" || e.code === "42883" || /could not find the function/i.test(e.message ?? "");
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 20 → "20", 12.5 → "12.5", 7.25 → "7.25" */
export function formatMarks(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "";
  return String(Math.round(n * 100) / 100);
}

export type ParsedNumber = { value: number | null; error: string | null };

/** "Out of" box: required, 1–1000, at most 2 decimals. */
export function parseMaxMarks(raw: string): ParsedNumber {
  const s = raw.trim();
  if (!s) return { value: null, error: "Enter the total marks (out of)" };
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return { value: null, error: "Out of must be a number like 20 or 12.5" };
  const v = Number(s);
  if (v <= 0 || v > MAX_TEST_MARKS) return { value: null, error: `Out of must be between 1 and ${MAX_TEST_MARKS}` };
  return { value: v, error: null };
}

/** One student's marks box: empty = nothing entered; else 0..max, at most 2 decimals. */
export function parseMarks(raw: string, max: number | null): ParsedNumber {
  const s = raw.trim();
  if (!s) return { value: null, error: null };
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return { value: null, error: "Numbers only" };
  const v = Number(s);
  if (max != null && v > max) return { value: null, error: `Max ${formatMarks(max)}` };
  return { value: v, error: null };
}

export type AttendanceStatus = "present" | "absent" | "leave";
export interface MarksRow { student_id: string; marks: number | null; absent: boolean }

/**
 * What save_class_test receives for one student:
 *   marks typed            → those marks (even if marked absent: they may have taken it later)
 *   blank + absent / leave → absent
 *   blank + present        → nothing entered (the server removes an older result)
 */
export function marksRow(studentId: string, raw: string, status: AttendanceStatus, max: number | null): MarksRow | null {
  const p = parseMarks(raw, max);
  if (p.error) return null;
  if (p.value != null) return { student_id: studentId, marks: p.value, absent: false };
  return { student_id: studentId, marks: null, absent: status !== "present" };
}

/** The box's text for a saved result (absent → blank: the status shows it). */
export const savedInput = (r: SavedResult | undefined) => (r && !r.absent ? formatMarks(r.marks) : "");

export interface MarkStats { entered: number; expected: number; avg: number | null; highest: number | null }

/** Entered marks among everyone, "expected" = students marked present or with marks typed. */
export function markStats(
  students: { id: string; status: AttendanceStatus }[], inputs: Record<string, string>, max: number | null,
): MarkStats {
  const vals: number[] = [];
  let expected = 0;
  for (const s of students) {
    const p = parseMarks(inputs[s.id] ?? "", max);
    if (p.value != null && !p.error) vals.push(p.value);
    if (s.status === "present" || (p.value != null && !p.error)) expected += 1;
  }
  return {
    entered: vals.length, expected,
    avg: vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null,
    highest: vals.length ? Math.max(...vals) : null,
  };
}

/** The day's test of this class + subject and its results. Throws on a real read error (the sheet must not open). */
export async function loadClassTest(batchId: string, subjectId: string, date: string): Promise<LoadedClassTest> {
  const { data: t, error } = await supabase.from("class_tests")
    .select("id, title, max_marks")
    .eq("batch_id", batchId).eq("subject_id", subjectId).eq("test_date", date)
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) return { available: false, test: null, results: {} };
    throw error;
  }
  if (!t) return { available: true, test: null, results: {} };
  const { data: rows, error: mErr } = await supabase.from("class_test_marks")
    .select("student_id, marks, absent").eq("test_id", t.id);
  if (mErr) throw mErr;
  const results: Record<string, SavedResult> = {};
  (rows ?? []).forEach((r: { student_id: string; marks: unknown; absent: boolean }) => {
    results[r.student_id] = { marks: num(r.marks), absent: !!r.absent };
  });
  return { available: true, test: { id: t.id, title: t.title || DEFAULT_TEST_TITLE, maxMarks: num(t.max_marks) ?? 0 }, results };
}

/** Turns a server error into a sentence for the teacher. */
export function classTestErrorText(e: unknown): string {
  const err = e as PgError;
  if (isMissingFunction(err) || isMissingTable(err)) return "Marks can't be saved yet: the database update for test marks isn't installed";
  const msg = (err?.message ?? "").trim();
  return msg && msg.length < 200 ? msg : "Marks not saved";
}

export async function saveClassTest(a: {
  instituteId: string; batchId: string; subjectId: string; date: string; title: string; maxMarks: number; rows: MarksRow[];
}): Promise<string> {
  const { data, error } = await supabase.rpc("save_class_test", {
    p_institute_id: a.instituteId, p_batch_id: a.batchId, p_subject_id: a.subjectId, p_date: a.date,
    p_title: a.title.trim() || DEFAULT_TEST_TITLE, p_max_marks: a.maxMarks, p_marks: a.rows,
  });
  if (error) throw error;
  return data as string;
}

export async function deleteClassTest(testId: string): Promise<void> {
  const { error } = await supabase.rpc("delete_class_test", { p_test_id: testId });
  if (error) throw error;
}

/* ───────────── Report card ───────────── */

export interface StudentTestResult {
  testId: string; date: string; title: string; maxMarks: number; marks: number | null; absent: boolean;
  subjectName: string; batchName: string;
  /** null when absent */
  pct: number | null;
  /** class numbers for that test (students' view, migration 50): null when fewer than 5 students have marks */
  classAvg?: number | null; classHighest?: number | null; classTaken?: number;
}
export interface SubjectMarks { subject: string; tests: number; taken: number; scored: number; outOf: number; pct: number | null }

/** Every class test result of one student, newest first. `available: false` before migration 49. */
export async function loadStudentTestMarks(studentId: string): Promise<{ available: boolean; results: StudentTestResult[] }> {
  const { data, error } = await supabase.rpc("get_student_test_marks", { p_student_id: studentId });
  if (error) {
    if (isMissingFunction(error) || isMissingTable(error)) return { available: false, results: [] };
    throw error;
  }
  type Row = { test_id: string; test_date: string; title: string | null; max_marks: unknown; marks: unknown; absent: boolean;
    subject_name: string | null; batch_name: string | null };
  return {
    available: true,
    results: ((data ?? []) as Row[]).map((r) => {
      const max = num(r.max_marks) ?? 0, marks = num(r.marks);
      return {
        testId: r.test_id, date: r.test_date, title: r.title || DEFAULT_TEST_TITLE, maxMarks: max, marks, absent: !!r.absent,
        subjectName: r.subject_name || "Subject", batchName: r.batch_name || "",
        pct: !r.absent && marks != null && max > 0 ? Math.round((marks / max) * 1000) / 10 : null,
      };
    }),
  };
}

/** Per subject: marks scored / marks possible over the tests the student took (absent tests don't count). */
export function summarizeBySubject(results: StudentTestResult[]): { subjects: SubjectMarks[]; overall: number | null } {
  const m = new Map<string, SubjectMarks>();
  let scored = 0, outOf = 0;
  for (const r of results) {
    const s = m.get(r.subjectName) ?? { subject: r.subjectName, tests: 0, taken: 0, scored: 0, outOf: 0, pct: null };
    s.tests += 1;
    if (!r.absent && r.marks != null && r.maxMarks > 0) {
      s.taken += 1; s.scored += r.marks; s.outOf += r.maxMarks;
      scored += r.marks; outOf += r.maxMarks;
    }
    m.set(r.subjectName, s);
  }
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
  const subjects = [...m.values()]
    .map((s) => ({ ...s, scored: Math.round(s.scored * 100) / 100, outOf: Math.round(s.outOf * 100) / 100, pct: pct(s.scored, s.outOf) }))
    .sort((a, b) => a.subject.localeCompare(b.subject));
  return { subjects, overall: pct(scored, outOf) };
}

/* ───────────── Students' own view (migration 50) ───────────── */

/**
 * The rows get_portal_test_marks / get_my_test_marks return (a4_student_test_marks_json). Bad rows are dropped,
 * never shown half-filled.
 */
export function parseStudentMarks(json: unknown): StudentTestResult[] {
  if (!Array.isArray(json)) return [];
  const out: StudentTestResult[] = [];
  for (const r of json as Record<string, unknown>[]) {
    if (!r || typeof r.test_id !== "string" || typeof r.test_date !== "string") continue;
    const max = num(r.max_marks) ?? 0, marks = num(r.marks), absent = r.absent === true;
    out.push({
      testId: r.test_id, date: r.test_date, title: (r.title as string) || DEFAULT_TEST_TITLE, maxMarks: max,
      marks, absent, subjectName: (r.subject_name as string) || "Subject", batchName: "",
      pct: !absent && marks != null && max > 0 ? Math.round((marks / max) * 1000) / 10 : null,
      classAvg: num(r.class_avg), classHighest: num(r.class_highest), classTaken: num(r.class_taken) ?? 0,
    });
  }
  return out;
}

/** Signed-in student (/student/dashboard). `available: false` before migration 50. */
export async function loadMyTestMarks(): Promise<{ available: boolean; results: StudentTestResult[] }> {
  const { data, error } = await supabase.rpc("get_my_test_marks");
  if (error) {
    if (isMissingFunction(error) || isMissingTable(error)) return { available: false, results: [] };
    throw error;
  }
  return { available: true, results: parseStudentMarks(data) };
}

/* ───────────── WhatsApp messages to parents ───────────── */

const shortDay = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

/** One test's result for one student. */
export function buildTestMarksMessage(p: {
  guardianName?: string | null; instituteName: string; studentName: string; className: string; subjectName: string;
  testTitle: string; date: string; marks: number | null; maxMarks: number; absent: boolean;
  classAvg?: number | null; teacherName: string;
}): string {
  const guardian = (p.guardianName || "").trim() || "Parent/Guardian";
  const test = `${p.subjectName} test "${p.testTitle}" (${shortDay(p.date)})`;
  const result = p.absent || p.marks == null
    ? `${p.studentName} (${p.className}) was *ABSENT* for the ${test}.`
    : `${p.studentName} (${p.className}) scored *${formatMarks(p.marks)} / ${formatMarks(p.maxMarks)}*` +
      ` (${Math.round((p.marks / p.maxMarks) * 100)}%) in the ${test}.` +
      (p.classAvg != null ? ` Class average: ${formatMarks(p.classAvg)}.` : "");
  return (
    `Hi ${guardian}, this is a message from ${p.instituteName}.\n\n${result}\n\n` +
    `For any queries, please contact ${p.teacherName}.\n\n— ${p.instituteName}`
  );
}

/** Report card summary: overall + every subject + the latest tests. */
export function buildReportCardMessage(p: {
  guardianName?: string | null; instituteName: string; studentName: string; className: string;
  attendancePct: number | null; results: StudentTestResult[]; latest?: number;
}): string {
  const guardian = (p.guardianName || "").trim() || "Parent/Guardian";
  const { subjects, overall } = summarizeBySubject(p.results);
  const lines = [`Hi ${guardian}, here is ${p.studentName}'s report from ${p.instituteName} (${p.className}).`, ""];
  if (p.attendancePct != null) lines.push(`Attendance: *${p.attendancePct}%*`);
  if (overall != null) lines.push(`Test marks overall: *${overall}%*`);
  if (subjects.length) {
    lines.push("", "Subject-wise:");
    for (const s of subjects) {
      lines.push(s.taken ? `• ${s.subject}: ${formatMarks(s.scored)}/${formatMarks(s.outOf)} (${s.pct}%)` : `• ${s.subject}: absent in every test`);
    }
  }
  const latest = p.results.slice(0, p.latest ?? 5);
  if (latest.length) {
    lines.push("", "Latest tests:");
    for (const r of latest) {
      lines.push(`• ${shortDay(r.date)} ${r.subjectName} – ${r.title}: ${r.absent ? "Absent" : `${formatMarks(r.marks)}/${formatMarks(r.maxMarks)}`}`);
    }
  }
  lines.push("", `— ${p.instituteName}`);
  return lines.join("\n");
}
