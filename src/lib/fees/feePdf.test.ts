import { describe, expect, it } from "vitest";
import { pdfINR, receiptFacts, receiptFileName } from "./feePdf";
import type { ReceiptData } from "./feesApi";

const r: ReceiptData = {
  receipt_number: "EDU-2026-000142", payment_date: "2026-12-10", academic_year: "2026-27",
  institute: { name: "Education Beast", logo_url: null }, student: { name: "Rahul Kumar", roll_no: "12", class_name: "Class 10" },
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
