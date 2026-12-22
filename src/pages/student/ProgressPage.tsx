// /progress — dedicated student progress & 365-day contribution heatmap view.
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Flame, Target, TrendingUp } from "lucide-react";
import { ActivityHeatmap } from "@/components/student/ActivityHeatmap";
import { BadgeShowcase } from "@/components/student/AchievementBadge";
import { EmptyState, PageHeader, SectionHeader, StatTile, StudentLayout, useStudentShell } from "@/components/student/Parts";
import { SubjectTile } from "@/components/student/subjectStyle";
import { BTN_PRIMARY_MD } from "@/components/student/ui";
import { buildAchievementsFromCount } from "@/lib/achievements";
import { useAchievements, useServerPracticeSummary, useStreakCalendar } from "@/lib/practiceApi";
import { formatIsoDateInTz, getBrowserTimeZone, type StreakCalendarData } from "@/lib/streak";

export default function ProgressPage() {
  const { uid } = useStudentShell();
  const summary = useServerPracticeSummary(uid);
  const streakCal = useStreakCalendar(uid, 365);
  const achievements = useAchievements(uid);
  const tz = getBrowserTimeZone();

  const sv = summary.data ?? null;
  const effectiveStreak: StreakCalendarData | null = useMemo(() => {
    if (streakCal.data) return streakCal.data;
    if (streakCal.isPending || streakCal.isError) return null;
    return {
      current_streak: 0,
      longest_streak: 0,
      total_active_days: 0,
      today_completed: false,
      last_active_date: null,
      previous_active_day: null,
      today: formatIsoDateInTz(new Date(), tz),
      timezone: tz,
      days: [],
    };
  }, [streakCal.data, streakCal.isPending, streakCal.isError, tz]);

  const achData = achievements.data ?? buildAchievementsFromCount(sv?.solvedTotal ?? 0);

  return (
    <StudentLayout title="Progress">
      <PageHeader
        title="Your Progress"
        subtitle="Verified practice activity, daily consistency, streaks, and subject mastery."
        right={(
          <Link to="/practice" className={BTN_PRIMARY_MD}>
            Practice now <ArrowRight size={14} aria-hidden />
          </Link>
        )}
      />

      <section aria-label="Progress overview" className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Total attempted" value={sv ? sv.attemptedTotal.toLocaleString("en-IN") : null} accent="#111111" />
        <StatTile label="Verified correct" value={sv ? sv.correctTotal.toLocaleString("en-IN") : null} accent="#047857" />
        <StatTile label="Accuracy" value={sv?.accuracy != null ? `${sv.accuracy}%` : null} accent="#6019C5" />
        <StatTile label="Active days" value={effectiveStreak ? effectiveStreak.total_active_days : null} accent="#D93F4D"
          hint={effectiveStreak ? `${effectiveStreak.current_streak}d current streak` : undefined} />
      </section>

      <div className="mt-7">
        <ActivityHeatmap
          data={effectiveStreak}
          days={365}
          attemptedTotal={sv?.attemptedTotal ?? null}
          correctTotal={sv?.correctTotal ?? null}
          accuracy={sv?.accuracy ?? null}
        />
      </div>

      <section aria-labelledby="progress-subjects-title" className="mt-8">
        <SectionHeader id="progress-subjects-title" title="Subject breakdown" dot="#047857" />
        {sv && sv.bySubject.length > 0 ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {sv.bySubject.map((sub) => {
              const pct = sub.attempted > 0 ? Math.round((sub.solved / sub.attempted) * 100) : 0;
              return (
                <li key={sub.subject} className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                  <div className="flex items-center gap-3">
                    <SubjectTile subject={sub.subject} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-halenoir text-[15px] font-bold text-[#1B1B1B]">{sub.subject}</p>
                      <p className="text-[12.5px] tabular-nums text-[#5D6570]">
                        {sub.solved} correct · {sub.attempted} attempted
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F6F1] px-2.5 py-0.5 text-[12px] font-bold tabular-nums text-[#047857]">
                      <TrendingUp size={12} aria-hidden /> {pct}%
                    </span>
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#F1F3F5]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                    <div className="h-full rounded-full bg-[#047857]" style={{ width: `${Math.min(100, pct)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            icon={<Target size={24} aria-hidden />}
            title="No verified subject stats yet"
            body="Solve practice questions to track your subject-wise accuracy and progress over time."
            action={<Link to="/practice" className={BTN_PRIMARY_MD}>Start practising</Link>}
          />
        )}
      </section>

      <section aria-labelledby="progress-badges-title" className="mt-8">
        <SectionHeader id="progress-badges-title" title="Milestone badges" dot="#D93F4D"
          action={<Link to="/rewards" className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#D93F4D] hover:underline"><Flame size={14} aria-hidden /> Rewards & coins</Link>}
        />
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <BadgeShowcase uniqueCorrectCount={achData.unique_correct_count} badges={achData.badges} />
        </div>
      </section>
    </StudentLayout>
  );
}
