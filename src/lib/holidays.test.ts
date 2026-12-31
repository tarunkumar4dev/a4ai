import { describe, expect, it } from "vitest";
import { HOLIDAYS, holidaysInMonth, nextPublicHolidays, visibleHolidays } from "./holidays";

describe("Indian holidays data", () => {
  it("is in date order and has the fixed national holidays", () => {
    const dates = HOLIDAYS.map((h) => h.date);
    expect(dates).toEqual([...dates].sort());
    for (const year of [2026, 2027, 2028]) {
      for (const [day, name] of [["01-26", "Republic Day"], ["08-15", "Independence Day"], ["10-02", "Mahatma Gandhi Jayanti"]]) {
        expect(HOLIDAYS.find((h) => h.date === `${year}-${day}` && h.name === name)?.isPublic).toBe(true);
      }
    }
  });
  it("filters public holidays and observances separately", () => {
    expect(visibleHolidays({ publicHolidays: true, observances: false }).every((h) => h.isPublic)).toBe(true);
    expect(visibleHolidays({ publicHolidays: false, observances: true }).every((h) => !h.isPublic)).toBe(true);
    expect(visibleHolidays({ publicHolidays: false, observances: false })).toEqual([]);
  });
  it("gives the next public holidays, today included", () => {
    expect(nextPublicHolidays("2027-01-26", 2).map((h) => h.name)[0]).toBe("Republic Day");
    expect(nextPublicHolidays("2027-01-27", 1)[0].date > "2027-01-27").toBe(true);
  });
});

describe("holidaysInMonth", () => {
  it("gives the month's holidays, Christmas on 25 Dec 2026 included", () => {
    const dec = holidaysInMonth("2026-12-31");
    expect(dec.some((h) => h.date === "2026-12-25" && h.name === "Christmas" && h.isPublic)).toBe(true);
    expect(dec.every((h) => h.date.startsWith("2026-12"))).toBe(true);
  });
});
