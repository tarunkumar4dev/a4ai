// src/lib/pricing/customPlan.ts — the custom plan on /pricing: rates, what each kind of customer can pick, and the
// one function that adds it all up. Money is whole paise (₹0.75 per question), so nothing drifts.
// Everything here ships to the browser: customer prices only, never our own cost or margin.

export type PlanAudience = "teacher" | "institute";
export type PaperType = "standard" | "cbse";
export type CheckType = "simple" | "advanced";
export type AddonId = "attendance" | "builder" | "junior" | "analytics" | "modules" | "fees";
export type UsageKey = "papers" | "sheets" | "agentQuestions";

export interface CustomPlan {
  audience: PlanAudience;
  papers: number;
  paperType: PaperType;
  sheets: number;
  checkType: CheckType;
  agent: boolean;
  agentQuestions: number;
  addons: AddonId[];
}

/* ── Rates (paise) ── */
export const PAPER_RATE: Record<PaperType, number> = { standard: 200, cbse: 500 };
export const SHEET_RATE: Record<CheckType, number> = { simple: 200, advanced: 400 };
export const AGENT_FREE_QUESTIONS = 30;
export const AGENT_RATE = 75;

export interface Addon { id: AddonId; name: string; blurb: string; paise: number; for: PlanAudience[] }

const BOTH: PlanAudience[] = ["teacher", "institute"];
export const ADDONS: Addon[] = [
  { id: "attendance", name: "Attendance", blurb: "Mark each class daily, export monthly percentages", paise: 4900, for: BOTH },
  { id: "builder", name: "Test Builder", blurb: "Build papers by hand from the NCERT question bank", paise: 4900, for: BOTH },
  { id: "analytics", name: "Analytics + Report Card", blurb: "Performance charts and report card PDFs", paise: 4900, for: BOTH },
  { id: "junior", name: "Junior Section", blurb: "Books and worksheets for younger classes", paise: 4900, for: BOTH },
  { id: "modules", name: "Modules", blurb: "Turn a PDF into topics, formulas and a mind map", paise: 9900, for: BOTH },
  { id: "fees", name: "Fees Management", blurb: "Fee plans, collection tracking and receipts", paise: 19900, for: ["institute"] },
];
export const addonsFor = (audience: PlanAudience) => ADDONS.filter((a) => a.for.includes(audience));

/* ── Slider ranges. `max` is the end of the slider; a bigger number can still be typed, up to `cap`. ── */
export interface Range { max: number; step: number; cap: number }
export const RANGES: Record<PlanAudience, Record<UsageKey, Range>> = {
  teacher: {
    papers: { max: 60, step: 1, cap: 2000 },
    sheets: { max: 600, step: 10, cap: 50000 },
    agentQuestions: { max: 500, step: 10, cap: 20000 },
  },
  institute: {
    papers: { max: 500, step: 5, cap: 2000 },
    sheets: { max: 5000, step: 50, cap: 50000 },
    agentQuestions: { max: 3000, step: 50, cap: 20000 },
  },
};

/* ── One-tap starting points (usage only; types and features stay as picked) ── */
export interface Preset { id: "light" | "regular" | "exam"; label: string; papers: number; sheets: number }
export const PRESETS: Record<PlanAudience, Preset[]> = {
  teacher: [
    { id: "light", label: "Light", papers: 4, sheets: 40 },
    { id: "regular", label: "Regular", papers: 10, sheets: 120 },
    { id: "exam", label: "Exam month", papers: 25, sheets: 300 },
  ],
  institute: [
    { id: "light", label: "Light", papers: 20, sheets: 300 },
    { id: "regular", label: "Regular", papers: 60, sheets: 1000 },
    { id: "exam", label: "Exam month", papers: 150, sheets: 3000 },
  ],
};

export function defaultPlan(audience: PlanAudience): CustomPlan {
  const regular = PRESETS[audience][1];
  return {
    audience, papers: regular.papers, paperType: "standard", sheets: regular.sheets, checkType: "simple",
    agent: false, agentQuestions: audience === "teacher" ? 100 : 500, addons: ["attendance"],
  };
}

/* ── The estimate ── */
export type GroupId = "papers" | "sheets" | "agent" | "addons";
export interface EstimateLine { id: GroupId; label: string; detail: string; paise: number; on: boolean }
export interface Estimate { lines: EstimateLine[]; totalPaise: number }

/** 54900 → "₹549", 75 → "₹0.75". */
export function rupees(paise: number): string {
  const whole = paise % 100 === 0;
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}
export const count = (n: number) => n.toLocaleString("en-IN");

