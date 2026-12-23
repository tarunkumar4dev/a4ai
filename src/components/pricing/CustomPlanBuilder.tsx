// CustomPlanBuilder.tsx — "Custom plan" on /pricing. The visitor says who they are, sets papers and answer sheets a
// month, switches features on, and sees the monthly price change as they go. Prices and sums: lib/pricing/customPlan.ts.
// The plan is kept in the address (?plan=custom&…), so refresh, Back and a shared link all open the same plan.
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { BarChart3, Blocks, Bot, Calculator, CalendarCheck, FileCheck2, FilePenLine, IndianRupee, Layers, RotateCcw, School, Shapes, User, type LucideIcon } from "lucide-react";
import {
  addonsFor, AGENT_FREE_QUESTIONS, AGENT_RATE, clampCount, count, defaultPlan, estimate, PAPER_RATE, planFromParams, planText,
  planToParams, planUrl, PRESETS, RANGES, rupees, SHEET_RATE, totalRupees, type Addon, type AddonId, type CustomPlan, type PlanAudience,
} from "@/lib/pricing/customPlan";
import { CountInput, GlossSwitch, IconTile, PillPicker, UsageRow, UsageSlider } from "./parts";
import PlanSummary from "./PlanSummary";

const ADDON_ICON: Record<AddonId, LucideIcon> = {
  attendance: CalendarCheck, builder: Blocks, analytics: BarChart3, junior: Shapes, modules: Layers, fees: IndianRupee,
};
const CARD = "rounded-[28px] border border-[#E5E7EB] bg-white p-5 shadow-[0_18px_40px_-30px_rgba(17,17,17,0.35)] sm:p-8";

