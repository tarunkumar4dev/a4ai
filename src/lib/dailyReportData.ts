// src/lib/dailyReportData.ts — reads for the daily attendance poster. RLS decides what the caller may see.
// Every read checks `error` and pages through all rows (the API returns at most 1000 per request).

import { supabase } from "@/lib/supabaseClient";
import { buildDailyReport, type DailyReport, type RawAssignment, type RawRecord, type RawSession } from "@/lib/dailyReport";

const PAGE = 1000;
type PageResult = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

async function allPages<T>(what: string, page: (from: number, to: number) => PageResult): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`Couldn't load ${what}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < PAGE) return out;
  }
}

export async function loadDailyReport(instituteId: string, date: string): Promise<DailyReport> {
  type Member = { user_id: string | null; user_name: string | null; user_email: string | null; status: string };
  type Batch = { id: string; name: string; department_id: string | null };
  type Named = { id: string; name: string };

  const [sessions, records, assignments, batches, departments, subjects, members, voided] = await Promise.all([
    allPages<RawSession>("classes", (from, to) => supabase.from("class_sessions")
      .select("id, batch_id, subject_id, teacher_id, marked_at, created_at")
      .eq("institute_id", instituteId).eq("session_date", date).eq("status", "conducted")
      .order("id").range(from, to)),
    allPages<RawRecord>("attendance", (from, to) => supabase.from("attendance_records")
      .select("id, session_id, status, students(name, roll_no), class_sessions!inner(session_date, status)")
      .eq("institute_id", instituteId)
      .eq("class_sessions.session_date", date).eq("class_sessions.status", "conducted")
      .order("id").range(from, to)),
    allPages<RawAssignment>("teacher assignments", (from, to) => supabase.from("teaching_assignments")
      .select("id, teacher_id, batch_id, subject_id").eq("institute_id", instituteId).order("id").range(from, to)),
    allPages<Batch>("batches", (from, to) => supabase.from("batches")
      .select("id, name, department_id").eq("institute_id", instituteId).order("id").range(from, to)),
    allPages<Named>("classes list", (from, to) => supabase.from("departments")
      .select("id, name").eq("institute_id", instituteId).order("id").range(from, to)),
    allPages<Named>("subjects", (from, to) => supabase.from("subjects")
      .select("id, name").eq("institute_id", instituteId).order("id").range(from, to)),
    allPages<Member>("teachers", (from, to) => supabase.from("institute_members")
      .select("id, user_id, user_name, user_email, status").eq("institute_id", instituteId).order("id").range(from, to)),
    allPages<RawSession>("holiday classes", (from, to) => supabase.from("class_sessions")
      .select("id, batch_id, teacher_id")
      .eq("institute_id", instituteId).eq("session_date", date).in("status", ["holiday", "cancelled"])
      .order("id").range(from, to)),
  ]);

  const names = new Map<string, string>();
  const fromEmail = (email: string | null | undefined) => email?.split("@")[0];
  const unnamed = new Set<string>();
  members.forEach((m) => {
    if (!m.user_id || m.status !== "active") return;
    const name = m.user_name?.trim();
    names.set(m.user_id, name || fromEmail(m.user_email) || "Teacher");
    if (!name) unnamed.add(m.user_id);
  });
  // a class can belong to someone who is no longer an active member (or to the owner)
  const missing = sessions.map((s) => s.teacher_id).filter((id): id is string => !!id && !names.has(id));
  if (unnamed.size || missing.length) {
    const { data, error } = await supabase.rpc("get_member_directory", { p_institute_id: instituteId });
    if (error) console.warn("get_member_directory:", error.message);
    const wanted = new Set([...unnamed, ...missing]);
    ((data ?? []) as { user_id: string; full_name?: string | null; email?: string | null }[]).forEach((d) => {
      const name = d.full_name?.trim() || fromEmail(d.email);
      if (name && wanted.has(d.user_id)) names.set(d.user_id, name);
    });
  }

  const dept = new Map(departments.map((d) => [d.id, d.name]));
  return buildDailyReport({
    sessions, records, assignments, voided,
    batches: batches.map((b) => ({ id: b.id, name: b.name, department: (b.department_id && dept.get(b.department_id)) || "" })),
    subjects: new Map(subjects.map((s) => [s.id, s.name])),
    teachers: names,
  });
}
