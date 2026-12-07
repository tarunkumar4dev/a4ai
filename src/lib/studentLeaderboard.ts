// Server-backed student leaderboard client (get_student_leaderboard RPC).
// Privacy-safe: exposes only sanitized display names, opaque student_ref, class, coins, solved count,
// accuracy (when >= 5 attempts), and streak — never email, phone, or auth user IDs.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { BadgeTier } from "@/lib/achievements";
import { supabase } from "@/lib/supabaseClient";

export type LeaderboardClassFilter = "all" | "9" | "10" | "11" | "12";
export type LeaderboardTimeframe = "all_time" | "month" | "week";

export const LEADERBOARD_CLASSES: { value: LeaderboardClassFilter; label: string }[] = [
  { value: "all", label: "All Classes" },
  { value: "9", label: "Class 9" },
  { value: "10", label: "Class 10" },
  { value: "11", label: "Class 11" },
  { value: "12", label: "Class 12" },
];

export const LEADERBOARD_TIMEFRAMES: { value: LeaderboardTimeframe; label: string }[] = [
  { value: "all_time", label: "All Time" },
  { value: "month", label: "This Month" },
  { value: "week", label: "This Week" },
];

export interface StudentLeaderboardEntry {
  rank: number | null;
  student_ref: string;
  display_name: string;
  class_grade: string | null;
  coins: number;
  coin_balance: number;
  solved_count: number;
  attempted_count: number;
  accuracy: number | null;
  streak: number;
  badge_tier?: BadgeTier | null;
  is_me: boolean;
  is_ranked?: boolean;
  unranked_reason?: "zero_coins" | "class_mismatch" | "non_student" | null;
}

export interface StudentLeaderboardResponse {
  class_filter: LeaderboardClassFilter;
  timeframe: LeaderboardTimeframe;
  total_ranked: number;
  total_matching: number;
  limit: number;
  offset: number;
  podium: StudentLeaderboardEntry[];
  items: StudentLeaderboardEntry[];
  me: StudentLeaderboardEntry | null;
}

export const studentLeaderboardKeys = {
  all: (uid: string | null) => ["student-leaderboard", uid ?? "-"] as const,
  query: (
    uid: string | null,
    cls: LeaderboardClassFilter,
    timeframe: LeaderboardTimeframe,
    search: string,
    page: number,
    pageSize: number,
  ) => ["student-leaderboard", uid ?? "-", cls, timeframe, search, page, pageSize] as const,
};

const n = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const optNum = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

const parseTier = (v: unknown): BadgeTier | null =>
  v === "bronze" || v === "silver" || v === "gold" || v === "platinum" ? v : null;

export function isMissingLeaderboardRpcError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { code?: unknown; status?: unknown; message?: unknown; details?: unknown };
  const code = String(rec.code ?? "");
  const msg = String(rec.message ?? "");
  return (
    code === "PGRST202" ||
    code === "42883" ||
    rec.status === 404 ||
    /could not find the function|does not exist/i.test(msg)
  );
}

export function isAuthLeaderboardError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { code?: unknown; status?: unknown; message?: unknown };
  const code = String(rec.code ?? "");
  const msg = String(rec.message ?? "");
  return (
    code === "42501" ||
    rec.status === 401 ||
    rec.status === 403 ||
    /permission denied|sign in required|jwt expired|not authorized/i.test(msg)
  );
}

function parseEntry(raw: unknown): StudentLeaderboardEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const entry: StudentLeaderboardEntry = {
    rank: optNum(r.rank),
    student_ref: typeof r.student_ref === "string" ? r.student_ref : "",
    display_name: typeof r.display_name === "string" && r.display_name.trim() ? r.display_name.trim() : "Student",
    class_grade: typeof r.class_grade === "string" && r.class_grade.trim() ? r.class_grade.trim() : null,
    coins: n(r.coins),
    coin_balance: n(r.coin_balance, n(r.coins)),
    solved_count: n(r.solved_count),
    attempted_count: n(r.attempted_count),
    accuracy: optNum(r.accuracy),
    streak: n(r.streak),
    is_me: r.is_me === true,
    is_ranked: typeof r.is_ranked === "boolean" ? r.is_ranked : optNum(r.rank) != null,
    unranked_reason: (typeof r.unranked_reason === "string" ? r.unranked_reason : null) as StudentLeaderboardEntry["unranked_reason"],
  };
  const tier = parseTier(r.badge_tier);
  if (tier) entry.badge_tier = tier;
  return entry;
}

export function parseLeaderboardResponse(raw: unknown): StudentLeaderboardResponse {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const podium = (Array.isArray(o.podium) ? o.podium : []).map(parseEntry).filter((x): x is StudentLeaderboardEntry => !!x);
  const items = (Array.isArray(o.items) ? o.items : []).map(parseEntry).filter((x): x is StudentLeaderboardEntry => !!x);
  return {
    class_filter: (typeof o.class_filter === "string" ? o.class_filter : "all") as LeaderboardClassFilter,
    timeframe: (typeof o.timeframe === "string" ? o.timeframe : "all_time") as LeaderboardTimeframe,
    total_ranked: n(o.total_ranked),
    total_matching: n(o.total_matching),
    limit: n(o.limit, 25),
    offset: n(o.offset, 0),
    podium,
    items,
    me: parseEntry(o.me),
  };
}

export const LEADERBOARD_PAGE_SIZE = 25;

function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}

export async function fetchStudentLeaderboard(
  params: {
    cls: LeaderboardClassFilter;
    timeframe: LeaderboardTimeframe;
    search: string;
    page: number;
    pageSize?: number;
  },
  signal?: AbortSignal,
): Promise<StudentLeaderboardResponse> {
  const limit = params.pageSize ?? LEADERBOARD_PAGE_SIZE;
  const offset = Math.max(0, params.page) * limit;
  const rpcArgs = {
    p_class: params.cls,
    p_timeframe: params.timeframe,
    p_search: params.search.trim() || null,
    p_limit: limit,
    p_offset: offset,
    p_tz: localTimezone(),
  };

  let req = supabase.rpc("get_student_leaderboard", rpcArgs);
  if (signal) req = req.abortSignal(signal);
  let { data, error } = await req;

  // If rejected with 42501 permission denied, attempt a session token refresh and retry once
  if (error && isAuthLeaderboardError(error)) {
    try {
      const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
      if (!refreshErr && refreshed.session) {
        let retryReq = supabase.rpc("get_student_leaderboard", rpcArgs);
        if (signal) retryReq = retryReq.abortSignal(signal);
        const retryResult = await retryReq;
        if (!retryResult.error) {
          data = retryResult.data;
          error = null;
        } else {
          error = retryResult.error;
        }
      }
    } catch {
      // Ignore refresh error and let original error propagate
    }
  }

  if (error) {
    console.error("[Leaderboard] get_student_leaderboard error:", error);
    throw error;
  }
  return parseLeaderboardResponse(data);
}

export function useStudentLeaderboard(
  uid: string | null,
  cls: LeaderboardClassFilter,
  timeframe: LeaderboardTimeframe,
  search: string,
  page: number,
  pageSize = LEADERBOARD_PAGE_SIZE,
) {
  return useQuery({
    queryKey: studentLeaderboardKeys.query(uid, cls, timeframe, search, page, pageSize),
    enabled: !!uid,
    staleTime: 20_000,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => fetchStudentLeaderboard({ cls, timeframe, search, page, pageSize }, signal),
  });
}
