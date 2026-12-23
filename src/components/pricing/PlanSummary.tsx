// PlanSummary.tsx — right-hand card of the custom plan builder: live monthly total, where the money goes, and what to
// do with the plan (ask for it, download it, share it).
import { useState } from "react";
import { ArrowRight, Download, Link2, Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { estimate, planText, planUrl, rupees, totalRupees, type CustomPlan } from "@/lib/pricing/customPlan";
import { openWhatsApp } from "@/lib/whatsapp";
import { TONE } from "./tones";

export default function PlanSummary({ plan, onGetPlan }: { plan: CustomPlan; onGetPlan: () => void }) {
  const [saving, setSaving] = useState(false);
  const e = estimate(plan);
  const empty = !e.lines.some((l) => l.on);
  const url = () => planUrl(plan, window.location.origin);
  const [whole, paise] = totalRupees(e).split(".");
  const paidLines = e.lines.filter((l) => l.paise > 0);

  const download = async () => {
    setSaving(true);
    try {
      const { downloadEstimatePdf } = await import("@/lib/pricing/estimatePdf");
      await downloadEstimatePdf(plan);
    } catch (err) {
      console.error("[pricing] estimate PDF failed", err);
      toast.error("Couldn't make the PDF. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url());
      toast.success("Link copied. It opens this exact plan.");
    } catch {
      toast.error("Couldn't copy the link. Copy it from the address bar instead.");
    }
  };

  return (
    <section
      id="plan-summary"
      aria-label="Your estimate"
      className="scroll-mt-36 overflow-hidden rounded-[28px] border border-[#F6D5D9] bg-white shadow-[0_24px_48px_-28px_rgba(217,63,77,0.45)]"
    >
      <div className="gl-total px-6 pb-7 pt-6 sm:px-7">
        <Waves />
        <div className="flex items-center justify-between gap-3">
          <p className="text-[15px] font-semibold">Estimated monthly cost</p>
          <span className="rounded-full border border-white/50 bg-white/15 px-2.5 py-0.5 text-[12px] font-bold">INR</span>
        </div>
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2" aria-live="polite" data-testid="plan-total">
          <span className="text-[2.75rem] font-extrabold leading-tight tracking-[-0.03em] tabular-nums sm:text-[3.25rem]">
            {whole}{paise && <span className="text-[0.55em]">.{paise}</span>}
          </span>
          <span className="text-[16px] font-semibold">/ month</span>
        </p>
      </div>

      <div className="px-6 pb-6 pt-6 sm:px-7">
        <h3 className="text-[17px] font-bold text-[#1B1B1B]">Cost breakdown</h3>

        {/* The rows below carry the same numbers as text. */}
        <div className="mt-4 flex h-3 gap-[2px] overflow-hidden rounded-full bg-[#EEF0F4]" aria-hidden="true">
          {paidLines.map((l) => (
            <span
              key={l.id}
              title={`${l.label}: ${rupees(l.paise)} (${Math.round((l.paise / e.totalPaise) * 100)}%)`}
              className="min-w-[4px] rounded-[4px]"
              style={{ flexGrow: l.paise, flexBasis: 0, backgroundColor: TONE[l.id] }}
            />
          ))}
        </div>

        <ul className="mt-5 space-y-4">
          {e.lines.map((l) => (
            <li key={l.id} className="flex items-start gap-3" data-testid={`line-${l.id}`}>
              <span className="mt-[7px] h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: l.on ? TONE[l.id] : "#D5D9E0" }} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-[#1B1B1B]">{l.label}</p>
                {l.on && <p className="text-[13px] leading-snug text-[#5D6570]">{l.detail}</p>}
              </div>
              {l.on ? (
                <span className="text-[15px] font-bold tabular-nums text-[#1B1B1B]">{l.paise ? rupees(l.paise) : "Free"}</span>
              ) : (
                <span className="text-[14px] text-[#5D6570]">Off</span>
              )}
            </li>
          ))}
        </ul>

        <div className="mt-6 border-t border-[#E5E7EB] pt-6">
          <button type="button" className="gl-btn gl-black min-h-[52px] w-full px-6 text-[16px]" disabled={empty} onClick={onGetPlan}>
            Get this plan <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="mt-3 flex gap-2">
            <button type="button" className="gl-btn gl-white min-h-[46px] flex-1 px-4 text-[14px]" disabled={empty || saving} onClick={download}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
              Download estimate
            </button>
            <button type="button" className="gl-btn gl-white h-[46px] w-[46px]" disabled={empty} aria-label="Share on WhatsApp" title="Share on WhatsApp" onClick={() => openWhatsApp(planText(plan, url()))}>
              <MessageCircle className="h-[18px] w-[18px]" />
            </button>
            <button type="button" className="gl-btn gl-white h-[46px] w-[46px]" disabled={empty} aria-label="Copy link to this plan" title="Copy link to this plan" onClick={copyLink}>
              <Link2 className="h-[18px] w-[18px]" />
            </button>
          </div>
          <p className="mt-4 text-center text-[13px] leading-snug text-[#5D6570]">
            {empty ? "Set your usage or switch on a feature to see a price." : "Nothing is charged now. Our team sets the plan up with you. Taxes may apply."}
          </p>
        </div>
      </div>
    </section>
  );
}

/** Fine curved lines in the corner of the total panel. */
function Waves() {
  return (
    <svg className="absolute bottom-0 right-0 -z-10 h-full w-3/5" viewBox="0 0 240 160" preserveAspectRatio="none" fill="none" aria-hidden="true">
      {Array.from({ length: 13 }, (_, i) => (
        <path key={i} d={`M${i * 9} 160 C ${90 + i * 8} ${150 - i * 2}, ${120 + i * 6} ${60 + i * 6}, 240 ${8 + i * 11}`} stroke="#fff" strokeOpacity={0.3 - i * 0.018} />
      ))}
    </svg>
  );
}
