// src/lib/fees/feePdf.ts — fee receipt (and, in S6, statement) PDFs drawn in the browser with jsPDF (loaded only
// when a PDF is made). One A4 page, black text, no decoration. The standard PDF fonts have no "₹", so amounts are
// printed as "Rs. 1,50,000". A reversed payment's receipt carries a diagonal REVERSED mark and a red banner with
// the reason and date, so it can't pass as proof of payment. Making a PDF never writes anything.
import type { ReceiptData } from "./feesApi";
import { fmtDate, modeLabel } from "./format";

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

  pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(100, 116, 139);
  pdf.text(`Computer-generated receipt · academic year ${r.academic_year} · printed ${new Date().toLocaleString("en-IN")}`, L, 285);
  pdf.save(receiptFileName(r));
}
