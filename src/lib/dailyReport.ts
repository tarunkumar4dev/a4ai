// src/lib/dailyReport.ts — one day's classes for the admin's attendance poster (pure; reads are in dailyReportData.ts).

export interface RawSession { id: string; batch_id: string; subject_id: string | null; teacher_id: string | null; marked_at: string | null; created_at: string | null }
export interface RawRecord { session_id: string; status: string; students: { name: string | null; roll_no: string | null } | null }
export interface RawAssignment { teacher_id: string; batch_id: string; subject_id: string | null }
export interface NamedBatch { id: string; name: string; department: string }

export interface ReportClass {
  id: string; batch: string; department: string; subject: string; teacher: string; markedAt: string | null;
  present: string[]; absent: string[]; leave: string[]; total: number; pct: number | null;
}
export interface PendingClass { batch: string; subject: string; teacher: string }
export interface DailyReport {
  classes: ReportClass[]; pending: PendingClass[];
  totals: { classes: number; teachers: number; present: number; absent: number; leave: number; pct: number | null };
}

const byText = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);

/** Names in roll order; the roll number is added only where two students of the class share a name. */
function studentNames(records: RawRecord[]) {
  const key = (r: RawRecord) => (r.students?.name?.trim() || "Student").toLowerCase();
  const seen = new Map<string, number>();
  records.forEach((r) => seen.set(key(r), (seen.get(key(r)) ?? 0) + 1));
  const sorted = [...records].sort((a, b) =>
    byText(a.students?.roll_no ?? "", b.students?.roll_no ?? "") || byText(key(a), key(b)));
  const pick = (match: (status: string) => boolean) => sorted.filter((r) => match(r.status)).map((r) => {
    const name = r.students?.name?.trim() || "Student";
    const roll = r.students?.roll_no;
    return (seen.get(key(r)) ?? 0) > 1 && roll ? `${name} (${roll})` : name;
  });
  return {
    present: pick((s) => s === "present" || s === "late"),
    absent: pick((s) => s === "absent"),
    leave: pick((s) => s === "leave"),
  };
}

export function buildDailyReport(input: {
  sessions: RawSession[]; records: RawRecord[]; assignments: RawAssignment[];
  batches: NamedBatch[]; subjects: Map<string, string>; teachers: Map<string, string>;
  /** the day's holiday / cancelled classes: not taken, and not waiting to be taken either */
  voided?: Pick<RawSession, "teacher_id" | "batch_id">[];
}): DailyReport {
  const batch = new Map(input.batches.map((b) => [b.id, b]));
  const bySession = new Map<string, RawRecord[]>();
  input.records.forEach((r) => {
    const list = bySession.get(r.session_id);
    if (list) list.push(r); else bySession.set(r.session_id, [r]);
  });
  const teacherName = (id: string | null) => (id && input.teachers.get(id)) || "Unknown teacher";
  const subjectName = (id: string | null) => (id && input.subjects.get(id)) || "—";

  const classes: ReportClass[] = input.sessions.map((s) => {
    const names = studentNames(bySession.get(s.id) ?? []);
    const total = names.present.length + names.absent.length + names.leave.length;
    return {
      id: s.id,
      batch: batch.get(s.batch_id)?.name ?? "Batch",
      department: batch.get(s.batch_id)?.department ?? "",
      subject: subjectName(s.subject_id),
      teacher: teacherName(s.teacher_id),
      markedAt: s.marked_at ?? s.created_at,
      ...names,
      total,
      pct: percent(names.present.length, total),
    };
  }).sort((a, b) => byText(a.department, b.department) || byText(a.batch, b.batch) || byText(a.teacher, b.teacher));

  const done = new Set([...input.sessions, ...(input.voided ?? [])].map((s) => `${s.teacher_id}|${s.batch_id}`));
  const pending: PendingClass[] = [];
  input.assignments.forEach((a) => {
    const key = `${a.teacher_id}|${a.batch_id}`;
    const b = batch.get(a.batch_id);
    if (!b || done.has(key) || !input.teachers.has(a.teacher_id)) return;
    done.add(key);
    pending.push({ batch: b.name, subject: subjectName(a.subject_id), teacher: teacherName(a.teacher_id) });
  });
  pending.sort((a, b) => byText(a.batch, b.batch) || byText(a.teacher, b.teacher));

  const sum = (pick: (c: ReportClass) => number) => classes.reduce((n, c) => n + pick(c), 0);
  const present = sum((c) => c.present.length);
  return {
    classes, pending,
    totals: {
      classes: classes.length,
      teachers: new Set(input.sessions.map((s) => s.teacher_id).filter(Boolean)).size,
      present,
      absent: sum((c) => c.absent.length),
      leave: sum((c) => c.leave.length),
      pct: percent(present, sum((c) => c.total)),
    },
  };
}

/** Today in the browser's own timezone (toISOString would give yesterday before 5:30 AM in India). */
export function localToday(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** Greedy word wrap; a word wider than the line stays on its own line. */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/** Groups block heights into pages; a block is never split and every page gets at least one block. */
export function paginate(heights: number[], firstRoom: number, nextRoom: number): number[][] {
  const pages: number[][] = [[]];
  let used = 0;
  heights.forEach((h, i) => {
    const room = pages.length === 1 ? firstRoom : nextRoom;
    if (used + h > room && pages[pages.length - 1].length) { pages.push([]); used = 0; }
    pages[pages.length - 1].push(i);
    used += h;
  });
  return pages;
}
