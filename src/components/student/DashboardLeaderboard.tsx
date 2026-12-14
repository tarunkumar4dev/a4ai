// Modular Leaderboard widget designed for StudentDashboardPage.
// Visual grammar borrows nested rounded-2xl surfaces, hierarchy breadcrumbs/scopes, pill stat badges,
// and clean avatar-left / score-right row alignment while preserving the Student Dashboard palette & Halenoir typography.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronRight, Crown, Flame, Medal, Trophy } from "lucide-react";
import { avatarColour, initials } from "@/lib/leaderboard";
import {
  isAuthLeaderboardError,
  isMissingLeaderboardRpcError,
  useStudentLeaderboard,
  type LeaderboardClassFilter,
  type LeaderboardTimeframe,
  type StudentLeaderboardEntry,
} from "@/lib/studentLeaderboard";
import { BadgeTierPill } from "@/components/student/AchievementBadge";
import { GoldCoin } from "@/components/student/GoldCoin";
import { useStudentShell } from "@/components/student/Parts";
import { FOCUS_RING } from "@/components/student/ui";
import { cn } from "@/lib/utils";

export interface DashboardLeaderboardEntry extends StudentLeaderboardEntry {
  /** Optional real rank delta (positive = climbed N spots, negative = dropped N spots). Omitted when unavailable. */
  rank_delta?: number | null;
}

export type DashboardTimeframe = LeaderboardTimeframe;
export type DashboardScope = "global" | "class";

const TIMEFRAME_TABS: { value: DashboardTimeframe; label: string }[] = [
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
  { value: "all_time", label: "All Time" },
];

export function InitialsAvatar({
  name,
  size = "md",
  highlight = false,
}: {
  name: string;
  size?: "sm" | "md" | "lg";
  highlight?: boolean;
}) {
  const sizeCls =
    size === "lg"
      ? "h-11 w-11 text-[14px]"
      : size === "sm"
        ? "h-8 w-8 text-[11px]"
        : "h-9 w-9 text-[12px]";

  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-halenoir font-extrabold text-white select-none shadow-sm",
        highlight ? "ring-2 ring-[#14243A] ring-offset-1 ring-offset-white" : "ring-1 ring-black/5",
        sizeCls,
      )}
      style={{ backgroundColor: avatarColour(name) }}
    >
      {initials(name)}
    </span>
  );
}

function RankDeltaPill({ delta }: { delta: number | null | undefined }) {
  if (delta == null || delta === 0) return null;
  const up = delta > 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums",
        up ? "bg-[#E7F6EE] text-[#0E6B43]" : "bg-[#FBEBED] text-[#A92532]",
      )}
      title={up ? `Up ${delta} ranks` : `Down ${Math.abs(delta)} ranks`}
    >
      {up ? <ArrowUpRight size={10} aria-hidden /> : <ArrowDownRight size={10} aria-hidden />}
      {up ? `+${delta}` : delta}
    </span>
  );
}

function StatPills({
  entry,
  compact = false,
}: {
  entry: DashboardLeaderboardEntry;
  compact?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <RankDeltaPill delta={entry.rank_delta} />
      {entry.accuracy != null && (
        <span className="inline-flex items-center rounded-full bg-[#E7F6EE] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#0E6B43]">
          {Math.round(entry.accuracy)}% accuracy
        </span>
      )}
      {!compact && entry.solved_count > 0 && (
        <span className="hidden sm:inline-flex items-center rounded-full bg-[#F5F6F8] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#5D6570]">
          {entry.solved_count.toLocaleString("en-IN")} solved
        </span>
      )}
      {entry.streak > 0 && (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FFF8E8] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#7A5200]">
          <Flame size={10} aria-hidden />
          {entry.streak}d
        </span>
      )}
    </div>
  );
}

function RankBadge({ rank }: { rank: number | null }) {
  if (rank == null) {
    return <span className="inline-block w-7 text-center font-halenoir text-[12.5px] font-bold text-[#5D6570]">—</span>;
  }
  if (rank === 1) {
    return (
      <span className="inline-flex h-7 min-w-[30px] items-center justify-center gap-0.5 rounded-full border border-[#F2D9A2] bg-[#FFF8E8] px-1.5 font-halenoir text-[11.5px] font-extrabold tabular-nums text-[#7A5200]">
        <Crown size={11} aria-hidden />
        #1
      </span>
    );
  }
  if (rank === 2 || rank === 3) {
    return (
      <span
        className={cn(
          "inline-flex h-7 min-w-[30px] items-center justify-center gap-0.5 rounded-full border px-1.5 font-halenoir text-[11.5px] font-extrabold tabular-nums",
          rank === 2
            ? "border-[#CBD5E1] bg-[#F8FAFC] text-[#334155]"
            : "border-[#E7D3B8] bg-[#FDF6EE] text-[#7C4A1D]",
        )}
      >
        <Medal size={11} aria-hidden />
        #{rank}
      </span>
    );
  }
  return (
    <span className="inline-block w-7 text-center font-halenoir text-[13px] font-bold tabular-nums text-[#5D6570]">
      #{rank}
    </span>
  );
}

