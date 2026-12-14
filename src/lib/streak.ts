export interface StreakDayActivity {
  date: string;
  count: number;
  coins: number;
}

export interface StreakCalendarData {
  current_streak: number;
  longest_streak: number;
  total_active_days: number;
  today_completed: boolean;
  last_active_date: string | null;
  previous_active_day: string | null;
  today: string;
  timezone: string;
  days: StreakDayActivity[];
}

export interface CalendarCell {
  date: string;
  dayOfMonth: number;
  isCurrentMonth: boolean;
  isFuture: boolean;
  isToday: boolean;
  count: number;
  coins: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export type StreakStatusKind = "new_user" | "active_today" | "pending_today" | "broken_with_history";

export function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}

export function formatIsoDateInTz(d: Date, tz?: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz || getBrowserTimeZone(),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  } catch {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
}

export function intensityLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

export function parseIsoYearMonth(isoDate: string): { year: number; month: number } {
  const m = isoDate.match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!m) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  }
  return { year: Number(m[1]), month: Number(m[2]) - 1 };
}

export function shiftYearMonth(
  year: number,
  monthZeroIndexed: number,
  deltaMonths: number,
): { year: number; month: number } {
  const d = new Date(Date.UTC(year, monthZeroIndexed + deltaMonths, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
}

export function formatMonthTitle(year: number, monthZeroIndexed: number): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, monthZeroIndexed, 1)));
}

/** Builds a Sun-Sat padded calendar grid for interactive month review. */
export function buildMonthGrid(
  year: number,
  monthZeroIndexed: number,
  days: StreakDayActivity[],
  todayIso: string,
): CalendarCell[] {
  const map = new Map<string, StreakDayActivity>();
  for (const d of days) map.set(d.date, d);

  const firstDay = new Date(Date.UTC(year, monthZeroIndexed, 1));
  const startDow = firstDay.getUTCDay(); // 0=Sun..6=Sat
  const daysInMonth = new Date(Date.UTC(year, monthZeroIndexed + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const cellDate = new Date(Date.UTC(year, monthZeroIndexed, 1 - startDow + i));
    const cy = cellDate.getUTCFullYear();
    const cm = cellDate.getUTCMonth();
    const cd = cellDate.getUTCDate();
    const dateStr = `${cy}-${String(cm + 1).padStart(2, "0")}-${String(cd).padStart(2, "0")}`;
    const act = map.get(dateStr);
    const count = act?.count ?? 0;

    cells.push({
      date: dateStr,
      dayOfMonth: cd,
      isCurrentMonth: cm === monthZeroIndexed && cy === year,
      isFuture: dateStr > todayIso,
      isToday: dateStr === todayIso,
      count,
      coins: act?.coins ?? 0,
      level: intensityLevel(count),
    });
  }

  return cells;
}

export function getStreakState(data: StreakCalendarData): {
  kind: StreakStatusKind;
  headline: string;
  detail: string;
} {
  if (data.total_active_days === 0) {
    return {
      kind: "new_user",
      headline: "Start your daily study streak",
      detail: "Solve 1 verified NCERT question correctly today to light up Day 1.",
    };
  }
  if (data.today_completed) {
    return {
      kind: "active_today",
      headline:
        data.current_streak === 1
          ? "1 day streak active today"
          : `${data.current_streak} day streak going strong`,
      detail: "Today's verified practice goal is complete. Keep building your mastery.",
    };
  }
  if (data.current_streak > 0) {
    return {
      kind: "pending_today",
      headline: `${data.current_streak} day streak ready to extend`,
      detail: "Solve 1 verified question correctly today to continue your streak.",
    };
  }
  return {
    kind: "broken_with_history",
    headline: "Start a fresh streak today",
    detail: `You've practiced across ${data.total_active_days} day${data.total_active_days === 1 ? "" : "s"} (best: ${data.longest_streak} day${data.longest_streak === 1 ? "" : "s"}). Solve 1 verified question today to begin again.`,
  };
}
