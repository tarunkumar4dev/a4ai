// src/components/checker/useBatchMemberships.ts
// Which batches (classes) each student of a check is in, for the batch-wise leaderboard.
// The same two sources the student picker reads: student_batches (every membership) and the legacy main / lab
// columns of students. RLS shows a teacher only the students they may see. Read once per student (the check's copies
// are polled every few seconds while checking runs); a failure just means "no batch-wise view" — the leaderboard
// then shows everyone together, as before.

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

export type MembershipStatus = "idle" | "loading" | "ready" | "error";

/** students per request: keeps the URL short and stays well under the 1000-row page of the API */
const CHUNK = 60;

export function useBatchMemberships(studentIds: string[], enabled: boolean): {
  /** student id → ids of the batches they are in (empty: none readable) */
  memberships: ReadonlyMap<string, readonly string[]>;
  status: MembershipStatus;
} {
  const known = useRef(new Map<string, string[]>());
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState<MembershipStatus>("idle");
  const key = useMemo(() => [...studentIds].sort().join(","), [studentIds]);

  useEffect(() => {
    if (!enabled) { setStatus("idle"); return; }
    const missing = studentIds.filter(id => !known.current.has(id));
    if (!missing.length) { setStatus("ready"); return; }

    let cancelled = false;
    setStatus("loading");
    (async () => {
      try {
        const found = new Map<string, Set<string>>();
        const add = (student: string, batch: string | null) => {
          if (batch) found.set(student, (found.get(student) ?? new Set()).add(batch));
        };
        const chunks: string[][] = [];
        for (let i = 0; i < missing.length; i += CHUNK) chunks.push(missing.slice(i, i + CHUNK));
        await Promise.all(chunks.map(async ids => {
          const [links, direct] = await Promise.all([
            supabase.from("student_batches").select("student_id, batch_id").in("student_id", ids),
            supabase.from("students").select("id, batch_id, lab_batch_id").in("id", ids),
          ]);
          if (links.error) throw links.error;
          if (direct.error) throw direct.error;
          for (const r of links.data ?? []) add(r.student_id, r.batch_id);
          for (const r of direct.data ?? []) { add(r.id, r.batch_id); add(r.id, r.lab_batch_id); }
        }));
        if (cancelled) return;
        for (const id of missing) known.current.set(id, [...(found.get(id) ?? [])]);
        setVersion(v => v + 1);
        setStatus("ready");
      } catch (e) {
        if (cancelled) return;
        console.error("Leaderboard classes:", e);
        setStatus("error");
      }
    })();
    return () => { cancelled = true; };
    // key stands for studentIds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const memberships = useMemo(() => new Map(known.current), [version, key]);
  return { memberships, status };
}
