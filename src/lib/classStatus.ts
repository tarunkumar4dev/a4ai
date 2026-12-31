// src/lib/classStatus.ts — a class marked Holiday or Cancelled instead of attendance (migration 76).
// Such a class counts for nobody: the server takes its marks out of attendance_records and keeps them for Undo.

import { supabase } from "@/lib/supabaseClient";

export type VoidStatus = "holiday" | "cancelled";
export const VOID_LABEL: Record<VoidStatus, string> = { holiday: "Holiday", cancelled: "Cancelled" };
export const asVoid = (status: unknown): VoidStatus | null =>
  status === "holiday" || status === "cancelled" ? status : null;

export interface ClassSessionRow {
  id: string;
  status?: string | null;
  teacher_id?: string | null;
  created_at?: string | null;
  timetable_slot_id?: string | null;
  status_note?: string | null;
}

/** The session save_class_attendance would write to: the given one, the slot's, else live ones first, then mine, then oldest. */
export function pickSession<T extends ClassSessionRow>(
  rows: T[], want: { sessionId?: string | null; slotId?: string | null; userId?: string | null },
): T | null {
  const exact = (want.sessionId && rows.find((r) => r.id === want.sessionId))
    || (want.slotId && rows.find((r) => r.timetable_slot_id === want.slotId));
  if (exact) return exact;
  return [...rows].sort((a, b) =>
    Number(!!asVoid(a.status)) - Number(!!asVoid(b.status))
    || Number(b.teacher_id === want.userId) - Number(a.teacher_id === want.userId)
    || String(a.created_at).localeCompare(String(b.created_at)))[0] ?? null;
}

const COLUMNS = "id, status, teacher_id, created_at, timetable_slot_id";

/** `available` is false until migration 76 is on the database: the sheet then offers no Holiday / Cancelled. */
export async function loadClassSession(
  batchId: string, subjectId: string, date: string,
  want: { sessionId?: string | null; slotId?: string | null; userId?: string | null },
): Promise<{ available: boolean; session: ClassSessionRow | null }> {
  const read = (columns: string) => supabase.from("class_sessions").select(columns)
    .eq("batch_id", batchId).eq("subject_id", subjectId).eq("session_date", date);

  let available = true;
  let res = await read(`${COLUMNS}, status_note`);
  if (res.error?.code === "42703") { // undefined column
    available = false;
    res = await read(COLUMNS);
  }
  if (res.error) throw res.error;
  return { available, session: pickSession((res.data ?? []) as unknown as ClassSessionRow[], want) };
}

/** "held" = Undo. Returns the session id (null when there was nothing to undo). */
export async function setClassStatus(input: {
  instituteId: string; batchId: string; subjectId: string; date: string; status: VoidStatus | "held";
  slotId?: string | null; sessionId?: string | null; note?: string;
}): Promise<string | null> {
  const { data, error } = await supabase.rpc("set_class_status", {
    p_institute_id: input.instituteId,
    p_batch_id: input.batchId,
    p_subject_id: input.subjectId,
    p_date: input.date,
    p_status: input.status,
    p_timetable_slot_id: input.slotId ?? null,
    p_session_id: input.sessionId ?? null,
    p_note: input.note?.trim() || null,
  });
  if (error) throw error;
  return (data as string | null) ?? null;
}

/** The day's holiday / cancelled classes by session id, for the class list's badges. Empty when unreadable. */
export async function loadVoidSessions(instituteId: string, date: string): Promise<Record<string, VoidStatus>> {
  const { data, error } = await supabase.from("class_sessions").select("id, status")
    .eq("institute_id", instituteId).eq("session_date", date).in("status", ["holiday", "cancelled"]);
  if (error) { console.error("holiday / cancelled classes:", error); return {}; }
  const out: Record<string, VoidStatus> = {};
  (data ?? []).forEach((r: { id: string; status: string }) => {
    const v = asVoid(r.status);
    if (v) out[r.id] = v;
  });
  return out;
}
