import { describe, expect, it } from "vitest";
import { STUDENT_QUOTES, TEACHER_QUOTES, istDayNumber, msUntilIstMidnight, quoteOfDay, studentQuoteOfDay, teacherQuoteOfDay } from "./dailyQuotes";
import { dayPart, greetingLine, greetingName } from "./greeting";

// a moment given in India time (UTC+5:30)
const ist = (y: number, mo: number, d: number, h: number, mi: number) => Date.UTC(y, mo - 1, d, h, mi) - 5.5 * 3600_000;

describe("daily quotes", () => {
  it("40 teacher lines, 35 student lines, no duplicates, no teacher line in the student list", () => {
    expect(TEACHER_QUOTES).toHaveLength(40);
    expect(STUDENT_QUOTES).toHaveLength(35);
    expect(new Set(TEACHER_QUOTES).size).toBe(40);
    expect(new Set(STUDENT_QUOTES).size).toBe(35);
    for (const q of TEACHER_QUOTES) expect(STUDENT_QUOTES).not.toContain(q);
  });

  it("same quote at 00:01 and 23:59 IST, a new one after midnight", () => {
    const a = teacherQuoteOfDay(ist(2026, 12, 24, 0, 1));
    const b = teacherQuoteOfDay(ist(2026, 12, 24, 23, 59));
    const c = teacherQuoteOfDay(ist(2026, 12, 25, 0, 0));
    expect(a).toBe(b);
    expect(c).not.toBe(a);
    expect(studentQuoteOfDay(ist(2026, 12, 24, 0, 1))).toBe(studentQuoteOfDay(ist(2026, 12, 24, 23, 59)));
    expect(studentQuoteOfDay(ist(2026, 12, 25, 0, 1))).not.toBe(studentQuoteOfDay(ist(2026, 12, 24, 23, 59)));
  });

  it("is the founder's formula: days since 1970-01-01 in IST, mod the list length", () => {
    const now = ist(2026, 12, 24, 15, 30);
    expect(istDayNumber(now)).toBe(Math.floor((now + 5.5 * 3600_000) / 86_400_000));
    expect(teacherQuoteOfDay(now)).toBe(TEACHER_QUOTES[istDayNumber(now) % 40]);
  });

  it("wraps around: day n and day n + length give the same line", () => {
    const now = ist(2026, 12, 24, 10, 0);
    expect(quoteOfDay(TEACHER_QUOTES, now)).toBe(quoteOfDay(TEACHER_QUOTES, now + 40 * 86_400_000));
    expect(quoteOfDay(STUDENT_QUOTES, now)).toBe(quoteOfDay(STUDENT_QUOTES, now + 35 * 86_400_000));
    const seen = new Set(Array.from({ length: 40 }, (_, i) => quoteOfDay(TEACHER_QUOTES, now + i * 86_400_000)));
    expect(seen.size).toBe(40); // every line once per cycle
  });

  it("time to the next Indian midnight", () => {
    expect(msUntilIstMidnight(ist(2026, 12, 24, 23, 59))).toBe(60_000);
  });
});

describe("greeting", () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m);
  it("boundaries: 5:00 morning, 11:59 morning, 12:00 afternoon, 16:59 afternoon, 17:00 evening, 4:59 evening", () => {
    expect(dayPart(at(5))).toBe("morning");
    expect(dayPart(at(11, 59))).toBe("morning");
    expect(dayPart(at(12))).toBe("afternoon");
    expect(dayPart(at(16, 59))).toBe("afternoon");
    expect(dayPart(at(17))).toBe("evening");
    expect(dayPart(at(4, 59))).toBe("evening");
    expect(dayPart(at(0))).toBe("evening");
  });
  it("first name only; titles stay with the next name", () => {
    expect(greetingName("Priya Sharma")).toBe("Priya");
    expect(greetingName("  Priya   Sharma ")).toBe("Priya");
    expect(greetingName("Dr. Anita Rao")).toBe("Dr. Anita");
    expect(greetingName("dr Anita Rao")).toBe("Dr. Anita");
    expect(greetingName("Mr. R. K. Gupta")).toBe("Mr. R.");
    expect(greetingName("Prof. Meera")).toBe("Prof. Meera");
  });
  it("never an email, undefined, a lone title or a stray comma", () => {
    for (const bad of ["", "   ", null, undefined, "undefined", "null", "priya@school.in", "Dr.", ",", 42]) {
      expect(greetingLine(bad, at(9))).toBe("Good morning");
    }
    expect(greetingLine("Sharma, Priya", at(18))).toBe("Good evening, Sharma");
    expect(greetingLine("Priya", at(13))).toBe("Good afternoon, Priya");
    expect(greetingLine("Priya", at(13))).not.toMatch(/,\s*$/);
  });
});
