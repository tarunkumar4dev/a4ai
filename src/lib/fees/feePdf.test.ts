import { describe, expect, it } from "vitest";
import { pdfINR, receiptFacts, receiptFileName, statementRows } from "./feePdf";
import type { Ledger, ReceiptData } from "./feesApi";

const r: ReceiptData = {
  receipt_number: "EDU-2026-000142", payment_date: "2026-12-10", academic_year: "2026-27",
  institute: { name: "Education Beast", logo_url: null, contact_phone: "011-2345678", contact_email: null }, student: { name: "Rahul Kumar", roll_no: "12", class_name: "Class 10" },
  parent_name: "Suresh Kumar", lines: [{ fee_name: "Tuition", period: "December 2026", amount: 4000, balance_now: 0 }],
  total: 4000, mode: "cheque", reference: "123456", remarks: null, received_by_name: "Owner Sir",
  is_reversed: false, reversal: null, generated_at: "2026-12-22T10:00:00Z",
};

describe("receipt PDF helpers", () => {
  it("prints rupees without the ₹ glyph, Indian grouping", () => {
    expect(pdfINR(150000)).toBe("Rs. 1,50,000");
    expect(pdfINR(1500.5)).toBe("Rs. 1,500.50");
    expect(pdfINR("0")).toBe("Rs. 0");
  });
  it("lists every fact a parent needs", () => {
    expect(Object.fromEntries(receiptFacts(r))).toEqual({
      "Receipt no.": "EDU-2026-000142", Date: "10 Dec 2026", Student: "Rahul Kumar (Roll 12)", Class: "Class 10",
      Parent: "Suresh Kumar", "Paid by": "Cheque · Ref 123456", "Received by": "Owner Sir",
    });
  });
  it("safe file name", () => {
    expect(receiptFileName({ receipt_number: "EDU/2026 000142" })).toBe("Receipt_EDU_2026_000142.pdf");
  });
});


describe("statement rows", () => {
  const inst = (id: string, label: string, due: string, net: number, extra: Partial<Ledger["assignments"][0]["installments"][0]> = {}) => ({
    id, label, due_date: due, base_amount: net, discount_amount: 0, late_fee: 0, net_amount: net, waived: 0, paid: 0, balance: net,
    payment_status: "unpaid" as const, due_status: "overdue" as const, days_past_due: 10, ...extra });
  const L: Ledger = {
    student: { id: "s", name: "Rahul", roll_no: "1", class_id: "c", class_name: "Class 10", parent_name: null, parent_phone: null, institute_id: "i" },
    summary: { total_due: 3100, total_paid: 1000, total_waived: 300, outstanding: 1800, overdue: 1800 },
    assignments: [{ assignment_id: "a", fee_structure_id: "f", fee_name: "Tuition", fee_type: "recurring", recurrence: "monthly", academic_year: "2026-27",
      is_active: true, discount_name: null, discount_value: null,
      installments: [inst("i1", "April 2026", "2026-04-10", 1000), inst("i2", "May 2026", "2026-05-10", 1000), inst("i3", "June 2026", "2026-06-10", 1100, { late_fee: 100 })] }],
    payments: [
      { id: "p1", receipt_number: "EDU-2026-000001", date: "2026-04-12", amount: 1000, mode: "cash", reference: null, remarks: null, received_by_name: "O", is_reversed: false, reversal_reason: null, allocations: [] },
      { id: "p2", receipt_number: "EDU-2026-000002", date: "2026-05-12", amount: 500, mode: "cheque", reference: null, remarks: null, received_by_name: "O", is_reversed: true, reversal_reason: "Bounced", allocations: [] },
    ],
    waivers: [{ installment_id: "i2", period: "May 2026", amount: 300, reason: "Sibling", waived_at: "2026-05-20T10:00:00Z", waived_by_name: "O" }],
    reminders: [],
  };
  it("date order, running balance ends at the outstanding", () => {
    const r = statementRows(L);
    expect(r.map(x => x.text)).toEqual(["Tuition — April 2026", "Payment EDU-2026-000001 (Cash)", "Tuition — May 2026",
      "Payment EDU-2026-000002 (Cheque)", "Waived — May 2026", "Tuition — June 2026"]);
    expect(r.map(x => x.balance)).toEqual([1000, 0, 1000, 1000, 700, 1800]);
    expect(r.at(-1)!.balance).toBe(L.summary.outstanding);
  });
  it("a reversed payment is shown but moves nothing", () => {
    const rev = statementRows(L).find(x => x.text.includes("000002"))!;
    expect(rev.credit).toBe(0);
    expect(rev.note).toMatch(/^REVERSED — Rs\. 500 not counted: Bounced/);
  });
});
