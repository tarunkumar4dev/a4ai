// All-time teacher usage counts ("Papers Created" and "Papers Checked") for the Teacher Dashboard header chips.
// Uses two cheap HEAD exact-count queries (zero rows returned, no joins) and caches them with TanStack Query
// so re-renders and tab switches never trigger extra requests. Cleared automatically on SIGNED_OUT (App.tsx).
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabaseClient";
import { DELIVERED_TESTS_FILTER } from "@/lib/paperQuality";

export interface TeacherUsageCounts {
  /** All-time delivered rows in public.tests (status IS NULL or NOT IN ('generating','failed')). null = unknown/error. */
  papersCreated: number | null;
  /** All-time checked rows in public.check_sheets (status IN ('checked','approved')). null = unknown/error. */
  papersChecked: number | null;
}

export const TEACHER_USAGE_STALE_MS = 2 * 60 * 1000;

export const teacherUsageCountsKey = (userId: string | undefined) =>
  ["teacher-usage-counts", userId ?? ""] as const;

export async function fetchTeacherUsageCounts(userId: string): Promise<TeacherUsageCounts> {
  const [testsRes, sheetsRes] = await Promise.all([
    supabase
      .from("tests")
      .select("id", { count: "exact", head: true })
      .eq("teacher_id", userId)
      .or(DELIVERED_TESTS_FILTER),
    supabase
      .from("check_sheets")
      .select("id", { count: "exact", head: true })
      .eq("teacher_id", userId)
      .in("status", ["checked", "approved"]),
  ]);

  if (testsRes.error) {
    console.error("[a4ai] papers created count:", testsRes.error.message);
  }
  if (sheetsRes.error) {
    console.error("[a4ai] papers checked count:", sheetsRes.error.message);
  }

  return {
    papersCreated: testsRes.error ? null : (testsRes.count ?? 0),
    papersChecked: sheetsRes.error ? null : (sheetsRes.count ?? 0),
  };
}

export function useTeacherUsageCounts(userId: string | undefined) {
  const query = useQuery({
    queryKey: teacherUsageCountsKey(userId),
    queryFn: () => fetchTeacherUsageCounts(userId!),
    enabled: Boolean(userId),
    staleTime: TEACHER_USAGE_STALE_MS,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  return {
    papersCreated: query.data?.papersCreated ?? null,
    papersChecked: query.data?.papersChecked ?? null,
    isLoading: Boolean(userId) && query.isLoading,
  };
}