export function estimate(plan: CustomPlan): Estimate {
  const paid = Math.max(0, plan.agentQuestions - AGENT_FREE_QUESTIONS);
  const picked = addonsFor(plan.audience).filter((a) => plan.addons.includes(a.id));
  const lines: EstimateLine[] = [
    {
      id: "papers", label: "Test papers", on: plan.papers > 0,
      detail: `${count(plan.papers)} × ${rupees(PAPER_RATE[plan.paperType])} (${plan.paperType === "cbse" ? "CBSE pattern" : "standard"})`,
      paise: plan.papers * PAPER_RATE[plan.paperType],
    },
    {
      id: "sheets", label: "Answer sheet checking", on: plan.sheets > 0,
      detail: `${count(plan.sheets)} × ${rupees(SHEET_RATE[plan.checkType])} (${plan.checkType})`,
      paise: plan.sheets * SHEET_RATE[plan.checkType],
    },
    {
      id: "agent", label: "Personal AI agent", on: plan.agent,
      detail: paid > 0
        ? `${AGENT_FREE_QUESTIONS} free, then ${count(paid)} × ${rupees(AGENT_RATE)}`
        : `Within the ${AGENT_FREE_QUESTIONS} free questions`,
      paise: plan.agent ? paid * AGENT_RATE : 0,
    },
    {
      id: "addons", label: "Monthly features", on: picked.length > 0,
      detail: picked.map((a) => a.name).join(", "),
      paise: picked.reduce((sum, a) => sum + a.paise, 0),
    },
  ];
  return { lines, totalPaise: lines.reduce((sum, l) => sum + l.paise, 0) };
}

/** The total as shown. Never rounded, so it always equals the lines above it. */
export const totalRupees = (e: Estimate) => rupees(e.totalPaise);

/* ── Small number helpers ── */
export const clampCount = (n: number, cap: number) => (Number.isFinite(n) ? Math.min(cap, Math.max(0, Math.round(n))) : 0);

/** The − / + buttons land on round numbers: 7 with step 5 goes to 5 or 10. */
export function stepCount(value: number, dir: 1 | -1, { step, cap }: Range): number {
  const next = dir === 1 ? (Math.floor(value / step) + 1) * step : (Math.ceil(value / step) - 1) * step;
  return clampCount(next, cap);
}

/* ── Link: /pricing?plan=custom&for=…  (the plan survives refresh, Back and sharing) ── */
export function planToParams(p: CustomPlan): URLSearchParams {
  const q = new URLSearchParams({
    plan: "custom", for: p.audience,
    papers: String(p.papers), paper: p.paperType,
    sheets: String(p.sheets), check: p.checkType,
    features: addonsFor(p.audience).filter((a) => p.addons.includes(a.id)).map((a) => a.id).join("."),
  });
  if (p.agent) q.set("agent", String(p.agentQuestions));
  return q;
}

/** Anything missing or unreadable in the link falls back to the default plan. */
export function planFromParams(q: URLSearchParams, fallbackAudience: PlanAudience = "teacher"): CustomPlan {
  const forParam = q.get("for");
  const audience: PlanAudience = forParam === "teacher" || forParam === "institute" ? forParam : fallbackAudience;
  const base = defaultPlan(audience);
  const num = (key: string, fallback: number, cap: number) => {
    const raw = q.get(key);
    return raw !== null && /^\d{1,9}$/.test(raw) ? clampCount(Number(raw), cap) : fallback;
  };
  const r = RANGES[audience];
  const paper = q.get("paper"), check = q.get("check"), features = q.get("features");
  return {
    audience,
    papers: num("papers", base.papers, r.papers.cap),
    paperType: paper === "cbse" || paper === "standard" ? paper : base.paperType,
    sheets: num("sheets", base.sheets, r.sheets.cap),
    checkType: check === "advanced" || check === "simple" ? check : base.checkType,
    agent: q.has("agent"),
    agentQuestions: num("agent", base.agentQuestions, r.agentQuestions.cap),
    addons: features === null ? base.addons : addonsFor(audience).map((a) => a.id).filter((id) => features.split(".").includes(id)),
  };
}

export const planUrl = (p: CustomPlan, origin: string) => `${origin}/pricing?${planToParams(p)}`;

export const audienceLabel = (a: PlanAudience) => (a === "teacher" ? "Individual teacher" : "Institute");

/** Plain-text version: the contact form message and the WhatsApp share. */
export function planText(p: CustomPlan, url: string): string {
  const e = estimate(p);
  return [
    `a4ai custom plan (${audienceLabel(p.audience)})`,
    ...e.lines.filter((l) => l.on).map((l) => `• ${l.label}: ${l.detail} = ${l.paise ? rupees(l.paise) : "free"}`),
    `Estimated total: ${totalRupees(e)} / month`,
    url,
  ].join("\n");
}
