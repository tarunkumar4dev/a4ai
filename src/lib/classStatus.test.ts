import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));

import { asVoid, pickSession } from "./classStatus";
import { buildDailyReport } from "./dailyReport";

const row = (id: string, o: Partial<{ status: string; teacher_id: string; created_at: string; timetable_slot_id: string }> = {}) =>
  ({ id, status: "conducted", teacher_id: "other", created_at: "2026-12-01T09:00:00Z", ...o });

describe("pickSession (the order save_class_attendance uses, migration 76)", () => {
  const rows = [
    row("off", { status: "holiday", teacher_id: "me", created_at: "2026-12-01T08:00:00Z" }),
    row("theirs"),
    row("mine", { teacher_id: "me", created_at: "2026-12-01T10:00:00Z" }),
    row("slot", { timetable_slot_id: "s1", created_at: "2026-12-01T11:00:00Z" }),
  ];
  it("takes the given session or slot first, even a holiday one", () => {
    expect(pickSession(rows, { sessionId: "off" })?.id).toBe("off");
    expect(pickSession(rows, { slotId: "s1", userId: "me" })?.id).toBe("slot");
  });
  it("else a held class before a holiday one, mine before others", () => {
    expect(pickSession(rows, { userId: "me" })?.id).toBe("mine");
    expect(pickSession(rows, {})?.id).toBe("theirs");
    expect(pickSession([rows[0]], { userId: "me" })?.id).toBe("off");
    expect(pickSession([], {})).toBeNull();
  });
  it("only holiday and cancelled are not-held", () => {
    expect([asVoid("holiday"), asVoid("cancelled"), asVoid("conducted"), asVoid("scheduled"), asVoid(undefined)])
      .toEqual(["holiday", "cancelled", null, null, null]);
  });
});

describe("daily poster", () => {
  it("a holiday / cancelled class is neither taken nor pending", () => {
    const base = {
      sessions: [], records: [],
      assignments: [{ teacher_id: "t1", batch_id: "b1", subject_id: "x" }, { teacher_id: "t2", batch_id: "b1", subject_id: "y" }],
      batches: [{ id: "b1", name: "10 A", department: "10th" }],
      subjects: new Map([["x", "Maths"], ["y", "Science"]]),
      teachers: new Map([["t1", "Asha"], ["t2", "Ravi"]]),
    };
    const r = buildDailyReport({ ...base, voided: [{ teacher_id: "t1", batch_id: "b1" }] });
    expect(r.classes).toEqual([]);
    expect(r.pending.map((p) => p.teacher)).toEqual(["Ravi"]);
    expect(buildDailyReport(base).pending).toHaveLength(2);
  });
});
