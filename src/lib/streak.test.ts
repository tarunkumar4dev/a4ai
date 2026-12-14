import { describe, expect, it } from "vitest";
import { buildMonthGrid, getStreakState, intensityLevel, shiftYearMonth } from "./streak";

describe("streak & calendar helpers", () => {
  it("computes contribution intensity levels 0..4", () => {
    expect(intensityLevel(0)).toBe(0);
    expect(intensityLevel(1)).toBe(1);
    expect(intensityLevel(3)).toBe(2);
    expect(intensityLevel(6)).toBe(3);
    expect(intensityLevel(7)).toBe(4);
  });

  it("shifts year-month across year boundaries and builds accurate month grid", () => {
    expect(shiftYearMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 });
    expect(shiftYearMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });

    const cells = buildMonthGrid(
      2026,
      10,
      [
        { date: "2026-11-10", count: 2, coins: 2 },
        { date: "2026-11-28", count: 8, coins: 5 },
      ],
      "2026-11-28",
    );
    expect(cells.length % 7).toBe(0);
    const nov10 = cells.find((c) => c.date === "2026-11-10");
    expect(nov10).toMatchObject({ isCurrentMonth: true, count: 2, coins: 2, level: 2, isToday: false });
    const nov28 = cells.find((c) => c.date === "2026-11-28");
    expect(nov28).toMatchObject({ isCurrentMonth: true, count: 8, level: 4, isToday: true, isFuture: false });
    const nov29 = cells.find((c) => c.date === "2026-11-29");
    expect(nov29?.isFuture).toBe(true);
  });

  it("returns clean non-shaming states for new, active, pending, and broken streaks", () => {
    const base = {
      current_streak: 0,
      longest_streak: 0,
      total_active_days: 0,
      today_completed: false,
      last_active_date: null,
      previous_active_day: null,
      today: "2026-11-28",
      timezone: "Asia/Kolkata",
      days: [],
    };
    expect(getStreakState(base).kind).toBe("new_user");
    expect(getStreakState({ ...base, current_streak: 3, longest_streak: 5, total_active_days: 8, today_completed: true }).kind).toBe(
      "active_today",
    );
    expect(getStreakState({ ...base, current_streak: 3, longest_streak: 5, total_active_days: 8, today_completed: false }).kind).toBe(
      "pending_today",
    );
    expect(getStreakState({ ...base, current_streak: 0, longest_streak: 5, total_active_days: 8, today_completed: false }).kind).toBe(
      "broken_with_history",
    );
  });
});