export function LeaderboardPodium({ podium }: { podium: DashboardLeaderboardEntry[] }) {
  if (podium.length === 0) return null;

  // Arrange #2 - #1 - #3 visually on sm+ while keeping #1 first in mobile stack order.
  const ordered =
    podium.length === 3
      ? [
          { entry: podium[1], visualOrder: "order-2 sm:order-1", pedestalOrder: 2 },
          { entry: podium[0], visualOrder: "order-1 sm:order-2", pedestalOrder: 1 },
          { entry: podium[2], visualOrder: "order-3 sm:order-3", pedestalOrder: 3 },
        ]
      : podium.map((entry, idx) => ({ entry, visualOrder: "", pedestalOrder: entry.rank ?? idx + 1 }));

  return (
    <div
      aria-label="Top performers podium"
      className="rounded-2xl border border-[#E5E7EB] bg-[#F5F6F8]/80 p-3 sm:p-3.5"
    >
      <div
        className={cn(
          "grid gap-2.5",
          podium.length === 1
            ? "grid-cols-1 max-w-sm"
            : podium.length === 2
              ? "grid-cols-1 sm:grid-cols-2"
              : "grid-cols-1 sm:grid-cols-3 sm:items-end",
        )}
      >
        {ordered.map(({ entry, visualOrder, pedestalOrder }) => {
          const isFirst = pedestalOrder === 1;
          const isSecond = pedestalOrder === 2;
          const cardTone = isFirst
            ? "border-[#E5A526] bg-[#FFFBF0] shadow-sm sm:-translate-y-0.5"
            : isSecond
              ? "border-[#CBD5E1] bg-white shadow-sm"
              : "border-[#E7D3B8] bg-[#FDF8F2]/80 shadow-sm";

          return (
            <article
              key={entry.student_ref || `podium-${pedestalOrder}`}
              className={cn(
                "flex min-w-0 flex-col justify-between rounded-xl border p-3 transition-shadow hover:shadow-sm",
                cardTone,
                entry.is_me && "ring-2 ring-[#14243A]/20",
                visualOrder,
              )}
            >
              <div className="flex items-center justify-between gap-1.5">
                <RankBadge rank={entry.rank ?? pedestalOrder} />
                <div className="flex min-w-0 items-center gap-1">
                  {entry.class_grade && (
                    <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10.5px] font-semibold text-[#5D6570] ring-1 ring-[#E5E7EB]">
                      Cl. {entry.class_grade}
                    </span>
                  )}
                  {entry.is_me && (
                    <span className="rounded-full bg-[#14243A] px-2 py-0.5 text-[10px] font-bold text-white">
                      You
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-2.5 min-w-0">
                <InitialsAvatar
                  name={entry.display_name}
                  size={isFirst ? "lg" : "md"}
                  highlight={entry.is_me}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-bold text-[#1B1B1B]" title={entry.display_name}>
                    {entry.display_name}
                  </p>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-halenoir text-[13.5px] font-extrabold tabular-nums text-[#7A5200]">
                      <GoldCoin size="xs" />
                      {entry.coins.toLocaleString("en-IN")}
                    </span>
                    <BadgeTierPill tier={entry.badge_tier} />
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-[#E5E7EB]/70 pt-2">
                <StatPills entry={entry} compact />
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function LeaderboardRow({ entry }: { entry: DashboardLeaderboardEntry }) {
  return (
    <li
      className={cn(
        "flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-[#F5F6F8]/85",
        entry.is_me && "border-l-[3px] border-l-[#14243A] bg-[#14243A]/[0.04] hover:bg-[#14243A]/[0.06]",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
        <div className="shrink-0">
          <RankBadge rank={entry.rank} />
        </div>
        <InitialsAvatar name={entry.display_name} size="sm" highlight={entry.is_me} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "truncate text-[13.5px] text-[#1B1B1B]",
                entry.is_me ? "font-bold text-[#14243A]" : "font-medium",
              )}
              title={entry.display_name}
            >
              {entry.display_name}
            </span>
            {entry.is_me && (
              <span className="rounded-full bg-[#14243A] px-2 py-0.5 text-[10px] font-bold text-white">
                You
              </span>
            )}
            <BadgeTierPill tier={entry.badge_tier} />
            {entry.class_grade && (
              <span className="hidden sm:inline-flex rounded-full bg-[#F5F6F8] px-1.5 py-0.5 text-[10.5px] font-medium text-[#5D6570]">
                Class {entry.class_grade}
              </span>
            )}
          </div>
          <div className="mt-0.5">
            <StatPills entry={entry} />
          </div>
        </div>
      </div>

      <div className="shrink-0 text-right">
        <span className="inline-flex items-center gap-1.5 font-halenoir text-[14.5px] font-extrabold tabular-nums text-[#1B1B1B]">
          <GoldCoin size="xs" />
          {entry.coins.toLocaleString("en-IN")}
        </span>
        <p className="text-[10.5px] font-medium text-[#5D6570]">coins</p>
      </div>
    </li>
  );
}

function StickyCurrentUserFooter({
  me,
  totalRanked,
  onSwitchToGlobal,
}: {
  me: DashboardLeaderboardEntry;
  totalRanked: number;
  onSwitchToGlobal?: () => void;
}) {
  if (me.unranked_reason === "non_student") return null;

  return (
    <div
      data-testid="leaderboard-sticky-me"
      aria-label="Your pinned rank"
      className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] bg-[#F5F6F8]/95 px-3.5 py-2.5 backdrop-blur-sm"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <div className="shrink-0">
          {me.is_ranked && me.rank != null ? (
            <span className="inline-flex h-7 items-center rounded-full bg-[#14243A] px-2.5 font-halenoir text-[11.5px] font-extrabold tabular-nums text-white">
              #{me.rank}
            </span>
          ) : (
            <span className="inline-flex h-7 items-center rounded-full border border-[#D5D9DF] bg-white px-2 text-[11px] font-semibold text-[#5D6570]">
              Unranked
            </span>
          )}
        </div>
        <InitialsAvatar name={me.display_name} size="sm" highlight />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[13px] font-bold text-[#14243A]">{me.display_name}</span>
            <span className="rounded-full bg-[#14243A] px-2 py-0.5 text-[10px] font-bold text-white">You</span>
            {me.is_ranked && totalRanked > 0 && (
              <span className="text-[11px] font-medium text-[#5D6570]">
                of {totalRanked.toLocaleString("en-IN")}
              </span>
            )}
          </div>
          {!me.is_ranked && (
            <p className="truncate text-[11px] text-[#5D6570]">
              {me.unranked_reason === "class_mismatch"
                ? "Your class filter excludes you."
                : "Solve verified questions in Practice to earn rank coins."}
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {!me.is_ranked && me.unranked_reason === "class_mismatch" && onSwitchToGlobal && (
          <button
            type="button"
            onClick={onSwitchToGlobal}
            className={cn(
              "rounded-lg border border-[#D5D9DF] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#14243A] hover:bg-[#F5F6F8]",
              FOCUS_RING,
            )}
          >
            Global view
          </button>
        )}
        {me.accuracy != null && (
          <span className="hidden sm:inline-flex rounded-full bg-[#E7F6EE] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#0E6B43]">
            {Math.round(me.accuracy)}% accuracy
          </span>
        )}
        <span className="inline-flex items-center gap-1.5 font-halenoir text-[14px] font-extrabold tabular-nums text-[#7A5200]">
          <GoldCoin size="xs" />
          {me.coins.toLocaleString("en-IN")}
        </span>
      </div>
    </div>
  );
}

export interface DashboardLeaderboardProps {
  podium: DashboardLeaderboardEntry[];
  items: DashboardLeaderboardEntry[];
  me: DashboardLeaderboardEntry | null;
  totalRanked: number;
  timeframe: DashboardTimeframe;
  onTimeframeChange: (tf: DashboardTimeframe) => void;
  scope?: DashboardScope;
  onScopeChange?: (scope: DashboardScope) => void;
  classGrade?: string | null;
  loading?: boolean;
  error?: string | null;
  missingBackend?: boolean;
  onRetry?: () => void;
  fullBoardHref?: string;
}

/**
 * Pure, responsive, nested-card Student Leaderboard component tailored to StudentDashboardPage.
 */
export function DashboardLeaderboard({
  podium,
  items,
  me,
  totalRanked,
  timeframe,
  onTimeframeChange,
  scope = "global",
  onScopeChange,
  classGrade,
  loading = false,
  error = null,
  missingBackend = false,
  onRetry,
  fullBoardHref = "/leaderboard",
}: DashboardLeaderboardProps) {
  const hasClassOption = Boolean(classGrade && ["9", "10", "11", "12"].includes(classGrade));
  const scopeLabel = scope === "class" && hasClassOption ? `Class ${classGrade}` : "All Classes";

  return (
    <section
      aria-labelledby="dash-leaderboard-title"
      className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm sm:p-5"
    >
      {/* Header: Hierarchical Tier Breadcrumb + Title + Segmented Timeframe Control */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1 text-[11.5px] font-semibold text-[#5D6570]">
            <span>Global Rank</span>
            {hasClassOption && (
              <>
                <ChevronRight size={12} aria-hidden />
                <span className={cn(scope === "class" ? "text-[#14243A] font-bold" : "")}>
                  Class {classGrade}
                </span>
              </>
            )}
            <span className="ml-1 inline-flex items-center rounded-full bg-[#F5F6F8] px-2 py-0.5 text-[10.5px] font-semibold text-[#14243A]">
              {totalRanked.toLocaleString("en-IN")} ranked
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#14243A] text-white shadow-sm">
              <Trophy size={15} aria-hidden />
            </span>
            <h2 id="dash-leaderboard-title" className="font-halenoir text-[18px] font-extrabold text-[#1B1B1B]">
              Leaderboard
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasClassOption && onScopeChange && (
            <div
              role="group"
              aria-label="Ranking tier scope"
              className="inline-flex rounded-xl border border-[#E5E7EB] bg-[#F5F6F8] p-0.5"
            >
              {(
                [
                  { id: "global", label: "Global" },
                  { id: "class", label: `Class ${classGrade}` },
                ] as const
              ).map((tab) => {
                const active = scope === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onScopeChange(tab.id)}
                    className={cn(
                      "rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-colors",
                      active ? "bg-white text-[#14243A] shadow-sm" : "text-[#5D6570] hover:text-[#1B1B1B]",
                      FOCUS_RING,
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Segmented timeframe tabs */}
          <div
            role="tablist"
            aria-label="Leaderboard timeframe"
            className="inline-flex rounded-xl border border-[#E5E7EB] bg-[#F5F6F8] p-0.5"
          >
            {TIMEFRAME_TABS.map((tab) => {
              const active = timeframe === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTimeframeChange(tab.value)}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-colors sm:px-3",
                    active ? "bg-[#14243A] text-white shadow-sm" : "text-[#5D6570] hover:text-[#1B1B1B]",
                    FOCUS_RING,
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="mt-4 space-y-3.5">
        {loading ? (
          <div aria-hidden className="space-y-3">
            <div className="grid gap-2.5 sm:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-28 rounded-xl border border-[#E5E7EB] bg-[#F5F6F8]/60" />
              ))}
            </div>
            <div className="space-y-2 rounded-2xl border border-[#E5E7EB] p-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-11 rounded-lg bg-[#F5F6F8]/80" />
              ))}
            </div>
          </div>
        ) : missingBackend ? (
          <div className="rounded-2xl border border-dashed border-[#D5D9DF] bg-[#FAFBFC] px-5 py-7 text-center">
            <p className="font-halenoir text-[15px] font-bold text-[#1B1B1B]">Student rankings are syncing</p>
            <p className="mx-auto mt-1 max-w-md text-[12.5px] text-[#5D6570]">
              Practise NCERT questions to earn coins (+1 each). Your standing appears automatically once rankings sync.
            </p>
            <Link
              to="/practice"
              className={cn(
                "mt-3.5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#14243A] px-4 text-[12.5px] font-semibold text-white hover:bg-[#0B1626]",
                FOCUS_RING,
              )}
            >
              Start Practising <ArrowRight size={13} aria-hidden />
            </Link>
          </div>
        ) : error ? (
          <div role="alert" className="rounded-2xl border border-[#F3C9CE] bg-[#FDF6F7] px-5 py-6 text-center">
            <p className="text-[13.5px] font-semibold text-[#1B1B1B]">{error}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className={cn(
                  "mt-3 inline-flex h-9 items-center rounded-lg bg-[#14243A] px-4 text-[12.5px] font-semibold text-white hover:bg-[#0B1626]",
                  FOCUS_RING,
                )}
              >
                Try again
              </button>
            )}
          </div>
        ) : totalRanked === 0 || (podium.length === 0 && items.length === 0) ? (
          <div className="rounded-2xl border border-dashed border-[#D5D9DF] bg-[#FAFBFC] px-5 py-7 text-center">
            <p className="font-halenoir text-[15px] font-bold text-[#1B1B1B]">
              No ranked students in {scopeLabel} yet
            </p>
            <p className="mx-auto mt-1 max-w-md text-[12.5px] text-[#5D6570]">
              Be the first to claim #1 by solving verified NCERT questions in Practice.
            </p>
            <div className="mt-3.5 flex flex-wrap justify-center gap-2">
              {scope === "class" && onScopeChange && (
                <button
                  type="button"
                  onClick={() => onScopeChange("global")}
                  className={cn(
                    "inline-flex h-9 items-center rounded-lg border border-[#D5D9DF] bg-white px-3.5 text-[12.5px] font-semibold text-[#1B1B1B] hover:bg-[#F5F6F8]",
                    FOCUS_RING,
                  )}
                >
                  View Global Board
                </button>
              )}
              <Link
                to="/practice"
                className={cn(
                  "inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#14243A] px-4 text-[12.5px] font-semibold text-white hover:bg-[#0B1626]",
                  FOCUS_RING,
                )}
              >
                Earn Coins in Practice <ArrowRight size={13} aria-hidden />
              </Link>
            </div>
          </div>
        ) : (
          <>
            <LeaderboardPodium podium={podium} />

            {/* Nested Scrollable List Container with Sticky Current User Highlight */}
            <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white">
              <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-[#F5F6F8]/80 px-3.5 py-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#5D6570]">
                <span>Rank & Student ({scopeLabel})</span>
                <span>Verified Coins</span>
              </div>
              <div className="max-h-[340px] overflow-y-auto overscroll-contain">
                <ul className="divide-y divide-[#E5E7EB]">
                  {items.map((entry) => (
                    <LeaderboardRow key={entry.student_ref || `row-${entry.rank}-${entry.display_name}`} entry={entry} />
                  ))}
                </ul>
                {me && (
                  <StickyCurrentUserFooter
                    me={me}
                    totalRanked={totalRanked}
                    onSwitchToGlobal={scope === "class" && onScopeChange ? () => onScopeChange("global") : undefined}
                  />
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Footer Link to Full Page */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB]/70 pt-3 text-[12.5px]">
        <span className="text-[#5D6570]">
          Ranked by verified coins earned (+1 per unique NCERT solve).
        </span>
        <Link
          to={fullBoardHref}
          className={cn("inline-flex items-center gap-1 font-semibold text-[#A92532] hover:underline", FOCUS_RING)}
        >
          Full leaderboard <ArrowRight size={13} aria-hidden />
        </Link>
      </div>
    </section>
  );
}

/** Connected container binding StudentDashboardPage directly to live get_student_leaderboard RPC. */
export function DashboardLeaderboardCard({
  classGrade,
  uid: explicitUid,
}: {
  classGrade?: string | null;
  uid?: string | null;
}) {
  const shell = useStudentShell();
  const uid = explicitUid !== undefined ? explicitUid : shell.uid;
  const validClass = classGrade && ["9", "10", "11", "12"].includes(classGrade) ? (classGrade as LeaderboardClassFilter) : null;
  const [scope, setScope] = useState<DashboardScope>("global");
  const [timeframe, setTimeframe] = useState<DashboardTimeframe>("week");

  useEffect(() => {
    if (!validClass && scope === "class") {
      setScope("global");
    }
  }, [validClass, scope]);

  const clsFilter: LeaderboardClassFilter = scope === "class" && validClass ? validClass : "all";
  const lb = useStudentLeaderboard(uid, clsFilter, timeframe, "", 0, 15);

  const fullBoardParams = new URLSearchParams();
  if (clsFilter !== "all") fullBoardParams.set("class", clsFilter);
  if (timeframe !== "all_time") fullBoardParams.set("time", timeframe);
  const qs = fullBoardParams.toString();

  return (
    <DashboardLeaderboard
      podium={lb.data?.podium ?? []}
      items={lb.data?.items ?? []}
      me={lb.data?.me ?? null}
      totalRanked={lb.data?.total_ranked ?? 0}
      timeframe={timeframe}
      onTimeframeChange={setTimeframe}
      scope={scope}
      onScopeChange={validClass ? setScope : undefined}
      classGrade={validClass}
      loading={lb.isPending}
      missingBackend={lb.isError && isMissingLeaderboardRpcError(lb.error)}
      error={
        lb.isError && !isMissingLeaderboardRpcError(lb.error)
          ? isAuthLeaderboardError(lb.error)
            ? "Sign in to view live student rankings."
            : "Could not load leaderboard right now."
          : null
      }
      onRetry={() => lb.refetch()}
      fullBoardHref={qs ? `/leaderboard?${qs}` : "/leaderboard"}
    />
  );
}
