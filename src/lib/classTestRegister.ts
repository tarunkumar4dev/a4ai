// src/lib/classTestRegister.ts — the institute's register of class tests (Attendance & Marks, migration 49):
// every test with its numbers, and one test's full marks sheet. Reads go through RLS (a4_can_view_batch: admin sees
// the whole institute). Missing tables (before 49) = `available: false`, not an error.

import { supabase } from "@/lib/supabaseClient";
import { isMissingTable } from "@/lib/classTests";

export interface RegisterTest {
  id: string; title: string; date: string; maxMarks: number; batchId: string; subjectName: string;
  /** results with marks / absent */
  scored: number; absent: number;
  /** average and highest marks (not %), null without results */
  avg: number | null; highest: number | null; lowest: number | null;
}

export interface SheetRow {
  studentId: string; name: string; rollNo: string; parentPhone: string | null; parentName: string | null;
  marks: number | null; absent: boolean;
  /** false = a result for someone who is no longer in this class */
  inClass: boolean;
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Numbers of one test from its marks rows. */
export function testNumbers(rows: { marks: unknown; absent: boolean }[]) {
  const vals = rows.filter((r) => !r.absent).map((r) => num(r.marks)).filter((v): v is number => v != null);
  return {
    scored: vals.length,
    absent: rows.filter((r) => r.absent).length,
    avg: vals.length ? round1(vals.reduce((a, b) => a + b, 0) / vals.length) : null,
    highest: vals.length ? Math.max(...vals) : null,
    lowest: vals.length ? Math.min(...vals) : null,
  };
}

/** Tests of the institute (optionally one class), newest first, since `since` (YYYY-MM-DD) or all. Max 500. */
export async function listClassTests(instituteId: string, batchId: string | null, since: string | null):
  Promise<{ available: boolean; tests: RegisterTest[] }> {
  let q = supabase.from("class_tests")
    .select("id, title, test_date, max_marks, batch_id, subjects(name), class_test_marks(marks, absent)")
    .eq("institute_id", instituteId);
  if (batchId) q = q.eq("batch_id", batchId);
  if (since) q = q.gte("test_date", since);
  const { data, error } = await q.order("test_date", { ascending: false }).order("id").limit(500);
  if (error) {
    if (isMissingTable(error)) return { available: false, tests: [] };
    throw error;
  }
  type Row = { id: string; title: string | null; test_date: string; max_marks: unknown; batch_id: string;
    subjects: { name: string | null } | null; class_test_marks: { marks: unknown; absent: boolean }[] | null };
  return {
    available: true,
    tests: ((data ?? []) as unknown as Row[]).map((t) => ({
      id: t.id, title: t.title || "Class test", date: t.test_date, maxMarks: num(t.max_marks) ?? 0, batchId: t.batch_id,
      subjectName: t.subjects?.name || "Subject", ...testNumbers(t.class_test_marks ?? []),
    })),
  };
}

/** Everyone in the test's class (student_batches, like the attendance sheet) + anyone else with a result. */
export async function loadTestSheet(test: { id: string; batchId: string }): Promise<SheetRow[]> {
  const [roster, marks] = await Promise.all([
    supabase.from("students")
      .select("id, name, roll_no, parent_phone, parent_name, student_batches!inner(batch_id)")
      .eq("student_batches.batch_id", test.batchId).eq("is_active", true),
    supabase.from("class_test_marks")
      .select("student_id, marks, absent, students(name, roll_no, parent_phone, parent_name)")
      .eq("test_id", test.id),
  ]);
  if (roster.error) throw roster.error;
  if (marks.error) throw marks.error;
  type Stu = { id: string; name: string | null; roll_no: string | null; parent_phone: string | null; parent_name: string | null };
  type Mark = { student_id: string; marks: unknown; absent: boolean; students: Omit<Stu, "id"> | null };
  const byStudent = new Map(((marks.data ?? []) as unknown as Mark[]).map((m) => [m.student_id, m]));
  const rows: SheetRow[] = ((roster.data ?? []) as unknown as Stu[]).map((s) => {
    const m = byStudent.get(s.id);
    byStudent.delete(s.id);
    return {
      studentId: s.id, name: s.name?.trim() || "Student", rollNo: s.roll_no ?? "", parentPhone: s.parent_phone, parentName: s.parent_name,
      marks: m && !m.absent ? num(m.marks) : null, absent: !!m?.absent, inClass: true,
    };
  });
  for (const m of byStudent.values()) {
    rows.push({
      studentId: m.student_id, name: m.students?.name?.trim() || "Student", rollNo: m.students?.roll_no ?? "",
      parentPhone: m.students?.parent_phone ?? null, parentName: m.students?.parent_name ?? null,
      marks: m.absent ? null : num(m.marks), absent: !!m.absent, inClass: false,
    });
  }
  return sortSheet(rows);
}

/** Roll number order (numeric when both are numbers), then name. */
export function sortSheet(rows: SheetRow[]): SheetRow[] {
  return [...rows].sort((a, b) => {
    const na = Number(a.rollNo), nb = Number(b.rollNo);
    if (a.rollNo && b.rollNo && Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return a.rollNo.localeCompare(b.rollNo, undefined, { numeric: true }) || a.name.localeCompare(b.name);
  });
}

/** Rank by marks (1 = highest; equal marks share a rank). Absent / not entered have no rank. */
export function ranks(rows: SheetRow[]): Map<string, number> {
  const scored = rows.filter((r) => !r.absent && r.marks != null).sort((a, b) => (b.marks as number) - (a.marks as number));
  const out = new Map<string, number>();
  scored.forEach((r, i) => {
    const prev = i > 0 ? scored[i - 1] : null;
    out.set(r.studentId, prev && prev.marks === r.marks ? out.get(prev.studentId)! : i + 1);
  });
  return out;
}
