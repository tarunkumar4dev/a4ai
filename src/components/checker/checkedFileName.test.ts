import { describe, expect, it } from "vitest";
import type { CheckSession, CheckSheet } from "./copyCheckerApi";
import { advancedReportFileName } from "./advancedReportExport";
import { checkedDateLabel, markedCopyFileName } from "./markedCopyExport";
import { isMarkedCopy } from "./markedCopyGuard";

const session = { title: "Economics Simple" } as unknown as CheckSession;
const sheet = (over: Partial<CheckSheet> = {}) =>
  ({ student_name: "Aman", checked_at: "2026-12-31T09:00:00Z", ...over }) as unknown as CheckSheet;

describe("checkedFileName", () => {
  it("names a marked copy student_test_date (easy to forward)", () => {
    expect(markedCopyFileName(session, sheet(), false)).toBe("Aman_Economics Simple_31-Dec-2026_marked.pdf");
  });

  it("names the advanced report the same way, ending _report.pdf", () => {
    expect(advancedReportFileName(session, sheet(), false)).toBe("Aman_Economics Simple_31-Dec-2026_report.pdf");
  });

  it("keeps the student's name out in blind mode", () => {
    expect(markedCopyFileName(session, sheet(), true)).toBe("student_Economics Simple_31-Dec-2026_marked.pdf");
  });

  it("falls back updated_at -> created_at for the date", () => {
    expect(checkedDateLabel(sheet({ checked_at: null, updated_at: "2026-11-05T00:00:00Z" }))).toBe("05-Nov-2026");
    expect(checkedDateLabel({ created_at: "2026-01-09T00:00:00Z" } as unknown as CheckSheet)).toBe("09-Jan-2026");
  });

  it("drops the date segment when there is no usable date (never 'Invalid Date')", () => {
    const noDate = { student_name: "Aman" } as unknown as CheckSheet;
    expect(markedCopyFileName(session, noDate, false)).toBe("Aman_Economics Simple_marked.pdf");
    const bad = { student_name: "Aman", checked_at: "not a date" } as unknown as CheckSheet;
    expect(checkedDateLabel(bad)).toBe("");
  });

  it("uses safe fallbacks when name/title are blank, and strips path characters", () => {
    expect(markedCopyFileName({ title: "Maths/Term 1" } as unknown as CheckSession,
      { student_name: "", checked_at: "2026-12-31T09:00:00Z" } as unknown as CheckSheet, false))
      .toBe("student_Maths_Term 1_31-Dec-2026_marked.pdf");
  });

  it("still ends _marked.pdf so a re-uploaded copy is caught by the guard", async () => {
    const name = markedCopyFileName(session, sheet(), false);
    expect(await isMarkedCopy(new File(["%PDF-1.4"], name, { type: "application/pdf" }))).toBe(true);
  });
});
