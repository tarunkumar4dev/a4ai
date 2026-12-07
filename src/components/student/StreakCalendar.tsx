import { useEffect, useMemo, useState } from "react";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";
import {
  CalendarCell,
  StreakCalendarData,
  buildMonthGrid,
  formatMonthTitle,
  parseIsoYearMonth,
  shiftYearMonth,
} from "@/lib/streak";
import { GoldCoin } from "@/components/student/GoldCoin";
import { S } from "@/components/student/ui";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const LEVEL_STYLES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-slate-100 text-slate-600 border-slate-200/80 hover:border-slate-300",
  1: "bg-emerald-100 text-emerald-900 border-emerald-300 hover:border-emerald-400",
  2: "bg-emerald-300/80 text-emerald-950 border-emerald-400 hover:border-emerald-500",
  3: "bg-emerald-500 text-white border-emerald-600 hover:border-emerald-700",
  4: "bg-emerald-700 text-white border-emerald-800 hover:border-emerald-900",
};

interface StreakCalendarProps {
  data: StreakCalendarData;
  compact?: boolean;
  className?: string;
}

export function StreakCalendar({ data, compact = false, className }: StreakCalendarProps) {
  const todayYm = useMemo(() => parseIsoYearMonth(data.today), [data.today]);
  const [viewYm, setViewYm] = useState(todayYm);
  const [selectedDate, setSelectedDate] = useState<string>(data.today);

  const todayYear = todayYm.year;
  const todayMonth = todayYm.month;
  useEffect(() => {
    setViewYm({ year: todayYear, month: todayMonth });
  }, [todayYear, todayMonth]);

  const cells = useMemo(
    () => buildMonthGrid(viewYm.year, viewYm.month, data.days, data.today),
    [viewYm.year, viewYm.month, data.days, data.today],
  );

  const monthStats = useMemo(() => {
    let activeDays = 0;
    let totalSolved = 0;
    for (const c of cells) {
      if (c.isCurrentMonth && c.count > 0) {
        activeDays += 1;
        totalSolved += c.count;
      }
    }
    return { activeDays, totalSolved };
  }, [cells]);

  const selectedCell: CalendarCell | undefined = useMemo(
    () => cells.find((c) => c.date === selectedDate) ?? cells.find((c) => c.isToday) ?? cells.find((c) => c.isCurrentMonth),
    [cells, selectedDate],
  );

  const isViewingCurrentMonth = viewYm.year === todayYm.year && viewYm.month === todayYm.month;
  const oldestAllowedYm = useMemo(() => shiftYearMonth(todayYm.year, todayYm.month, -11), [todayYm]);
  const isAtOldestMonth =
    viewYm.year < oldestAllowedYm.year ||
    (viewYm.year === oldestAllowedYm.year && viewYm.month <= oldestAllowedYm.month);

  return (
    <div
      className={cn("rounded-xl border bg-white p-4", className)}
      style={{ borderColor: S.line }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: S.line }}>
        <div className="flex items-center gap-2">
          <CalendarIcon className="h-4 w-4" style={{ color: S.navy }} />
          <div>
            <h3 className="text-sm font-semibold" style={{ color: S.ink }}>
              {formatMonthTitle(viewYm.year, viewYm.month)}
            </h3>
            <p className="text-[11px]" style={{ color: S.muted }}>
              {monthStats.activeDays} active day{monthStats.activeDays === 1 ? "" : "s"} ·{" "}
              {monthStats.totalSolved} verified solve{monthStats.totalSolved === 1 ? "" : "s"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {!isViewingCurrentMonth ? (
            <button
              type="button"
              onClick={() => {
                setViewYm(todayYm);
                setSelectedDate(data.today);
              }}
              className="rounded-lg border px-2 py-1 text-[11px] font-medium hover:bg-slate-50"
              style={{ borderColor: S.line, color: S.ink }}
            >
              Today
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Previous month"
            disabled={isAtOldestMonth}
            onClick={() => setViewYm((prev) => shiftYearMonth(prev.year, prev.month, -1))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border bg-white hover:bg-slate-50 disabled:opacity-40"
            style={{ borderColor: S.line, color: S.ink }}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Next month"
            disabled={isViewingCurrentMonth}
            onClick={() => setViewYm((prev) => shiftYearMonth(prev.year, prev.month, 1))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border bg-white hover:bg-slate-50 disabled:opacity-40"
            style={{ borderColor: S.line, color: S.ink }}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Day labels */}
      <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[11px] font-medium" style={{ color: S.muted }}>
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-1">
            {compact ? d.slice(0, 1) : d}
          </div>
        ))}
      </div>

      {/* Calendar grid */}
      <div className="mt-1 grid grid-cols-7 gap-1.5" role="grid" aria-label="Verified daily practice calendar">
        {cells.map((cell) => {
          const isSelected = selectedCell?.date === cell.date;
          const levelStyle = cell.isFuture || !cell.isCurrentMonth ? "bg-transparent text-slate-300 border-transparent" : LEVEL_STYLES[cell.level];
          return (
            <button
              key={cell.date}
              type="button"
              disabled={cell.isFuture || !cell.isCurrentMonth}
              onClick={() => setSelectedDate(cell.date)}
              aria-label={`${cell.date}: ${cell.count} verified solve${cell.count === 1 ? "" : "s"}`}
              aria-current={cell.isToday ? "date" : undefined}
              className={cn(
                "relative flex items-center justify-center rounded-lg border text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900",
                compact ? "h-8" : "h-9 sm:h-10",
                levelStyle,
                cell.isToday && cell.isCurrentMonth && !isSelected && "ring-2 ring-slate-900/70 ring-offset-1",
                isSelected && cell.isCurrentMonth && "ring-2 ring-[#B91C1C] ring-offset-1",
                (cell.isFuture || !cell.isCurrentMonth) && "cursor-default",
              )}
            >
              <span>{cell.dayOfMonth}</span>
              {cell.count > 0 && cell.isCurrentMonth ? (
                <span className="sr-only">{cell.count} solved</span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Selected-day detail & intensity legend */}
      <div
        className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs"
        style={{ borderColor: S.line }}
      >
        <div className="flex items-center gap-2" style={{ color: S.ink }}>
          {selectedCell && selectedCell.isCurrentMonth ? (
            selectedCell.count > 0 ? (
              <>
                <span className="font-semibold">{selectedCell.date}</span>
                <span style={{ color: S.emeraldDark }}>
                  {selectedCell.count} verified solve{selectedCell.count === 1 ? "" : "s"}
                </span>
                {selectedCell.coins > 0 ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-[#854D0E]">
                    · <GoldCoin size="xs" /> +{selectedCell.coins}
                  </span>
                ) : null}
              </>
            ) : (
              <span>
                <strong>{selectedCell.date}</strong> · No verified solves recorded
              </span>
            )
          ) : (
            <span style={{ color: S.muted }}>Select any past date to inspect activity</span>
          )}
        </div>

        <div className="flex items-center gap-1 text-[11px]" style={{ color: S.muted }}>
          <span>Less</span>
          {([0, 1, 2, 3, 4] as const).map((lvl) => (
            <span
              key={lvl}
              className={cn("inline-block h-3 w-3 rounded border", LEVEL_STYLES[lvl].split(" ")[0], LEVEL_STYLES[lvl].split(" ")[2])}
            />
          ))}
          <span>More</span>
        </div>
      </div>
    </div>
  );
}
