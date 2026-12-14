// /leaderboard & /contests/leaderboard (without ?c/?id) — Real server-backed Student Leaderboard.
// Privacy-safe & deterministic: ranks eligible students by verified coins earned, solved count,
// accuracy, and timestamp tie-breakers via get_student_leaderboard RPC.
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight, ChevronLeft, ChevronRight, Crown, Flame, Info, Medal, Search, ShieldCheck, Target, Trophy, X,
} from "lucide-react";
import { avatarColour, initials } from "@/lib/leaderboard";
import {
  LEADERBOARD_CLASSES, LEADERBOARD_PAGE_SIZE, LEADERBOARD_TIMEFRAMES, isAuthLeaderboardError, isMissingLeaderboardRpcError, useStudentLeaderboard,
  type LeaderboardClassFilter, type LeaderboardTimeframe, type StudentLeaderboardEntry,
} from "@/lib/studentLeaderboard";
import { HeroBanner, EYEBROW, ON_DARK_BTN } from "@/components/student/Banner";
import { BadgeTierPill } from "@/components/student/AchievementBadge";
import { GoldCoin } from "@/components/student/GoldCoin";
import { EmptyState, ErrorState, SectionHeader, SideCard, StudentLayout, useStudentShell } from "@/components/student/Parts";
import { BTN_PRIMARY_MD, BTN_SECONDARY_MD, FOCUS_RING } from "@/components/student/ui";
import { cn } from "@/lib/utils";

function parseClassFilter(raw: string | null): LeaderboardClassFilter {
  return raw === "9" || raw === "10" || raw === "11" || raw === "12" ? raw : "all";
}

function parseTimeframe(raw: string | null): LeaderboardTimeframe {
  return raw === "month" || raw === "week" ? raw : "all_time";
}