export default function CustomPlanBuilder({ initialAudience }: { initialAudience: PlanAudience }) {
  const navigate = useNavigate();
  const { search } = useLocation();
  // One plan per kind of customer, so switching back and forth loses nothing.
  const [plans, setPlans] = useState<Record<PlanAudience, CustomPlan>>(() => {
    const start = planFromParams(new URLSearchParams(search), initialAudience);
    return { teacher: defaultPlan("teacher"), institute: defaultPlan("institute"), [start.audience]: start };
  });
  const [audience, setAudience] = useState<PlanAudience>(() => planFromParams(new URLSearchParams(search), initialAudience).audience);
  const plan = plans[audience];
  const patch = (change: Partial<CustomPlan>) => setPlans((all) => ({ ...all, [audience]: { ...all[audience], ...change } }));

  // Address follows the plan once the slider rests (browsers limit how often it may change).
  const planSearch = `?${planToParams(plan)}`;
  const latest = useRef(planSearch);
  latest.current = planSearch;
  useEffect(() => {
    if (search === planSearch) return;
    const t = setTimeout(() => navigate({ search: planSearch }, { replace: true, preventScrollReset: true }), 500);
    return () => clearTimeout(t);
  }, [planSearch, search, navigate]);

  const getPlan = () => {
    if (search !== latest.current) navigate({ search: latest.current }, { replace: true }); // Back returns to this exact plan
    navigate("/contact", {
      state: {
        organizationType: audience === "teacher" ? "Individual teacher" : "Institute",
        message: `I'd like this plan:\n${planText(plan, planUrl(plan, window.location.origin))}`,
      },
    });
  };

  const ranges = RANGES[audience];
  const addons = addonsFor(audience);
  const attendance = addons.find((a) => a.id === "attendance")!;
  const toggleAddon = (id: AddonId, on: boolean) => patch({ addons: on ? [...plan.addons, id] : plan.addons.filter((x) => x !== id) });
  const total = totalRupees(estimate(plan));

  return (
    <div className="mt-8 sm:mt-10">
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_410px]">
        <div className="flex min-w-0 flex-col gap-6">
          {/* Phones: the price stays in view while the sliders move. */}
          <div className="sticky top-[72px] z-30 flex items-center justify-between gap-3 rounded-full border border-[#F6D5D9] bg-white py-1.5 pl-5 pr-1.5 shadow-[0_12px_24px_-14px_rgba(17,17,17,0.45)] lg:hidden">
            <p className="text-[15px] text-[#5D6570]"><b className="text-[20px] font-extrabold tabular-nums text-[#1B1B1B]">{total}</b><span className="hidden min-[360px]:inline"> / month</span></p>
            <button type="button" className="gl-btn gl-coral min-h-[40px] px-4 text-[14px]" onClick={() => document.getElementById("plan-summary")?.scrollIntoView({ block: "start" })}>
              Breakdown
            </button>
          </div>

          <section className={CARD} aria-labelledby="usage-title">
            <div className="mb-7 flex flex-col gap-3 border-b border-[#E5E7EB] pb-7 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <p className="text-[16px] font-bold text-[#1B1B1B]">This plan is for</p>
              <PillPicker
                name="plan-for" legend="Who is this plan for?" size="lg" className="sm:min-w-[390px]"
                value={audience} onChange={(a) => setAudience(a)}
                options={[{ value: "teacher", label: "Individual teacher", icon: User }, { value: "institute", label: "Institute", icon: School }]}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <h2 id="usage-title" className="text-[20px] font-bold tracking-[-0.01em] text-[#1B1B1B]">Monthly usage</h2>
              <button type="button" className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-2 text-[14px] font-bold text-[#C7303F] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F95D6A]"
                onClick={() => setPlans((all) => ({ ...all, [audience]: defaultPlan(audience) }))}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset
              </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Start from a typical month">
              {PRESETS[audience].map((p) => {
                const active = plan.papers === p.papers && plan.sheets === p.sheets;
                return (
                  <button key={p.id} type="button" aria-pressed={active} onClick={() => patch({ papers: p.papers, sheets: p.sheets })}
                    className={`gl-btn min-h-[36px] px-4 text-[13px] ${active ? "gl-coral" : "gl-white"}`}>
                    {p.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-7 space-y-8">
              <UsageRow id="u-papers" group="papers" icon={FilePenLine} title="Tests you create" sub="With answer key, PDF and Word" unit="Test papers a month"
                value={plan.papers} range={ranges.papers} onChange={(papers) => patch({ papers })}>
                <PillPicker name="paper-type" legend="Type of test paper" className="mt-3 sm:max-w-[360px]" value={plan.paperType} onChange={(paperType) => patch({ paperType })}
                  options={[{ value: "standard", label: "Standard", note: rupees(PAPER_RATE.standard) }, { value: "cbse", label: "CBSE pattern", note: rupees(PAPER_RATE.cbse) }]} />
              </UsageRow>

              <div className="border-t border-[#E5E7EB] pt-8">
                <UsageRow id="u-sheets" group="sheets" icon={FileCheck2} title="Answer sheets you check" sub="Handwritten copies, marked by AI" unit="Answer sheets a month"
                  value={plan.sheets} range={ranges.sheets} onChange={(sheets) => patch({ sheets })}>
                  <PillPicker name="check-type" legend="Type of checking" className="mt-3 sm:max-w-[360px]" value={plan.checkType} onChange={(checkType) => patch({ checkType })}
                    options={[{ value: "simple", label: "Simple", note: rupees(SHEET_RATE.simple) }, { value: "advanced", label: "Advanced", note: rupees(SHEET_RATE.advanced) }]} />
                  <ClassSizeHelper key={audience} audience={audience} cap={ranges.sheets.cap} onUse={(sheets) => patch({ sheets })} />
                </UsageRow>
              </div>
            </div>
          </section>

          <section className={CARD} aria-labelledby="features-title">
            <h2 id="features-title" className="text-[20px] font-bold tracking-[-0.01em] text-[#1B1B1B]">Features</h2>
            <p className="mt-1 text-[14px] text-[#5D6570]">Switch on only what you need.</p>

            <div className="mt-5 space-y-3">
              <FeatureToggle addon={attendance} icon={ADDON_ICON.attendance} on={plan.addons.includes("attendance")} onChange={(on) => toggleAddon("attendance", on)} />

              <div className={`rounded-[22px] border p-4 ${plan.agent ? "border-[#F0D48A] bg-[#FFFCF2]" : "border-[#E5E7EB]"}`}>
                <label className="flex cursor-pointer items-center gap-3">
                  <IconTile icon={Bot} group="agent" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-bold text-[#1B1B1B]">Personal AI agent</span>
                    <span className="block text-[13px] leading-snug text-[#5D6570]">Ask about attendance, marks and papers in chat</span>
                    <span className="mt-0.5 block text-[13px] font-bold text-[#1B1B1B]">{AGENT_FREE_QUESTIONS} questions free, then {rupees(AGENT_RATE)} each</span>
                  </span>
                  <GlossSwitch label="Personal AI agent" checked={plan.agent} onChange={(agent) => patch({ agent })} />
                </label>
                {plan.agent && (
                  <div className="mt-4 border-t border-[#F0E3BD] pt-3">
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="u-agent" className="text-[14px] font-semibold text-[#1B1B1B]">Questions a month</label>
                      <CountInput id="u-agent" label="Agent questions a month" value={plan.agentQuestions} cap={ranges.agentQuestions.cap}
                        onChange={(agentQuestions) => patch({ agentQuestions })}
                        className="h-10 w-[92px] rounded-full border border-[#E5E7EB] !bg-white text-[15px] focus:border-[#F95D6A]" />
                    </div>
                    <UsageSlider label="Agent questions a month" group="agent" value={plan.agentQuestions} range={ranges.agentQuestions} onChange={(agentQuestions) => patch({ agentQuestions })} />
                  </div>
                )}
              </div>
            </div>

            <h3 className="mt-7 text-[15px] font-bold text-[#1B1B1B]">More for your {audience === "teacher" ? "classroom" : "institute"}</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {addons.filter((a) => a.id !== "attendance").map((a) => (
                <FeatureToggle key={a.id} addon={a} icon={ADDON_ICON[a.id]} on={plan.addons.includes(a.id)} onChange={(on) => toggleAddon(a.id, on)} />
              ))}
              <p className="flex items-center rounded-[22px] border border-dashed border-[#D5D9E0] px-4 py-3.5 text-[13px] leading-snug text-[#5D6570] sm:last:odd:col-span-2">
                Assignments (create, publish, check): price coming soon.
              </p>
            </div>
          </section>
        </div>

        <div className="lg:sticky lg:top-[88px]">
          <PlanSummary plan={plan} onGetPlan={getPlan} />
        </div>
      </div>
    </div>
  );
}

function FeatureToggle({ addon, icon, on, onChange }: { addon: Addon; icon: LucideIcon; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={`flex cursor-pointer items-center gap-3 rounded-[22px] border p-4 ${on ? "border-[#A5D8E6] bg-[#F5FBFD]" : "border-[#E5E7EB] hover:border-[#CBD0D8]"}`}>
      <IconTile icon={icon} group="addons" />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold leading-snug text-[#1B1B1B]">{addon.name}</span>
        <span className="block text-[13px] leading-snug text-[#5D6570]">{addon.blurb}</span>
        <span className="mt-0.5 block text-[13px] font-bold text-[#1B1B1B]">+{rupees(addon.paise)} / month</span>
      </span>
      <GlossSwitch label={`${addon.name}, ${rupees(addon.paise)} a month`} checked={on} onChange={onChange} />
    </label>
  );
}

/** Most people know their class size, not their sheet count: students × tests each = answer sheets. */
function ClassSizeHelper({ audience, cap, onUse }: { audience: PlanAudience; cap: number; onUse: (sheets: number) => void }) {
  const [open, setOpen] = useState(false);
  const [students, setStudents] = useState(audience === "teacher" ? 40 : 250);
  const [tests, setTests] = useState(4);
  const sheets = clampCount(students * tests, cap);
  const box = "h-10 w-[76px] rounded-full border border-[#E5E7EB] !bg-white text-[15px] focus:border-[#F95D6A]";
  return (
    <div className="mt-4">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-[36px] items-center gap-2 rounded-full text-[14px] font-bold text-[#5B4BC4] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5B4BC4]">
        <Calculator className="h-4 w-4" aria-hidden="true" /> Not sure? Work it out from your class size
      </button>
      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-3 rounded-[22px] bg-[#F5F4FF] p-4 text-[14px] font-semibold text-[#1B1B1B]">
          <CountInput id="h-students" label="Students" value={students} cap={20000} onChange={setStudents} className={box} />
          <span>students, each writing</span>
          <CountInput id="h-tests" label="Tests each student writes a month" value={tests} cap={100} onChange={setTests} className={box} />
          <span>tests a month</span>
          <button type="button" className="gl-btn gl-black min-h-[40px] px-5 text-[14px]" onClick={() => { onUse(sheets); setOpen(false); }}>
            Use {count(sheets)} sheets
          </button>
        </div>
      )}
    </div>
  );
}
