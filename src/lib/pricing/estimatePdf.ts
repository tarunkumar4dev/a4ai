// src/lib/pricing/estimatePdf.ts — "Download estimate" on /pricing: one A4 page made in the browser (jsPDF, loaded only
// when used). The standard PDF fonts have no "₹" or "×", so amounts read "Rs. 1,234" and "40 x Rs. 2".
import { audienceLabel, estimate, planUrl, rupees, totalRupees, type CustomPlan } from "./customPlan";
import { ensureLatestBuild } from "@/lib/buildVersion";

/** Text the built-in PDF fonts can draw. */
export const pdfText = (s: string) => s.replace(/₹/g, "Rs. ").replace(/×/g, "x");

export async function downloadEstimatePdf(plan: CustomPlan): Promise<void> {
  await ensureLatestBuild();   // D6: never a PDF from a build older than the live one
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const L = 20, R = 190;
  const e = estimate(plan);
  const date = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

  pdf.setFillColor(217, 63, 77).rect(0, 0, 210, 3, "F");
  pdf.setTextColor(27, 27, 27).setFont("helvetica", "bold").setFontSize(20).text("a4ai custom plan", L, 24);
  pdf.setFont("helvetica", "normal").setFontSize(10.5).setTextColor(93, 101, 112);
  pdf.text(`${audienceLabel(plan.audience)}  |  Estimate made on ${date}`, L, 31);

  let y = 46;
  pdf.setDrawColor(229, 231, 235).setLineWidth(0.3);
  for (const line of e.lines.filter((l) => l.on)) {
    pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(27, 27, 27).text(line.label, L, y);
    pdf.text(line.paise ? pdfText(rupees(line.paise)) : "Free", R, y, { align: "right" });
    pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(93, 101, 112);
    const detail = pdf.splitTextToSize(pdfText(line.detail), 125) as string[];
    pdf.text(detail, L, y + 5.5);
    y += 9 + detail.length * 4.5;
    pdf.line(L, y - 3, R, y - 3);
    y += 5;
  }

  pdf.setFillColor(255, 241, 236).roundedRect(L, y, R - L, 18, 4, 4, "F");
  pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(27, 27, 27).text("Estimated monthly cost", L + 6, y + 11);
  pdf.setFontSize(16).setTextColor(217, 63, 77).text(`${pdfText(totalRupees(e))} / month`, R - 6, y + 11.5, { align: "right" });
  y += 30;

  pdf.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(93, 101, 112);
  pdf.text("This is an estimate for the monthly usage above. Taxes may apply.", L, y);
  pdf.setTextColor(217, 63, 77).textWithLink("Open or change this plan", L, y + 6, { url: planUrl(plan, window.location.origin) });
  pdf.save("a4ai-custom-plan.pdf");
}
