// The backend's "your plan doesn't allow this" answer (403, app/core/quota.py → refusal()), read in one place.
// Every upgrade card / toast is built from this payload; limits themselves live only in the database (entitlements).

export interface PlanUpgrade {
  slug: string;
  name: string | null;
  price_paise: number;
  extra_paise?: number;
  /** per month; -1 = unlimited */
  limit: number;
}

export interface PlanLimit {
  /** feature_locked = the plan doesn't include this at all (limit 0) */
  code: "limit_reached" | "feature_locked";
  feature_key: string;
  feature: string;
  limit: number;
  used: number;
  plan: string | null;
  resets_at: string | null;
  upgrade_to: PlanUpgrade | null;
}

const FEATURE_NAMES: Record<string, string> = { test_generated: "Test papers & worksheets" };
/** Plans sold on /payment; everything else is arranged from the pricing page. */
const CHECKOUT_PLANS = new Set(["starter", "pro"]);

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The refusal inside an error `detail`, or null when the error is about something else. */
export function parsePlanLimit(detail: unknown): PlanLimit | null {
  if (!detail || typeof detail !== "object") return null;
  const d = detail as Record<string, any>;
  // `error` alone = a backend from before `code` existed
  if (d.code !== "limit_reached" && d.code !== "feature_locked" && d.error !== "limit_reached") return null;
  const limit = num(d.limit);
  const used = num(d.used);
  if (limit === null || used === null) return null;
  const key = typeof d.feature_key === "string" ? d.feature_key : "test_generated";
  const up = d.upgrade_to;
  return {
    code: limit === 0 ? "feature_locked" : "limit_reached",
    feature_key: key,
    feature: d.feature || FEATURE_NAMES[key] || "This feature",
    limit,
    used,
    plan: d.plan ?? null,
    resets_at: d.resets_at ?? null,
    upgrade_to: up && typeof up.slug === "string" && num(up.limit) !== null ? (up as PlanUpgrade) : null,
  };
}

/** Readable text of an error `detail` of any shape. Backend messages may be "Hinglish / English": the app is English. */
export function detailText(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail.trim() || fallback;
  const message = (detail as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.trim() ? message.split(" / ").pop()!.trim() : fallback;
}

export class PlanLimitError extends Error {
  constructor(public readonly limit: PlanLimit) {
    const t = planLimitText(limit);
    super(`${t.title}. ${t.body}`);
    this.name = "PlanLimitError";
  }
}

/** The Error to throw for a failed backend reply (its parsed JSON body). */
export function backendError(body: any, fallback: string): Error {
  const limit = parsePlanLimit(body?.detail);
  return limit ? new PlanLimitError(limit) : new Error(detailText(body?.detail ?? body?.error, fallback));
}

/** The plan refusal carried by any error our API clients throw, or null. */
export function planLimitOf(err: unknown): PlanLimit | null {
  const limit = (err as { limit?: PlanLimit | null } | null)?.limit;
  return limit && typeof limit === "object" && typeof limit.feature_key === "string" ? limit : null;
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;

export function planLimitText(l: PlanLimit): { title: string; body: string; action: string } {
  const up = l.upgrade_to;
  const name = up ? up.name || up.slug : null;
  const action = up ? `Upgrade to ${name} (${rupees(up.price_paise)}/month)` : "See plans";
  if (l.code === "feature_locked") {
    return {
      title: "Not in your plan yet",
      body: `You should also try: ${l.feature}.${up ? ` It comes with the ${name} plan.` : ""}`,
      action,
    };
  }
  const resets = l.resets_at ? new Date(l.resets_at) : null;
  const parts = [`${l.feature}: ${l.used} of ${l.limit} used this month.`];
  if (up) parts.push(up.limit === -1 ? `${name} has no monthly limit.` : `${name} gives you ${up.limit} a month.`);
  if (resets && !Number.isNaN(resets.getTime())) {
    const day = resets.toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
    parts.push(`Your limit resets on ${day}.`);
  }
  return { title: "Monthly limit reached", body: parts.join(" "), action };
}

export function upgradePath(l: PlanLimit): string {
  const slug = l.upgrade_to?.slug;
  return slug && CHECKOUT_PLANS.has(slug) ? `/payment?plan=${slug}&cycle=monthly` : "/pricing";
}

// ── The meter shown on the dashboard ────────────────────────────────────────

export interface Meter { used: number; limit: number }

/** "2/2 tests used" exactly as the server counts it. null = not known (yet), never a guess. */
export function meterText(m: Meter | null): string | null {
  if (!m) return null;
  return m.limit < 0 ? `${m.used} tests used · no monthly limit` : `${m.used}/${m.limit} tests used`;
}

export function meterPercent(m: Meter | null): number {
  if (!m || m.limit < 0) return 0;
  return m.limit === 0 ? 100 : Math.min(100, (m.used / m.limit) * 100);
}

const USAGE_CHANGED = "a4ai:usage-changed";
/** Call after a counted action (or a refusal): every open meter reads the server again. */
export const usageChanged = () => window.dispatchEvent(new Event(USAGE_CHANGED));
export function onUsageChanged(fn: () => void): () => void {
  window.addEventListener(USAGE_CHANGED, fn);
  return () => window.removeEventListener(USAGE_CHANGED, fn);
}
