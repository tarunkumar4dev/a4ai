import { describe, expect, it } from "vitest";
import {
  academicYearOf, academicYearOptions, fmtDate, formatINR, istToday, overdueSeverity, paiseToRupees, planAllocations,
  receiptText, reminderText, toCsv, toPaise, type AllocationRow,
} from "./format";

describe("formatINR", () => {
  it("uses Indian grouping and shows paise only when there are some", () => {
    expect(formatINR(150000)).toBe("₹1,50,000");
    expect(formatINR(12345678)).toBe("₹1,23,45,678");
    expect(formatINR(1500.5)).toBe("₹1,500.50");
    expect(formatINR("2000.00")).toBe("₹2,000");
    expect(formatINR(0)).toBe("₹0");
    expect(formatINR(null)).toBe("₹0");
    expect(formatINR(-500)).toBe("−₹500");
  });
});

describe("toPaise", () => {
  it("parses typed money exactly", () => {
    expect(toPaise("1500")).toBe(150000);
    expect(toPaise("1,500.5")).toBe(150050);
    expect(toPaise("₹ 0.07")).toBe(7);
    expect(toPaise(1234.56)).toBe(123456);
  });
  it("refuses what the server would refuse", () => {
    expect(toPaise("1.005")).toBeNull();
    expect(toPaise("-5")).toBeNull();
    expect(toPaise("abc")).toBeNull();
    expect(toPaise("")).toBeNull();
  });
  it("adding many amounts doesn't drift (0.1 + 0.2)", () => {
    expect(paiseToRupees(toPaise("0.1")! + toPaise("0.2")!)).toBe(0.3);
  });
});

describe("dates", () => {
  it("IST today and academic years", () => {
    expect(istToday(new Date("2026-12-21T20:00:00Z"))).toBe("2026-12-22"); // 1:30 am IST
    expect(academicYearOf("2026-04-01")).toBe("2026-27");
    expect(academicYearOf("2027-03-31")).toBe("2026-27");
    expect(academicYearOf("1999-12-01")).toBe("1999-00");
    expect(academicYearOptions("2026-12-22")).toEqual(["2027-28", "2026-27", "2025-26", "2024-25", "2023-24"]);
    expect(fmtDate("2026-12-10")).toBe("10 Dec 2026");
    expect(fmtDate(null)).toBe("—");
  });
  it("severity bands", () => {
    expect([0, 1, 29, 30, 60, 61].map(overdueSeverity)).toEqual(["none", "low", "low", "mid", "mid", "high"]);
  });
});

describe("planAllocations", () => {
  const rows: AllocationRow[] = [
    { id: "a", label: "Dec", balancePaise: 400000, selected: true, amount: "4000" },
    { id: "b", label: "Jan", balancePaise: 400000, selected: true, amount: "1500.50" },
    { id: "c", label: "Feb", balancePaise: 400000, selected: false, amount: "99999" },
  ];
  it("sums selected rows in paise", () => {
    const p = planAllocations(rows);
    expect(p.ok).toBe(true);
    expect(p.totalPaise).toBe(550050);
    expect(p.allocations).toEqual([{ fee_installment_id: "a", amount: 4000 }, { fee_installment_id: "b", amount: 1500.5 }]);
  });
  it("flags each wrong row", () => {
    const p = planAllocations([
      { ...rows[0], amount: "4000.01" }, { ...rows[1], amount: "0" }, { ...rows[2], selected: true, amount: "1.234" },
    ]);
    expect(p.ok).toBe(false);
    expect(Object.keys(p.errors).sort()).toEqual(["a", "b", "c"]);
    expect(p.errors.a).toContain("₹4,000");
  });
  it("nothing selected is not ok", () => {
    expect(planAllocations(rows.map(r => ({ ...r, selected: false }))).ok).toBe(false);
  });
});

describe("toCsv", () => {
  it("quotes, escapes and neutralises formulas", () => {
    const csv = toCsv([["Name", "Amount"], ['Ravi "R"', 1000], ["=HYPERLINK(1)", "-5"], ["a,b", null]]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"Ravi ""R"""');
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toContain("'-5");
    expect(csv).toContain('"a,b",');
  });
});

describe("WhatsApp texts", () => {
  it("due vs overdue reminder", () => {
    expect(reminderText({ parentName: "Suresh", studentName: "Rahul", amount: 4000, daysOverdue: 0, instituteName: "EB" }))
      .toBe("Namaste Suresh, Rahul ki fees ki payment ₹4,000 due hai. Kripya payment karein. — EB");
    expect(reminderText({ studentName: "Rahul", amount: 4000, daysOverdue: 12, instituteName: "EB" }))
      .toContain("12 din se overdue");
  });
  it("receipt lists each installment", () => {
    const t = receiptText({ studentName: "Rahul", receiptNumber: "EDU-2026-000001", amount: 5000, date: "2026-12-10", mode: "upi",
      lines: [{ fee: "Tuition", period: "December 2026", amount: 4000 }, { fee: "Admission", period: "Admission", amount: 1000 }], instituteName: "EB" });
    expect(t).toContain("EDU-2026-000001");
    expect(t).toContain("• Tuition — December 2026: ₹4,000");
    expect(t).toContain("• Admission: ₹1,000");
    expect(t).toContain("(UPI)");
  });
});