function AvatarBadge({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const cls = size === "lg" ? "h-12 w-12 text-[15px]" : size === "sm" ? "h-8 w-8 text-[11px]" : "h-9 w-9 text-[12px]";
  return (
    <span
      className={cn("grid shrink-0 place-items-center rounded-full font-halenoir font-extrabold text-white", cls)}
      style={{ backgroundColor: avatarColour(name) }}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

function RankChip({ rank }: { rank: number | null }) {
  if (rank == null) return <span className="text-[13px] font-semibold text-[#5D6570]">—</span>;
  if (rank === 1) {
    return (
      <span className="inline-flex h-7 min-w-[32px] items-center justify-center gap-1 rounded-full border border-[#F2D9A2] bg-[#FFF8E8] px-2 font-halenoir text-[12.5px] font-extrabold tabular-nums text-[#7A5200]">
        <Crown size={12} aria-hidden /> #1
      </span>
    );
  }
  if (rank === 2 || rank === 3) {
    return (
      <span className={cn(
        "inline-flex h-7 min-w-[32px] items-center justify-center gap-1 rounded-full border px-2 font-halenoir text-[12.5px] font-extrabold tabular-nums",
        rank === 2 ? "border-[#CBD5E1] bg-[#F8FAFC] text-[#334155]" : "border-[#E7D3B8] bg-[#FDF6EE] text-[#7C4A1D]",
      )}>
        <Medal size={12} aria-hidden /> #{rank}
      </span>
    );
  }
  return <span className="font-halenoir text-[13.5px] font-bold tabular-nums text-[#1B1B1B]">#{rank}</span>;
}

function PodiumCard({ entry, spotlight }: { entry: StudentLeaderboardEntry; spotlight?: boolean }) {
  const r = entry.rank ?? 0;
  const tone =
    r === 1
      ? "border-[#E5A526] bg-[#FFFBF0] shadow-[0_6px_20px_rgba(229,165,38,0.12)]"
      : r === 2
        ? "border-[#CBD5E1] bg-white"
        : "border-[#E7D3B8] bg-white";

  return (
    <article className={cn("flex h-full flex-col rounded-xl border p-4", tone, spotlight && "md:-translate-y-1")}>
      <div className="flex items-center justify-between gap-2">
        <RankChip rank={entry.rank} />
        <div className="flex items-center gap-1.5">
          {entry.class_grade && (
            <span className="rounded-md bg-[#F5F6F8] px-2 py-0.5 text-[11px] font-semibold text-[#5D6570]">
              Class {entry.class_grade}
            </span>
          )}
          {entry.is_me && (
            <span className="rounded-full bg-[#14243A] px-2 py-0.5 text-[10.5px] font-bold text-white">You</span>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <AvatarBadge name={entry.display_name} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate font-halenoir text-[15px] font-extrabold text-[#1B1B1B]" title={entry.display_name}>
              {entry.display_name}
            </h3>
            <BadgeTierPill tier={entry.badge_tier} />
          </div>
          <p className="mt-0.5 flex items-center gap-1.5 text-[13px] font-bold tabular-nums text-[#854D0E]">
            <GoldCoin size="xs" /> {entry.coins.toLocaleString("en-IN")} coins
          </p>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-[#E5E7EB]/80 pt-3 text-center text-[11.5px]">
        <div>
          <dt className="text-[#5D6570]">Solved</dt>
          <dd className="font-halenoir text-[14px] font-extrabold tabular-nums text-[#1B1B1B]">{entry.solved_count}</dd>
        </div>
        <div>
          <dt className="text-[#5D6570]">Accuracy</dt>
          <dd className="font-halenoir text-[14px] font-extrabold tabular-nums text-[#0E6B43]">
            {entry.accuracy != null ? `${entry.accuracy}%` : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-[#5D6570]">Streak</dt>
          <dd className="font-halenoir text-[14px] font-extrabold tabular-nums text-[#7A5200]">
            {entry.streak > 0 ? `${entry.streak}d` : "—"}
          </dd>
        </div>
      </dl>
    </article>
  );
}

function YourRankCard({
  me, totalRanked, onResetClass,
}: {
  me: StudentLeaderboardEntry;
  totalRanked: number;
  onResetClass: () => void;
}) {
  if (me.unranked_reason === "non_student") {
    return (
      <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-[13px] text-[#5D6570]">
        Student rankings track active student accounts earning coins in Practice.
      </div>
    );
  }

  return (
    <section aria-label="Your standing" className="rounded-xl border border-[#F2D9A2] bg-[#FFFDF6] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <AvatarBadge name={me.display_name} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-halenoir text-[15px] font-extrabold text-[#1B1B1B]">Your Standing</p>
              <BadgeTierPill tier={me.badge_tier} />
              {me.is_ranked && me.rank != null ? (
                <span className="rounded-full bg-[#14243A] px-2.5 py-0.5 font-halenoir text-[12px] font-bold tabular-nums text-white">
                  Rank #{me.rank} of {totalRanked.toLocaleString("en-IN")}
                </span>
              ) : (
                <span className="rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11.5px] font-semibold text-[#5D6570]">
                  Unranked in this view
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[12.5px] text-[#5D6570]">
              {me.is_ranked
                ? `${me.coins.toLocaleString("en-IN")} coins · ${me.solved_count} solved${me.accuracy != null ? ` · ${me.accuracy}% accuracy` : ""}${me.streak > 0 ? ` · ${me.streak}d streak` : ""}`
                : me.unranked_reason === "class_mismatch"
                  ? `Your profile is set to ${me.class_grade ? `Class ${me.class_grade}` : "another class"}. Switch back to All Classes to see your rank.`
                  : "Solve your first verified question in Practice to earn +1 coin and join the rankings."}
            </p>
          </div>
        </div>
        {!me.is_ranked && me.unranked_reason === "class_mismatch" && (
          <button type="button" onClick={onResetClass} className={BTN_SECONDARY_MD}>
            Show all classes
          </button>
        )}
        {!me.is_ranked && me.unranked_reason !== "class_mismatch" && (
          <Link to="/practice" className={BTN_PRIMARY_MD}>
            Practise &amp; earn coins <ArrowRight size={14} aria-hidden />
          </Link>
        )}
      </div>
    </section>
  );
}

export default function LeaderboardPage() {
  const { uid } = useStudentShell();
  const [params, setParams] = useSearchParams();

  const cls = parseClassFilter(params.get("class"));
  const timeframe = parseTimeframe(params.get("time"));
  const page = Math.max(0, Number.parseInt(params.get("page") || "0", 10) || 0);

  const [searchInput, setSearchInput] = useState(params.get("q") || "");
  const [debouncedSearch, setDebouncedSearch] = useState(params.get("q") || "");

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const updateFilter = (next: { class?: LeaderboardClassFilter; time?: LeaderboardTimeframe; page?: number }) => {
    const p = new URLSearchParams(params);
    if (next.class !== undefined) {
      if (next.class === "all") p.delete("class");
      else p.set("class", next.class);
      p.delete("page");
    }
    if (next.time !== undefined) {
      if (next.time === "all_time") p.delete("time");
      else p.set("time", next.time);
      p.delete("page");
    }
    if (next.page !== undefined) {
      if (next.page <= 0) p.delete("page");
      else p.set("page", String(next.page));
    }
    setParams(p, { replace: true });
  };

  const resetPageAndSearch = (val: string) => {
    setSearchInput(val);
    if (page > 0) updateFilter({ page: 0 });
  };

  const lb = useStudentLeaderboard(uid, cls, timeframe, debouncedSearch, page, LEADERBOARD_PAGE_SIZE);
  const res = lb.data;
  const podium = res?.podium ?? [];
  const items = res?.items ?? [];
  const me = res?.me ?? null;
  const totalRanked = res?.total_ranked ?? 0;
  const totalMatching = res?.total_matching ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalMatching / LEADERBOARD_PAGE_SIZE));

  // Arrange 3 podium cards visually on sm+ screens as [#2, #1, #3] while reading cleanly on mobile
  const orderedPodium =
    podium.length === 3 ? [podium[1], podium[0], podium[2]] : podium;

  const sidebar = (
    <>
      <SideCard title="How rankings work" icon={<Info size={16} aria-hidden />} labelledBy="lb-rules">
        <ul className="space-y-2 text-[12.5px] leading-relaxed text-[#5D6570]">
          <li>Students are ranked by <b className="text-[#1B1B1B]">verified coins earned</b> in the selected timeframe.</li>
          <li>Each uniquely solved NCERT practice question awards <b className="text-[#0E6B43]">+1 coin</b>.</li>
          <li>Ties break fairly by solved questions, accuracy, and earliest completion time.</li>
        </ul>
      </SideCard>
      <SideCard title="Privacy & fairness" icon={<ShieldCheck size={16} aria-hidden />} labelledBy="lb-privacy">
        <p className="text-[12.5px] leading-relaxed text-[#5D6570]">
          Only display names, classes, and study counts appear here — never emails, phone numbers, or account IDs. Coin rewards are verified server-side.
        </p>
      </SideCard>
      <SideCard title="Climb higher" icon={<Target size={16} aria-hidden />} labelledBy="lb-cta">
        <div className="grid gap-2">
          <Link to="/practice" className={cn(BTN_PRIMARY_MD, "w-full justify-between")}>
            Practise NCERT <ArrowRight size={14} aria-hidden />
          </Link>
          <Link to="/rewards" className={cn(BTN_SECONDARY_MD, "w-full justify-between")}>
            View coin ledger <GoldCoin size="xs" />
          </Link>
        </div>
      </SideCard>
    </>
  );

  return (
    <StudentLayout title="Leaderboard" sidebar={sidebar}>
      <HeroBanner
        tone="navy"
        labelledBy="lb-title"
        aside={(
          <div className="flex flex-wrap items-center gap-2">
            {me?.is_ranked && me.rank != null && (
              <div className="rounded-lg bg-white/10 px-3.5 py-2 text-white">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-white/75">Your rank</p>
                <p className="font-halenoir text-[20px] font-extrabold tabular-nums leading-tight">#{me.rank}</p>
              </div>
            )}
            <Link to="/practice" className={ON_DARK_BTN}>
              Earn coins <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        )}
      >
        <span className={cn(EYEBROW, "bg-white/15 text-white")}><Trophy size={12} aria-hidden /> Student rankings</span>
        <h1 id="lb-title" className="mt-2.5 font-halenoir text-[26px] font-extrabold leading-tight md:text-[32px]">
          Leaderboard
        </h1>
        <p className="mt-1.5 max-w-[52ch] text-[14px] text-white/90">
          Learn consistently. Earn coins. Climb the ranks.
        </p>
      </HeroBanner>

      {/* Filters & search */}
      <section aria-label="Leaderboard filters" className="mt-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Filter by class" className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
            {LEADERBOARD_CLASSES.map((opt) => {
              const active = cls === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateFilter({ class: opt.value })}
                  className={cn(
                    "inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-[13px] font-semibold transition-colors",
                    active ? "border-[#14243A] bg-[#14243A] text-white" : "border-[#E5E7EB] bg-white text-[#1B1B1B] hover:border-[#9CA3AF]",
                    FOCUS_RING,
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div role="group" aria-label="Filter by timeframe" className="flex gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F5F6F8] p-1">
            {LEADERBOARD_TIMEFRAMES.map((opt) => {
              const active = timeframe === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateFilter({ time: opt.value })}
                  className={cn(
                    "inline-flex h-8 items-center rounded-lg px-3 text-[12.5px] font-semibold transition-colors",
                    active ? "bg-white text-[#14243A] shadow-sm" : "text-[#5D6570] hover:text-[#1B1B1B]",
                    FOCUS_RING,
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="relative max-w-md">
          <label htmlFor="lb-search" className="sr-only">Search students</label>
          <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6570]" />
          <input
            id="lb-search"
            type="search"
            value={searchInput}
            onChange={(e) => resetPageAndSearch(e.target.value)}
            placeholder="Search student name"
            maxLength={60}
            className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-white pl-9 pr-9 text-[14px] text-[#1B1B1B] placeholder:text-[#6B7280] outline-none focus:border-[#246BCE] focus:ring-2 focus:ring-[#246BCE]/20"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => resetPageAndSearch("")}
              aria-label="Clear search input"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#5D6570] hover:text-[#1B1B1B]"
            >
              <X size={14} aria-hidden />
            </button>
          )}
        </div>
      </section>

      {/* Your Standing */}
      {me && <div className="mt-5"><YourRankCard me={me} totalRanked={totalRanked} onResetClass={() => updateFilter({ class: "all" })} /></div>}

      {/* Main Content */}
      <div className="mt-6">
        {lb.isPending ? (
          <div aria-hidden className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              {[0, 1, 2].map((i) => <div key={i} className="h-36 rounded-xl border border-[#E5E7EB] bg-white" />)}
            </div>
            <div className="space-y-2">
              {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-14 rounded-xl border border-[#E5E7EB] bg-white" />)}
            </div>
          </div>
        ) : lb.isError ? (
          isMissingLeaderboardRpcError(lb.error) ? (
            <EmptyState
              icon={<Trophy size={24} aria-hidden />}
              title="Student Leaderboard is syncing"
              body="The live leaderboard database migration (migration 42) has not been applied on this backend yet. Practise NCERT questions in the meantime — rankings activate automatically once synced."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={() => lb.refetch()} className={BTN_SECONDARY_MD}>
                    Check again
                  </button>
                  <Link to="/practice" className={BTN_PRIMARY_MD}>
                    Go to Practice <ArrowRight size={14} aria-hidden />
                  </Link>
                </div>
              }
            />
          ) : isAuthLeaderboardError(lb.error) ? (
            <EmptyState
              icon={<ShieldCheck size={24} aria-hidden />}
              title="Sign in to view rankings"
              body="Your session may have expired or requires authentication. Please sign in to view student rankings and track your standing."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Link to="/login" className={BTN_PRIMARY_MD}>
                    Sign In <ArrowRight size={14} aria-hidden />
                  </Link>
                  <button type="button" onClick={() => lb.refetch()} className={BTN_SECONDARY_MD}>
                    Try again
                  </button>
                </div>
              }
            />
          ) : (
            <ErrorState
              message={
                lb.error instanceof Error && lb.error.message
                  ? `Could not load the leaderboard: ${lb.error.message}`
                  : "Could not load the leaderboard right now."
              }
              onRetry={() => lb.refetch()}
            />
          )
        ) : totalRanked === 0 ? (
          <EmptyState
            icon={<Trophy size={24} aria-hidden />}
            title="No ranked students here yet"
            body={
              cls !== "all"
                ? `No students in Class ${cls} have earned practice coins in this timeframe yet.`
                : "Solve verified questions in Practice to earn the first coins on the board."
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {cls !== "all" && (
                  <button type="button" onClick={() => updateFilter({ class: "all" })} className={BTN_SECONDARY_MD}>
                    View All Classes
                  </button>
                )}
                <Link to="/practice" className={BTN_PRIMARY_MD}>Start Practising (+1 coin)</Link>
              </div>
            }
          />
        ) : (
          <>
            {/* Top 3 Podium (Page 1, not searching) */}
            {page === 0 && !debouncedSearch && podium.length > 0 && (
              <section aria-labelledby="podium-title" className="mb-7">
                <SectionHeader id="podium-title" title="Top performers" dot="#E5A526" />
                <div className={cn(
                  "grid gap-3",
                  podium.length === 1 ? "max-w-sm" : podium.length === 2 ? "sm:grid-cols-2" : "md:grid-cols-3 md:items-end",
                )}>
                  {orderedPodium.map((entry) => (
                    <div
                      key={entry.student_ref || entry.rank}
                      className={cn(
                        podium.length === 3 && entry.rank === 1 && "order-first md:order-none",
                      )}
                    >
                      <PodiumCard entry={entry} spotlight={podium.length === 3 && entry.rank === 1} />
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Full Rankings Table */}
            <section aria-labelledby="rankings-title">
              <SectionHeader
                id="rankings-title"
                title="Rankings"
                count={totalMatching}
                dot="#14243A"
              />

              {items.length === 0 ? (
                <EmptyState
                  icon={<Search size={24} aria-hidden />}
                  title={`No student matches "${debouncedSearch}"`}
                  body="Try a shorter spelling or reset filters."
                  action={
                    <button type="button" onClick={() => resetPageAndSearch("")} className={BTN_PRIMARY_MD}>
                      Clear search
                    </button>
                  }
                />
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden overflow-hidden rounded-xl border border-[#E5E7EB] bg-white md:block">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr className="border-b border-[#E5E7EB] bg-[#F5F6F8] text-[12px] font-semibold uppercase tracking-[0.04em] text-[#5D6570]">
                          <th className="px-4 py-3">Rank</th>
                          <th className="px-4 py-3">Student</th>
                          <th className="px-4 py-3">Class</th>
                          <th className="px-4 py-3 text-right">Coins</th>
                          <th className="px-4 py-3 text-right">Solved</th>
                          <th className="px-4 py-3 text-right">Accuracy</th>
                          <th className="px-4 py-3 text-right">Streak</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E7EB] text-[13.5px]">
                        {items.map((row) => (
                          <tr
                            key={row.student_ref || row.rank}
                            className={cn(
                              "transition-colors hover:bg-[#FAFBFD]",
                              row.is_me && "bg-[#FFFDF6] ring-1 ring-inset ring-[#F2D9A2]",
                            )}
                          >
                            <td className="px-4 py-3"><RankChip rank={row.rank} /></td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <AvatarBadge name={row.display_name} size="sm" />
                                <span className="font-semibold text-[#1B1B1B]">{row.display_name}</span>
                                <BadgeTierPill tier={row.badge_tier} />
                                {row.is_me && (
                                  <span className="rounded-full bg-[#14243A] px-2 py-0.5 text-[10.5px] font-bold text-white">You</span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-[#5D6570]">
                              {row.class_grade ? `Class ${row.class_grade}` : "—"}
                            </td>
                            <td className="px-4 py-3 text-right font-halenoir font-extrabold tabular-nums text-[#854D0E]">
                              <span className="inline-flex items-center gap-1.5">
                                <GoldCoin size="xs" />
                                {row.coins.toLocaleString("en-IN")}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums text-[#1B1B1B]">
                              {row.solved_count.toLocaleString("en-IN")}
                            </td>
                            <td className="px-4 py-3 text-right font-medium tabular-nums text-[#0E6B43]">
                              {row.accuracy != null ? `${row.accuracy}%` : "—"}
                            </td>
                            <td className="px-4 py-3 text-right font-medium tabular-nums text-[#5D6570]">
                              {row.streak > 0 ? (
                                <span className="inline-flex items-center gap-1 text-[#7A5200]">
                                  <Flame size={12} aria-hidden /> {row.streak}d
                                </span>
                              ) : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Card List (320px+ safe) */}
                  <ul className="space-y-2.5 md:hidden">
                    {items.map((row) => (
                      <li
                        key={row.student_ref || row.rank}
                        className={cn(
                          "list-none rounded-xl border bg-white p-3.5",
                          row.is_me ? "border-[#E5A526] bg-[#FFFDF6]" : "border-[#E5E7EB]",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <RankChip rank={row.rank} />
                            <AvatarBadge name={row.display_name} size="sm" />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="truncate font-semibold text-[14px] text-[#1B1B1B]">{row.display_name}</p>
                                <BadgeTierPill tier={row.badge_tier} />
                                {row.is_me && <span className="shrink-0 rounded-full bg-[#14243A] px-2 py-0.5 text-[10px] font-bold text-white">You</span>}
                              </div>
                              <p className="text-[11.5px] text-[#5D6570]">
                                {row.class_grade ? `Class ${row.class_grade}` : "Student"}
                              </p>
                            </div>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1.5 font-halenoir text-[15px] font-extrabold tabular-nums text-[#854D0E]">
                            <GoldCoin size="xs" />
                            {row.coins.toLocaleString("en-IN")}
                          </span>
                        </div>
                        <dl className="mt-2.5 grid grid-cols-3 gap-2 border-t border-[#E5E7EB]/80 pt-2 text-center text-[11.5px]">
                          <div>
                            <dt className="text-[#5D6570]">Solved</dt>
                            <dd className="font-semibold tabular-nums text-[#1B1B1B]">{row.solved_count}</dd>
                          </div>
                          <div>
                            <dt className="text-[#5D6570]">Accuracy</dt>
                            <dd className="font-semibold tabular-nums text-[#0E6B43]">{row.accuracy != null ? `${row.accuracy}%` : "—"}</dd>
                          </div>
                          <div>
                            <dt className="text-[#5D6570]">Streak</dt>
                            <dd className="font-semibold tabular-nums text-[#7A5200]">{row.streak > 0 ? `${row.streak}d` : "—"}</dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>

                  {/* Pagination */}
                  {totalPages > 1 && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-[12.5px] tabular-nums text-[#5D6570]">
                        Page {page + 1} of {totalPages} · {totalMatching.toLocaleString("en-IN")} student{totalMatching === 1 ? "" : "s"}
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={page === 0}
                          onClick={() => updateFilter({ page: page - 1 })}
                          className={cn(BTN_SECONDARY_MD, "disabled:opacity-40")}
                        >
                          <ChevronLeft size={15} aria-hidden /> Previous
                        </button>
                        <button
                          type="button"
                          disabled={page + 1 >= totalPages}
                          onClick={() => updateFilter({ page: page + 1 })}
                          className={cn(BTN_SECONDARY_MD, "disabled:opacity-40")}
                        >
                          Next <ChevronRight size={15} aria-hidden />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </StudentLayout>
  );
}
