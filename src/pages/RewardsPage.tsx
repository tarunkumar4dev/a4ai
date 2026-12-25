// /rewards — Student Coin Economy Center:
//   - Server-synced balance (profiles.coins), total earned, and itemized ledger (coin_transactions)
//   - Transparent earning rules: Practice (+1 per verified solve, active) vs Contest (+10 future rule, INACTIVE)
//   - Practice coin milestones + Contest milestones + RewardStore preview (REDEEM_OPEN = false)
import { Link } from "react-router-dom";
import { Award, CalendarCheck2, Clock, Gift, History, Lock, Medal, ShieldCheck, Sparkles, Target, Trophy } from "lucide-react";
import { useCoins } from "@/context/CoinContext";
import { buildAchievementsFromCount } from "@/lib/achievements";
import { Skeleton } from "@/components/ui/ds";
import { useContestFeed, FeedError } from "@/lib/contestFeed";
import { COIN_EVENT_LABEL, COIN_RULES, PRACTICE_NON_REWARD_RULES, normalizeEventType } from "@/lib/coinRules";
import { useAchievements, useStreakCalendar } from "@/lib/practiceApi";
import { formatIsoDateInTz, getBrowserTimeZone, type StreakCalendarData } from "@/lib/streak";
import { milestones, useCoinHistory } from "@/lib/studentData";
import { BadgeShowcase } from "@/components/student/AchievementBadge";
import { HeroBanner, EYEBROW } from "@/components/student/Banner";
import { GoldCoin } from "@/components/student/GoldCoin";
import { StreakCard } from "@/components/student/StreakCard";
import { EmptyState, ErrorState, SectionHeader, SideCard, StudentLayout, useStudentShell } from "@/components/student/Parts";
import { BTN_SECONDARY_MD, FOCUS_RING } from "@/components/student/ui";
import { RewardStore } from "@/components/student/RewardStore";
import { cn } from "@/lib/utils";

const when = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t)
    ? new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "";
};

const MEDAL_ICON = { first: Trophy, five: CalendarCheck2, "75": Target, perfect: Medal } as const;

