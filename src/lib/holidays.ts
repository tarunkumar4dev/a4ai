// src/lib/holidays.ts — Indian holidays shown on the teacher calendar. Information only: nothing is switched off.
// Data: src/data/indianHolidays.json (scripts/update-holidays.mjs).
import rows from "@/data/indianHolidays.json";

export interface Holiday {
  /** YYYY-MM-DD */
  date: string;
  name: string;
  /** false = festival / observance */
  isPublic: boolean;
}

export const HOLIDAYS: Holiday[] = (rows as [string, string, number][])
  .map(([date, name, pub]) => ({ date, name, isPublic: pub === 1 }));

export interface HolidayFilter { publicHolidays: boolean; observances: boolean }

export const visibleHolidays = (show: HolidayFilter, all: Holiday[] = HOLIDAYS) =>
  all.filter((h) => (h.isPublic ? show.publicHolidays : show.observances));

/** The next public holidays from `today` (YYYY-MM-DD, today included). */
export const nextPublicHolidays = (today: string, count: number, all: Holiday[] = HOLIDAYS) =>
  all.filter((h) => h.isPublic && h.date >= today).slice(0, count);

const KEY = "a4ai_calendar_holidays";

export function loadHolidayFilter(): HolidayFilter {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    if (saved && typeof saved === "object") {
      return { publicHolidays: saved.publicHolidays !== false, observances: saved.observances !== false };
    }
  } catch { /* private mode / bad value: show both */ }
  return { publicHolidays: true, observances: true };
}

export function saveHolidayFilter(show: HolidayFilter) {
  try { localStorage.setItem(KEY, JSON.stringify(show)); } catch { /* not remembered */ }
}

/** Every holiday (public and festival) in the month of `date` (YYYY-MM-DD), in date order. */
export const holidaysInMonth = (date: string, all: Holiday[] = HOLIDAYS) =>
  all.filter((h) => h.date.slice(0, 7) === date.slice(0, 7));
