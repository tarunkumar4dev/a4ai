// src/lib/fees/feePdf.ts — fee receipt (and, in S6, statement) PDFs drawn in the browser with jsPDF (loaded only
// when a PDF is made). One A4 page, black text, no decoration. The standard PDF fonts have no "₹", so amounts are
// printed as "Rs. 1,50,000". A reversed payment's receipt carries a diagonal REVERSED mark and a red banner with
// the reason and date, so it can't pass as proof of payment. Making a PDF never writes anything.
import type { Ledger, ReceiptData } from "./feesApi";
import { fmtDate, modeLabel } from "./format";
import { ensureLatestBuild } from "@/lib/buildVersion";

/** "Rs. 1,50,000" / "Rs. 1,500.50" — Indian grouping without the ₹ glyph. */
export function pdfINR(amount: number | string | null | undefined): string {
  const n = Number(amount ?? 0);
  const whole = Math.round(n * 100) % 100 === 0;
  return `${n < 0 ? "-" : ""}Rs. ${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export const receiptFileName = (r: Pick<ReceiptData, "receipt_number">) => `Receipt_${r.receipt_number.replace(/[^\w-]+/g, "_")}.pdf`;

/** The facts printed on a receipt, as label/value pairs (pure; tested). */
export function receiptFacts(r: ReceiptData): [string, string][] {
  return [
    ["Receipt no.", r.receipt_number],
    ["Date", fmtDate(r.payment_date)],
    ["Student", r.student.name + (r.student.roll_no ? ` (Roll ${r.student.roll_no})` : "")],
    ["Class", r.student.class_name ?? "-"],
    ["Parent", r.parent_name ?? "-"],
    ["Paid by", modeLabel(r.mode) + (r.reference ? ` · Ref ${r.reference}` : "")],
    ["Received by", r.received_by_name],
  ];
}

export async function downloadReceiptPdf(r: ReceiptData): Promise<void> {
  await ensureLatestBuild();   // D6: never a PDF from a build older than the live one
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, L = 18, R = W - 18;
  let y = 20;

  if (r.is_reversed) {
    pdf.setTextColor(254, 202, 202);   // light, drawn first: the receipt text stays readable on top
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(90);
    pdf.saveGraphicsState?.();
    pdf.text("REVERSED", W / 2, 175, { align: "center", angle: 35 });
    pdf.restoreGraphicsState?.();
    pdf.setTextColor(0, 0, 0);
  }

  pdf.setFont("helvetica", "bold").setFontSize(16).text(r.institute.name, L, y);
  pdf.setFontSize(12).text("FEE RECEIPT", R, y, { align: "right" });
  y += 4;
  pdf.setDrawColor(0).setLineWidth(0.4).line(L, y, R, y);
  y += 8;

  if (r.is_reversed && r.reversal) {
    pdf.setFillColor(254, 226, 226).setDrawColor(220, 38, 38).rect(L, y - 5, R - L, 14, "FD");
    pdf.setTextColor(185, 28, 28).setFont("helvetica", "bold").setFontSize(10);
    pdf.text(`THIS PAYMENT WAS REVERSED on ${fmtDate(r.reversal.reversed_at.slice(0, 10))}. This receipt is not valid proof of payment.`, L + 3, y);
    pdf.setFont("helvetica", "normal").text(`Reason: ${r.reversal.reason}`.slice(0, 110), L + 3, y + 5);
    pdf.setTextColor(0, 0, 0);
    y += 16;
  }

  pdf.setFontSize(10);
  for (const [k, v] of receiptFacts(r)) {
    pdf.setFont("helvetica", "bold").text(k, L, y);
    pdf.setFont("helvetica", "normal").text(String(v).slice(0, 90), L + 32, y);
    y += 6;
  }
  y += 4;

  // allocation table
  const cols = [L, L + 70, R - 45, R];
  pdf.setFont("helvetica", "bold").setFillColor(243, 244, 246).rect(L, y - 4.5, R - L, 7, "F");
  pdf.text("Fee", cols[0] + 2, y); pdf.text("Period", cols[1], y);
  pdf.text("Paid", cols[2], y, { align: "right" }); pdf.text("Balance now", cols[3] - 2, y, { align: "right" });
  y += 7;
  pdf.setFont("helvetica", "normal");
  for (const l of r.lines) {
    pdf.text(l.fee_name.slice(0, 38), cols[0] + 2, y);
    pdf.text(l.period === l.fee_name ? "-" : l.period.slice(0, 30), cols[1], y);
    pdf.text(pdfINR(l.amount), cols[2], y, { align: "right" });
    pdf.text(pdfINR(l.balance_now), cols[3] - 2, y, { align: "right" });
    y += 6;
    if (y > 260) break;
  }
  pdf.setLineWidth(0.2).line(L, y - 2, R, y - 2);
  y += 4;
  pdf.setFont("helvetica", "bold").setFontSize(12).text("Total paid", cols[1], y);
  pdf.text(pdfINR(r.total), cols[2], y, { align: "right" });
  y += 10;
  if (r.remarks) { pdf.setFont("helvetica", "normal").setFontSize(10).text(`Remarks: ${r.remarks}`.slice(0, 110), L, y); y += 8; }

  const contact = [r.institute.contact_phone, r.institute.contact_email].filter(Boolean).join("  ·  ");
  pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(100, 116, 139);
  if (contact) pdf.text(contact, L, 281);
  pdf.text(`Computer-generated receipt · academic year ${r.academic_year} · printed ${new Date().toLocaleString("en-IN")}`, L, 285);
  pdf.save(receiptFileName(r));
}

/* ─────────────── Statement (S6): the whole ledger with a running balance ─────────────── */

export interface StatementRow { date: string; text: string; debit: number; credit: number; balance: number; note?: string }

/**
 * Every installment (charged on its due date), payment (credit) and waiver (credit) in date order with a running
 * balance. Reversed payments are listed but move nothing. The last balance equals the ledger's outstanding (pure;
 * tested). Amounts in whole paise inside, so the sum never drifts.
 */
export function statementRows(L: Ledger): StatementRow[] {
  type E = { date: string; order: number; text: string; debit: number; credit: number; note?: string };
  const p = (v: number | string) => Math.round(Number(v) * 100);
  const ev: E[] = [];
  for (const a of L.assignments) {
    for (const i of a.installments) {
      ev.push({ date: i.due_date, order: 0, text: `${a.fee_name}${i.label === a.fee_name ? "" : ` — ${i.label}`}`, debit: p(i.net_amount), credit: 0,
                note: i.late_fee > 0 ? `incl. late fee ${pdfINR(i.late_fee)}` : i.discount_amount > 0 ? `after ${pdfINR(i.discount_amount)} discount` : undefined });
    }
  }
  for (const w of L.waivers) ev.push({ date: w.waived_at.slice(0, 10), order: 1, text: `Waived — ${w.period}`, debit: 0, credit: p(w.amount), note: w.reason ?? undefined });
  for (const pay of L.payments) {
    ev.push({ date: pay.date, order: 2, text: `Payment ${pay.receipt_number} (${modeLabel(pay.mode)})`, debit: 0, credit: pay.is_reversed ? 0 : p(pay.amount),
              note: pay.is_reversed ? `REVERSED — ${pdfINR(pay.amount)} not counted${pay.reversal_reason ? `: ${pay.reversal_reason}` : ""}` : undefined });
  }
  ev.sort((x, y) => x.date.localeCompare(y.date) || x.order - y.order);
  let bal = 0;
  return ev.map(e => {
    bal += e.debit - e.credit;
    return { date: e.date, text: e.text, debit: e.debit / 100, credit: e.credit / 100, balance: bal / 100, note: e.note };
  });
}

export const statementFileName = (name: string) => `Fee_statement_${name.replace(/[^\w-]+/g, "_")}.pdf`;

export async function downloadStatementPdf(L: Ledger, instituteName: string): Promise<void> {
  await ensureLatestBuild();   // D6: never a PDF from a build older than the live one
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, L0 = 14, R = W - 14;
  const rows = statementRows(L);
  let y = 18;
  const header = () => {
    pdf.setFont("helvetica", "bold").setFontSize(10).setFillColor(243, 244, 246).rect(L0, y - 4.5, R - L0, 7, "F");
    pdf.text("Date", L0 + 1, y); pdf.text("Details", L0 + 24, y);
    pdf.text("Charged", R - 52, y, { align: "right" }); pdf.text("Paid", R - 27, y, { align: "right" }); pdf.text("Balance", R - 1, y, { align: "right" });
    y += 7;
    pdf.setFont("helvetica", "normal");
  };
  pdf.setFont("helvetica", "bold").setFontSize(15).text(instituteName, L0, y);
  pdf.setFontSize(11).text("FEE STATEMENT", R, y, { align: "right" });
  y += 7;
  pdf.setFont("helvetica", "normal").setFontSize(10);
  pdf.text(`${L.student.name}${L.student.roll_no ? ` (Roll ${L.student.roll_no})` : ""} · ${L.student.class_name ?? "-"}`, L0, y);
  pdf.text(`Printed ${fmtDate(new Date().toISOString().slice(0, 10))}`, R, y, { align: "right" });
  y += 5;
  if (L.student.parent_name) { pdf.text(`Parent: ${L.student.parent_name}`, L0, y); y += 5; }
  y += 2;
  const s = L.summary;
  pdf.setFont("helvetica", "bold").text(`Total charged ${pdfINR(s.total_due)}   Paid ${pdfINR(s.total_paid)}   Waived ${pdfINR(s.total_waived)}   Outstanding ${pdfINR(s.outstanding)}`, L0, y);
  y += 8;
  header();
  pdf.setFontSize(9);
  for (const r of rows) {
    if (y > 278) { pdf.addPage(); y = 18; header(); pdf.setFontSize(9); }
    pdf.text(fmtDate(r.date), L0 + 1, y);
    pdf.text(r.text.slice(0, 60), L0 + 24, y);
    if (r.debit) pdf.text(pdfINR(r.debit), R - 52, y, { align: "right" });
    if (r.credit) pdf.text(pdfINR(r.credit), R - 27, y, { align: "right" });
    pdf.text(pdfINR(r.balance), R - 1, y, { align: "right" });
    y += 4.5;
    if (r.note) { pdf.setTextColor(r.note.startsWith("REVERSED") ? 185 : 100, r.note.startsWith("REVERSED") ? 28 : 116, r.note.startsWith("REVERSED") ? 28 : 139);
                  pdf.text(r.note.slice(0, 95), L0 + 24, y); pdf.setTextColor(0, 0, 0); y += 4.5; }
  }
  y += 3;
  pdf.setFont("helvetica", "bold").setFontSize(11).text(`Outstanding now: ${pdfINR(s.outstanding)}`, R, Math.min(y, 285), { align: "right" });
  pdf.save(statementFileName(L.student.name));
}