export default function RewardsPage() {
  const { uid, isStudent } = useStudentShell();
  const { balance, earned, coinSummary, isLoading } = useCoins();
  const history = useCoinHistory(uid);
  const past = useContestFeed(uid, "past", "", "");
  const streakCal = useStreakCalendar(uid, 365);
  const achievements = useAchievements(uid);
  const txs = (history.data?.pages ?? []).flat();
  const pastItems = past.data?.pages[0]?.items ?? [];
  const pastMissing = past.error instanceof FeedError && past.error.kind === "missing";
  const ms = milestones(pastItems);
  const balanceText = isLoading ? null : balance;
  const spent = txs.filter((t) => t.type === "spend" || t.type === "redeem" || t.amount < 0).reduce((a, t) => a + Math.abs(t.amount), 0);

  const practiceCoins = coinSummary?.practiceCoins ?? 0;
  const practiceSolved = coinSummary?.practiceSolved ?? 0;
  // Badges only from real numbers: the server's achievements, or — if that call failed — the coin summary once it has
  // loaded. Before either, a skeleton (the old fallback showed "0 solved · next: Bronze Scholar" for a moment).
  const achReady = achievements.data != null || (achievements.isError && !isLoading);
  const achData = achievements.data ?? buildAchievementsFromCount(practiceSolved);
  const tz = getBrowserTimeZone();
  const streakData: StreakCalendarData | null =
    streakCal.data ??
    (streakCal.isPending || streakCal.isError
      ? null
      : {
          current_streak: 0,
          longest_streak: 0,
          total_active_days: 0,
          today_completed: false,
          last_active_date: null,
          previous_active_day: null,
          today: formatIsoDateInTz(new Date(), tz),
          timezone: tz,
          days: [],
        });

  const sidebar = (
    <>
      <SideCard title="Practice contribution" icon={<GoldCoin size="xs" />} labelledBy="practice-contrib">
        <dl className="grid grid-cols-2 gap-2 text-[12.5px]">
          <div className="rounded-lg bg-[#F5F6F8] px-3 py-2">
            <dt className="text-[#5D6570]">Coins earned</dt>
            <dd className="font-halenoir text-[18px] font-extrabold tabular-nums text-[#0E6B43]">+{practiceCoins.toLocaleString("en-IN")}</dd>
          </div>
          <div className="rounded-lg bg-[#F5F6F8] px-3 py-2">
            <dt className="text-[#5D6570]">Unique solves</dt>
            <dd className="font-halenoir text-[18px] font-extrabold tabular-nums text-[#1B1B1B]">{practiceSolved.toLocaleString("en-IN")}</dd>
          </div>
        </dl>
        <p className="mt-2.5 text-[12px] text-[#5D6570]">Every unique verifiable practice question awards +{COIN_RULES.PRACTICE_CORRECT.coins} coin once.</p>
      </SideCard>
      <SideCard title="About coins" icon={<ShieldCheck size={16} aria-hidden />} labelledBy="about-coins">
        <ul className="space-y-2 text-[12.5px] leading-relaxed text-[#5D6570]">
          <li>Your balance and ledger are verified and enforced directly on the server.</li>
          <li>Coins cannot be purchased, transferred, or duplicated via reattempts.</li>
          <li>Vouchers below preview upcoming rewards once redemption unlocks.</li>
        </ul>
      </SideCard>
      <SideCard title="Keep learning" icon={<Sparkles size={16} aria-hidden />} labelledBy="keep-learning">
        <div className="grid gap-2">
          {isStudent && <Link to="/practice" className={cn(BTN_SECONDARY_MD, "justify-between")}>Practice (+1/question) <Target size={15} aria-hidden /></Link>}
          <Link to="/leaderboard" className={cn(BTN_SECONDARY_MD, "justify-between")}>Student leaderboard <Trophy size={15} aria-hidden /></Link>
          <Link to="/contests" className={cn(BTN_SECONDARY_MD, "justify-between")}>Contests <Award size={15} aria-hidden /></Link>
        </div>
      </SideCard>
    </>
  );

  return (
    <StudentLayout title="Rewards" sidebar={sidebar}>
      <HeroBanner tone="gold" labelledBy="rewards-title"
        aside={(
          <dl className="grid grid-cols-2 gap-2 text-[#1B1B1B]">
            <div className="rounded-lg bg-[#1B1B1B]/[0.07] px-4 py-2.5">
              <dt className="text-[11.5px] font-semibold text-[#4A3500]">Total earned</dt>
              <dd className="font-halenoir text-[20px] font-extrabold tabular-nums">{earned != null ? earned.toLocaleString("en-IN") : "—"}</dd>
            </div>
            <div className="rounded-lg bg-[#1B1B1B]/[0.07] px-4 py-2.5">
              <dt className="text-[11.5px] font-semibold text-[#4A3500]">Spent</dt>
              <dd className="font-halenoir text-[20px] font-extrabold tabular-nums">{history.isSuccess && !history.hasNextPage ? spent.toLocaleString("en-IN") : "—"}</dd>
            </div>
          </dl>
        )}>
        <span className={cn(EYEBROW, "bg-[#1B1B1B]/10 text-[#1B1B1B]")}><Award size={12} aria-hidden /> Rewards & Coin Ledger</span>
        <h1 id="rewards-title" className="mt-2.5 font-halenoir text-[15px] font-bold text-[#4A3500]">Your coin balance</h1>
        <p className="mt-1 flex items-center gap-3" aria-live="polite">
          {balanceText == null ? (
            isLoading ? <span className="inline-block h-10 w-36 rounded-lg bg-[#1B1B1B]/10" aria-label="Loading balance" />
              : <span className="text-[16px] font-semibold text-[#1B1B1B]">Balance unavailable right now</span>
          ) : (
            <>
              <GoldCoin size="lg" />
              <span className="font-halenoir text-[44px] font-extrabold leading-none tabular-nums">{balanceText.toLocaleString("en-IN")}</span>
              <span className="text-[15px] font-semibold text-[#4A3500]">coins</span>
            </>
          )}
        </p>
      </HeroBanner>

      {/* Achievement Milestone Badges */}
      <section aria-labelledby="practice-milestones-title" className="mt-8">
        <SectionHeader
          id="practice-milestones-title"
          title="Achievement Badges"
          count={achReady ? `${achData.badges.filter((b) => b.unlocked).length}/${achData.badges.length}` : undefined}
          dot="#168B59"
        />
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          {achReady ? (
            <BadgeShowcase uniqueCorrectCount={achData.unique_correct_count} badges={achData.badges} />
          ) : (
            <div role="status" className="space-y-4" data-testid="badges-loading">
              <span className="sr-only">Loading badges…</span>
              <Skeleton className="h-10 w-2/3" />
              <Skeleton className="h-16" />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36" />)}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Daily Streak & Practice Calendar */}
      <section aria-labelledby="streak-calendar-title" className="mt-8">
        <SectionHeader id="streak-calendar-title" title="Daily Streak Calendar" dot="#EA580C" />
        <StreakCard
          data={streakData}
          loading={streakCal.isPending}
          error={streakCal.isError && !streakCal.data}
          onRetry={() => streakCal.refetch()}
          showCalendar
          compactCalendar={false}
        />
      </section>

      {/* Contest Milestones */}
      <section aria-labelledby="milestones-title" className="mt-8">
        <SectionHeader id="milestones-title" title="Contest milestones" count={pastMissing ? undefined : `${ms.filter((m) => m.reached).length}/${ms.length}`} dot="#E5A526" />
        {pastMissing ? (
          <EmptyState icon={<Medal size={24} aria-hidden />} title="Contest milestones will appear here" body="They're computed from your completed contest results." />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {ms.map((m) => {
              const Icon = MEDAL_ICON[m.id as keyof typeof MEDAL_ICON] ?? Medal;
              return (
                <li key={m.id} className="list-none">
                  <article className={cn("flex h-full items-start gap-3 rounded-xl border p-4", m.reached ? "border-[#F2D9A2] bg-[#FFFBF0]" : "border-[#E5E7EB] bg-white")}>
                    <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full", m.reached ? "bg-[#E5A526] text-[#1B1B1B]" : "bg-[#F1F2F4] text-[#9CA3AF]")}>
                      {m.reached ? <Icon size={20} aria-hidden /> : <Lock size={18} aria-hidden />}
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-halenoir text-[14.5px] font-bold text-[#1B1B1B]">{m.title}</h3>
                      <p className="mt-0.5 text-[12.5px] text-[#5D6570]">{m.detail}</p>
                      <p className={cn("mt-1 text-[11.5px] font-semibold", m.reached ? "text-[#7A5200]" : "text-[#5D6570]")}>{m.reached ? "Reached" : "Not yet"}</p>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
        {!pastMissing && <p className="mt-2 text-[12px] text-[#5D6570]">Based on your latest contest results{past.data?.pages[0]?.nextCursor ? " (last 20)" : ""}.</p>}
      </section>

      {/* Itemized Coin History */}
      <section aria-labelledby="history-title" className="mt-8">
        <SectionHeader id="history-title" title="Coin history" dot="#14243A" />
        {history.isPending ? (
          <ul aria-hidden className="space-y-2">{[0, 1, 2].map((i) => <li key={i} className="h-14 list-none rounded-xl border border-[#E5E7EB] bg-white" />)}</ul>
        ) : history.isError ? (
          <ErrorState message="Your coin history couldn't load." onRetry={() => history.refetch()} />
        ) : txs.length === 0 ? (
          <EmptyState icon={<History size={24} aria-hidden />} title="No coin activity yet"
            body="Solve verifiable questions in Practice (+1 coin each) and every coin event will appear here with its timestamp."
            action={isStudent ? <Link to="/practice" className={BTN_SECONDARY_MD}>Go to Practice</Link> : undefined} />
        ) : (
          <>
            <ol className="divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
              {txs.map((t) => {
                const out = t.type === "spend" || t.type === "redeem" || t.amount < 0;
                const ev = normalizeEventType(t.eventType, t.type, t.amount);
                const evMeta = COIN_EVENT_LABEL[ev];
                return (
                  <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                    <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", out ? "bg-[#FBEBED] text-[#A92532]" : "bg-[#FEFCE8] text-[#854D0E]")}>
                      {out ? <Gift size={16} aria-hidden /> : <GoldCoin size="sm" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-[13.5px] font-semibold text-[#1B1B1B]">{t.description || (out ? "Coins spent" : "Coins added")}</p>
                        <span className={cn("rounded px-1.5 py-0.5 text-[10.5px] font-semibold", evMeta.tone)}>
                          {evMeta.badge}
                        </span>
                      </div>
                      <p className="text-[12px] text-[#5D6570]">{when(t.createdAt)}</p>
                    </div>
                    <span className={cn("shrink-0 font-halenoir text-[15px] font-extrabold tabular-nums", out ? "text-[#A92532]" : "text-[#0E6B43]")}>
                      {out ? "−" : "+"}{Math.abs(t.amount).toLocaleString("en-IN")}
                    </span>
                  </li>
                );
              })}
            </ol>
            {history.hasNextPage && (
              <button type="button" onClick={() => history.fetchNextPage()} disabled={history.isFetchingNextPage} className={cn(BTN_SECONDARY_MD, "mt-3 disabled:opacity-60")}>
                {history.isFetchingNextPage ? "Loading…" : "Show older"}
              </button>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="store-title" className="mt-8">
        <SectionHeader id="store-title" title="Rewards store" dot="#A92532" />
        <RewardStore />
      </section>

      {/* Transparent Coin Earning Rules */}
      <section aria-labelledby="earn-title" className="mt-8">
        <SectionHeader id="earn-title" title="How coins work" dot="#168B59" />
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-[#CFE8DA] bg-[#F3FAF6] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-halenoir text-[15px] font-extrabold text-[#1B1B1B]">{COIN_RULES.PRACTICE_CORRECT.label}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#168B59] px-2.5 py-0.5 text-[11.5px] font-bold text-white">
                +{COIN_RULES.PRACTICE_CORRECT.coins} coin · Active
              </span>
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#5D6570]">{COIN_RULES.PRACTICE_CORRECT.summary}</p>
            <ul className="mt-2.5 space-y-1 text-[12px] text-[#5D6570]">
              {PRACTICE_NON_REWARD_RULES.map((rule) => (
                <li key={rule.label}>• <b className="text-[#1B1B1B]">{rule.label}:</b> {rule.note}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-halenoir text-[15px] font-extrabold text-[#1B1B1B]">{COIN_RULES.CONTEST_CORRECT.label}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F1F2F4] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#5D6570]">
                <Clock size={12} aria-hidden /> +{COIN_RULES.CONTEST_CORRECT.coins} planned · Coming soon
              </span>
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#5D6570]">{COIN_RULES.CONTEST_CORRECT.summary}</p>
            <Link to="/contests" className={cn("mt-3 inline-flex h-9 items-center text-[13px] font-semibold text-[#A92532] hover:underline", FOCUS_RING)}>
              Browse contests
            </Link>
          </div>
        </div>
      </section>
    </StudentLayout>
  );
}
