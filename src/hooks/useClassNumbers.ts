// src/hooks/useClassNumbers.ts — attendance %, class average and passing rate for the teacher Home.
// Same reads and maths as the Analytics tab's first view (all my classes, last 30 days), so the two never disagree.
// Kept current: refetched each time Home opens or the window is focused, and every minute while it stays open.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useMyScope } from "@/hooks/useMyScope";
import { ANALYTICS_DEFAULTS } from "@/lib/teacherAnalytics";
import { loadAttendance, loadMarks, loadRoster } from "@/lib/teacherAnalyticsData";
import { buildModel } from "@/components/teacher/analytics/model";

export function useClassNumbers(userId: string | undefined) {
  const scope = useMyScope();
  const batchName = useMemo(() => new Map(scope.batches.map((b) => [b.id, b.name])), [scope.batches]);
  const { range, target, pass } = ANALYTICS_DEFAULTS;

  const query = useQuery({
    queryKey: ["teacher-class-numbers", userId ?? "", scope.batchIds.join(",")],
    enabled: !!userId && !scope.loading && scope.batchIds.length > 0,
    queryFn: async () => {
      // all or nothing: a failed part must not replace the last good numbers with dashes
      const [roster, attendance, marks] = await Promise.all([
        loadRoster(scope.batchIds, batchName),
        loadAttendance(userId!, scope.batchIds, range),
        loadMarks(userId!, scope.batchIds, range, true),
      ]);
      return buildModel(
        { roster, attendance: { data: attendance, error: null }, marks: { data: marks, error: null } },
        { range, target, pass, batchName },
      );
    },
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 60_000, // paused while the tab is hidden
  });

  return {
    /** false = nothing to show: no institute, or no classes assigned */
    visible: !!scope.instituteId && (scope.loading || scope.batchIds.length > 0),
    model: query.data ?? null,
    failed: query.isError && !query.data,
    retry: () => { query.refetch(); },
    target,
    pass,
  };
}
