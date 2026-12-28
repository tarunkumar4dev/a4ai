// src/components/checker/classRoster.ts
// Which of the teacher's classes actually have students, so an empty class is never a silent dead end:
// "New check" labels and disables it, the check screen and the student picker explain it and offer a way on.
// Same two sources as the student picker: student_batches (every membership) plus the legacy main / lab columns of
// students, active students only. RLS shows a teacher only the students they may see.
// A failed lookup is "unknown" (null), never "empty": we do not block a class we could not read.

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

export const EMPTY_CLASS_LABEL = "no students yet";
export const EMPTY_CLASS_HELP = "A class with no students can't be picked yet.";
const PAGE = 1000;
const MAX_PAGES = 20;

/** batch id → number of active students; a batch with none is present with 0. */
export type RosterCounts = ReadonlyMap<string, number>;

/** Distinct students per batch from the two sources. Pure, so it can be tested without a database. */
export function countByBatch(
  batchIds: string[],
  links: { student_id: string; batch_id: string }[],
  direct: { id: string; batch_id: string | null; lab_batch_id: string | null }[],
): Map<string, number> {
  const sets = new Map<string, Set<string>>(batchIds.map(id => [id, new Set<string>()]));
  for (const r of links) sets.get(r.batch_id)?.add(r.student_id);
  for (const r of direct) {
    if (r.batch_id) sets.get(r.batch_id)?.add(r.id);
    if (r.lab_batch_id) sets.get(r.lab_batch_id)?.add(r.id);
  }
  return new Map([...sets].map(([id, s]) => [id, s.size]));
}

/** True only when the count is KNOWN to be zero (unknown / failed lookup is not "empty"). */
export const isEmptyClass = (counts: RosterCounts | null, batchId: string | null | undefined): boolean =>
  !!counts && !!batchId && counts.get(batchId) === 0;

/**
 * What the check screen shows an institute teacher about empty classes. Only while the check has no copies, and only
 * on KNOWN counts: the class the check names is empty, or none of the teacher's classes has any student.
 */
export function emptyClassView<B extends { id: string }>(
  counts: RosterCounts | null, batches: B[], sessionBatchId: string | null, sheetCount: number,
): { show: boolean; noClassHasStudents: boolean; withStudents: B[] } {
  const withStudents = batches.filter(b => (counts?.get(b.id) ?? 0) > 0);
  const noClassHasStudents = !!counts && batches.length > 0 && batches.every(b => counts.get(b.id) === 0);
  const show = sheetCount === 0 && (noClassHasStudents || isEmptyClass(counts, sessionBatchId));
  return { show, noClassHasStudents, withStudents };
}

/** Reads every page of a PostgREST query (1000-row cap). Returns null when anything fails or the cap is hit. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[] | null> {
  const rows: T[] = [];
  for (let p = 0; p < MAX_PAGES; p++) {
    const { data, error } = await page(p * PAGE, p * PAGE + PAGE - 1);
    if (error || !data) return null;
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
  return null;
}

export async function fetchRosterCounts(batchIds: string[]): Promise<Map<string, number> | null> {
  if (!batchIds.length) return new Map();
  try {
    const list = `(${batchIds.join(",")})`;
    const [links, direct] = await Promise.all([
      readAll<{ student_id: string; batch_id: string }>((from, to) =>
        supabase.from("student_batches").select("student_id, batch_id, students!inner(is_active)")
          .in("batch_id", batchIds).not("students.is_active", "is", false)
          .order("batch_id").order("student_id").range(from, to)),
      readAll<{ id: string; batch_id: string | null; lab_batch_id: string | null }>((from, to) =>
        supabase.from("students").select("id, batch_id, lab_batch_id")
          .or(`batch_id.in.${list},lab_batch_id.in.${list}`).not("is_active", "is", false)
          .order("id").range(from, to)),
    ]);
    if (!links || !direct) return null;
    return countByBatch(batchIds, links, direct);
  } catch {
    return null;
  }
}

/** Student counts for the given classes; null while loading or when the lookup failed. */
export function useRosterCounts(batchIds: string[]): RosterCounts | null {
  const key = useMemo(() => [...batchIds].sort().join(","), [batchIds]);
  const [counts, setCounts] = useState<RosterCounts | null>(null);
  useEffect(() => {
    if (!key) { setCounts(null); return; }
    let cancelled = false;
    fetchRosterCounts(key.split(",")).then(c => { if (!cancelled) setCounts(c); });
    return () => { cancelled = true; };
  }, [key]);
  return counts;
}

/**
 * The class to write on a check after students were added from `pickedBatch`, or null for "leave it".
 * The record follows the students actually picked, so it never claims a class the sheets do not belong to:
 *  - no class on the check yet → the picked class
 *  - the check has no copies yet (the teacher is switching class) → the picked class
 *  - the check already has copies → keep the class they were added under
 */
export function classToRecord(sessionBatchId: string | null, existingSheetCount: number, pickedBatch: string): string | null {
  if (!pickedBatch || sessionBatchId === pickedBatch) return null;
  return !sessionBatchId || existingSheetCount === 0 ? pickedBatch : null;
}
