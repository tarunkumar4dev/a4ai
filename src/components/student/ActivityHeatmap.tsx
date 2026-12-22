// LeetCode-style 365-day daily practice contribution heatmap (real server data only).
// Uses crisp a4ai LandingPage palette tokens + accessible hover/tap day details.
import { useMemo, useState } from "react";
import { CalendarDays, Flame, Trophy } from "lucide-react";
import type { StreakCalendarData } from "@/lib/streak";
import { FOCUS_RING } from "@/components/student/ui";
import { cn } from "@/lib/utils";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];

interface DayCell {
  iso: string;
  count: number;
  coins: number;
  inWindow: boolean;
  isFuture: boolean;
  month: number;
  dayNum: number;
}

function parseIsoUtc(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function formatIsoUtc(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function intensityClass(count: number, inWindow: boolean, isFuture: boolean): string {
  if (!inWindow || isFuture) return "bg-transparent border-transparent pointer-events-none";
  if (count <= 0) return "bg-[#F1F3F5] border-[#E5E7EB]";
  if (count <= 2) return "bg-[#D1FAE5] border-[#A7F3D0]";
  if (count <= 5) return "bg-[#6EE7B7] border-[#34D399]";
  if (count <= 9) return "bg-[#10B981] border-[#059669]";
  return "bg-[#047857] border-[#065F46]";
}

export function ActivityHeatmap({
  data,
  days = 365,
  attemptedTotal,
  correctTotal,
  accuracy,
}: {
  data: StreakCalendarData | null;
  days?: number;
  attemptedTotal?: number | null;
  correctTotal?: number | null;
  accuracy?: number | null;
}) {
  const [selected, setSelected] = useState<DayCell | null>(null);

  const { weeks, monthLabels, activeDaysCount, windowSolved } = useMemo(() => {
    const todayIso = data?.today || formatIsoUtc(new Date());
    const today = parseIsoUtc(todayIso);
    const lookup = new Map<string, { count: number; coins: number }>();
    let solved = 0;
    for (const d of data?.days ?? []) {
      lookup.set(d.date, { count: d.count, coins: d.coins });
      solved += d.count;
    }

    const windowStart = new Date(today.getTime());
    windowStart.setUTCDate(windowStart.getUTCDate() - (days - 1));

    // Align grid start to Sunday so rows represent Sun..Sat cleanly.
    const gridStart = new Date(windowStart.getTime());
    gridStart.setUTCDate(gridStart.getUTCDate() - gridStart.getUTCDay());

    const gridEnd = new Date(today.getTime());
    gridEnd.setUTCDate(gridEnd.getUTCDate() + (6 - gridEnd.getUTCDay()));

    const outWeeks: DayCell[][] = [];
    const labels: Array<{ col: number; label: string }> = [];
    let lastMonth = -1;
    let activeDays = 0;

    const cursor = new Date(gridStart.getTime());
    let col = 0;
    while (cursor <= gridEnd) {
      const week: DayCell[] = [];
      let labelForCol: string | null = null;
      for (let row = 0; row < 7; row += 1) {
        const iso = formatIsoUtc(cursor);
        const inWindow = cursor >= windowStart && cursor <= today;
        const isFuture = cursor > today;
        const entry = lookup.get(iso);
        const count = inWindow ? (entry?.count ?? 0) : 0;
        const coins = inWindow ? (entry?.coins ?? 0) : 0;
        if (inWindow && count > 0) activeDays += 1;
        const m = cursor.getUTCMonth();
        if (inWindow && cursor.getUTCDate() <= 7 && m !== lastMonth && labelForCol === null) {
          labelForCol = MONTHS[m];
          lastMonth = m;
        }
        week.push({ iso, count, coins, inWindow, isFuture, month: m, dayNum: cursor.getUTCDate() });
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
      if (labelForCol) labels.push({ col, label: labelForCol });
      outWeeks.push(week);
      col += 1;
    }

    return { weeks: outWeeks, monthLabels: labels, activeDaysCount: activeDays, windowSolved: solved };
  }, [data, days]);

  const currentStreak = data?.current_streak ?? 0;
  const longestStreak = data?.longest_streak ?? 0;
  const totalActive = data?.total_active_days ?? activeDaysCount;

  return (
    <section
      aria-labelledby="heatmap-heading"
      className="rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-5"
      data-testid="activity-heatmap"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="heatmap-heading" className="flex items-center gap-2 font-halenoir text-[16px] font-bold text-[#1B1B1B]">
            <CalendarDays size={17} aria-hidden className="text-[#047857]" />
            {days}-day practice activity
          </h2>
          <p className="mt-0.5 text-[12.5px] text-[#5D6570]">
            {windowSolved.toLocaleString("en-IN")} verified solve{windowSolved === 1 ? "" : "s"} in the last {days} days
            {data?.timezone ? ` · ${data.timezone}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF1EC] px-2.5 py-1 font-semibold text-[#A92532]">
            <Flame size={13} aria-hidden /> {currentStreak}d current
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F6F1] px-2.5 py-1 font-semibold text-[#047857]">
            <Trophy size={13} aria-hidden /> {longestStreak}d best
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#F7F8FA] px-2.5 py-1 font-semibold text-[#1B1B1B]">
            {totalActive} active days
          </span>
        </div>
      </div>

      {(attemptedTotal != null || correctTotal != null || accuracy != null) && (
        <dl className="mt-4 grid grid-cols-3 gap-2 text-center sm:max-w-md">
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#5D6570]">Attempted</dt>
            <dd className="font-halenoir text-[17px] font-extrabold tabular-nums text-[#1B1B1B]">
              {attemptedTotal != null ? attemptedTotal.toLocaleString("en-IN") : "—"}
            </dd>
          </div>
          <div className="rounded-lg border border-[#E5E7EB] bg-[#E8F6F1] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#047857]">Correct</dt>
            <dd className="font-halenoir text-[17px] font-extrabold tabular-nums text-[#047857]">
              {correctTotal != null ? correctTotal.toLocaleString("en-IN") : "—"}
            </dd>
          </div>
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#5D6570]">Accuracy</dt>
            <dd className="font-halenoir text-[17px] font-extrabold tabular-nums text-[#1B1B1B]">
              {accuracy != null ? `${accuracy}%` : "—"}
            </dd>
          </div>
        </dl>
      )}

      <div className="mt-4 overflow-x-auto pb-2 [scrollbar-width:thin]">
        <div className="inline-block min-w-max">
          {/* Month headers */}
          <div className="mb-1 flex pl-7 text-[11px] font-medium text-[#5D6570]">
            {weeks.map((_, wi) => {
              const found = monthLabels.find((m) => m.col === wi);
              return (
                <div key={wi} className="w-[15px] shrink-0 overflow-visible whitespace-nowrap">
                  {found ? found.label : ""}
                </div>
              );
            })}
          </div>
          {/* Grid */}
          <div className="flex gap-1">
            <div className="flex w-6 shrink-0 flex-col justify-between py-0.5 text-[10px] font-medium text-[#5D6570]">
              {DAY_LABELS.map((lbl, idx) => (
                <span key={idx} className="h-[11px] leading-[11px]">{lbl}</span>
              ))}
            </div>
            <div className="flex gap-[4px]" role="grid" aria-label={`${days}-day practice contribution heatmap`}>
              {weeks.map((week, wi) => (
                <div key={wi} className="flex flex-col gap-[4px]" role="row">
                  {week.map((cell) => {
                    const label = `${cell.iso}: ${cell.count} solved${cell.coins > 0 ? `, +${cell.coins} coins` : ""}`;
                    const isSelected = selected?.iso === cell.iso;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={!cell.inWindow || cell.isFuture}
                        aria-label={label}
                        title={label}
                        onMouseEnter={() => cell.inWindow && setSelected(cell)}
                        onFocus={() => cell.inWindow && setSelected(cell)}
                        onClick={() => cell.inWindow && setSelected(cell)}
                        className={cn(
                          "h-[11px] w-[11px] rounded-[2.5px] border transition-colors",
                          intensityClass(cell.count, cell.inWindow, cell.isFuture),
                          isSelected && "ring-2 ring-[#1B1B1B] ring-offset-1",
                          FOCUS_RING,
                        )}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Selected day readout + Legend */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-3 text-[12px] text-[#5D6570]">
        <p className="min-h-[18px] tabular-nums" aria-live="polite">
          {selected ? (
            <>
              <span className="font-semibold text-[#1B1B1B]">
                {parseIsoUtc(selected.iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
              </span>
              {" · "}
              {selected.count} solved{selected.coins > 0 ? ` · +${selected.coins} coin${selected.coins === 1 ? "" : "s"}` : ""}
            </>
          ) : (
            "Hover or tap a square to inspect daily practice."
          )}
        </p>
        <div className="flex items-center gap-1.5">
          <span>Less</span>
          {[0, 1, 3, 6, 10].map((lvl) => (
            <span
              key={lvl}
              aria-hidden
              className={cn("h-[11px] w-[11px] rounded-[2.5px] border", intensityClass(lvl, true, false))}
            />
          ))}
          <span>More</span>
        </div>
      </div>
    </section>
  );
}
