// src/lib/costDashboard.ts — pure helpers of the owner's cost page (/admin/costs). No React, no network.
// IST calendar days and the date presets, the URL query, rupee / number formatting, feature labels + colours,
// and the numbers behind the daily chart. The API contract and the fetch live in ./costDashboardApi.

import type { CostByDay, CostByFeature } from "./costDashboardApi";

/* ───────────────────────── IST calendar days ───────────────────────── */

/** Inclusive range of calendar days (YYYY-MM-DD), read in IST (the backend groups usage by IST day). */
export interface DateRange { from: string; to: string }

const IST_OFFSET_MS = 330 * 60_000; // UTC+5:30, India has no daylight saving
const DAY_MS = 86_400_000;
const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** True for a real calendar day written YYYY-MM-DD ("2026-02-30" is not one). */
export function isIsoDay(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = ISO_DAY_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function dayIndex(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function addDays(iso: string, n: number): string {
  return new Date((dayIndex(iso) + n) * DAY_MS).toISOString().slice(0, 10);
}

/** Number of calendar days from `from` to `to`, both included (same day = 1). */
export function spanDays(from: string, to: string): number {
  return dayIndex(to) - dayIndex(from) + 1;
}

/** Today's calendar day in India, whatever time zone the browser is set to. */
export function istToday(now: Date | number = new Date()): string {
  const ms = typeof now === "number" ? now : now.getTime();
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Every day from `from` to `to` (both included). Empty when the range is invalid or longer than `limit` days. */
export function eachDay(from: string, to: string, limit = 400): string[] {
  if (!isIsoDay(from) || !isIsoDay(to) || from > to || spanDays(from, to) > limit) return [];
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/* ───────────────────────── presets, validation, URL ───────────────────────── */

export type PresetId = "7d" | "30d" | "month";
export type RangeChoice = PresetId | "custom";

export const PRESETS: readonly { id: PresetId; label: string }[] = [
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "month", label: "This month" },
];
export const DEFAULT_PRESET: PresetId = "30d";
/** Longest range the page asks for in one go. */
export const MAX_RANGE_DAYS = 366;

export const isPresetId = (v: unknown): v is PresetId => v === "7d" || v === "30d" || v === "month";

/** The days of a preset, counting today (IST). "Last 7 days" = today and the 6 days before it. */
export function presetRange(id: PresetId, today: string): DateRange {
  switch (id) {
    case "7d": return { from: addDays(today, -6), to: today };
    case "30d": return { from: addDays(today, -29), to: today };
    case "month": return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

/** Which button a range belongs to. `hint` (the preset the user clicked) wins when two presets cover the same days. */
export function detectPreset(range: DateRange, today: string, hint?: string | null): RangeChoice {
  const same = (id: PresetId) => {
    const r = presetRange(id, today);
    return r.from === range.from && r.to === range.to;
  };
  if (isPresetId(hint) && same(hint)) return hint;
  return PRESETS.find((p) => same(p.id))?.id ?? "custom";
}

/** A message for the user when the range cannot be asked for, else null. */
export function validateRange(from: string, to: string, today: string): string | null {
  if (!isIsoDay(from) || !isIsoDay(to)) return "Pick both dates.";
  if (from > to) return "The start date must be on or before the end date.";
  if (to > today) return "The end date can't be after today.";
  if (spanDays(from, to) > MAX_RANGE_DAYS) return `Pick at most ${MAX_RANGE_DAYS} days at a time.`;
  return null;
}

export interface CostQuery {
  range: DateRange;
  preset: RangeChoice;
  /** from / to came from the URL (else the default was used and the URL should be rewritten) */
  explicit: boolean;
  /** the URL had a from / to that could not be used */
  invalid: boolean;
}

/** `?from=YYYY-MM-DD&to=YYYY-MM-DD[&range=7d|30d|month]`; `?range=7d` alone also works. Anything unusable → last 30 days. */
export function parseCostQuery(params: URLSearchParams, today: string): CostQuery {
  const from = params.get("from");
  const to = params.get("to");
  const hint = params.get("range");
  if (from !== null || to !== null) {
    if (validateRange(from ?? "", to ?? "", today) === null) {
      const range = { from: from as string, to: to as string };
      return { range, preset: detectPreset(range, today, hint), explicit: true, invalid: false };
    }
    const range = presetRange(DEFAULT_PRESET, today);
    return { range, preset: DEFAULT_PRESET, explicit: false, invalid: true };
  }
  const id = isPresetId(hint) ? hint : DEFAULT_PRESET;
  return { range: presetRange(id, today), preset: id, explicit: false, invalid: false };
}

export function buildCostQuery(range: DateRange, choice: RangeChoice): URLSearchParams {
  const p = new URLSearchParams();
  if (choice !== "custom") p.set("range", choice);
  p.set("from", range.from);
  p.set("to", range.to);
  return p;
}

/* ───────────────────────── date + number text ───────────────────────── */

export const DASH = "—";

/** "25 Dec" */
export function formatDayShort(iso: string): string {
  if (!isIsoDay(iso)) return iso;
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

/** "25 Dec 2026", or "Fri, 25 Dec 2026" with the weekday. */
export function formatDayLong(iso: string, withWeekday = false): string {
  if (!isIsoDay(iso)) return iso;
  const text = `${formatDayShort(iso)} ${iso.slice(0, 4)}`;
  if (!withWeekday) return text;
  return `${WEEKDAYS[new Date(dayIndex(iso) * DAY_MS).getUTCDay()]}, ${text}`;
}

/** "26 Nov – 25 Dec 2026"; the year is repeated only when the two days are in different years. */
export function formatRangeLabel(range: DateRange): string {
  const { from, to } = range;
  if (!isIsoDay(from) || !isIsoDay(to)) return "";
  if (from === to) return formatDayLong(to);
  return from.slice(0, 4) === to.slice(0, 4)
    ? `${formatDayShort(from)} – ${formatDayLong(to)}`
    : `${formatDayLong(from)} – ${formatDayLong(to)}`;
}

/** "25 Dec 2026, 3:45 pm IST" for an ISO timestamp; "" when it cannot be read. */
export function formatGeneratedAt(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + IST_OFFSET_MS);
  const h = d.getUTCHours();
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${((h + 11) % 12) + 1}:${mm} ${h < 12 ? "am" : "pm"} IST`;
}

const RUPEES = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const RUPEES_FINE = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const WHOLE = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** "₹1,234.50" (Indian digit grouping: ₹12,34,567.00). */
export function formatInr(v: unknown): string {
  if (!isNum(v)) return DASH;
  const body = RUPEES.format(Math.abs(v));
  return `${v < 0 && body !== "0.00" ? "-" : ""}₹${body}`;
}

/** A cost per call is often a fraction of a rupee, so below ₹1 it shows 4 decimals ("₹0.0123"). */
export function formatInrPerCall(v: unknown): string {
  if (!isNum(v)) return DASH;
  const a = Math.abs(v);
  if (a >= 1 || a === 0) return formatInr(v);
  if (a < 0.0001) return `${v < 0 ? "-" : ""}<₹0.0001`;
  return `${v < 0 ? "-" : ""}₹${RUPEES_FINE.format(a)}`;
}

/** Short rupee text for chart axes: ₹12.5, ₹1.2k, ₹3L, ₹1.5Cr. */
export function formatInrCompact(v: unknown): string {
  if (!isNum(v)) return DASH;
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)));
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7, 1)}Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5, 1)}L`;
  if (a >= 1e3) return `${sign}₹${trim(a / 1e3, 1)}k`;
  return `${sign}₹${trim(a, a < 10 ? 2 : 1)}`;
}

/** Whole number in Indian grouping: 12,34,567. */
export function formatCount(v: unknown): string {
  return isNum(v) ? WHOLE.format(v) : DASH;
}

/** `part` as a share of `total`: "46.3%"; "—" when there is no total to compare with. */
export function formatPercent(part: number, total: number): string {
  if (!isNum(part) || !isNum(total) || total <= 0) return DASH;
  if (part > 0 && (part / total) * 100 < 0.05) return "<0.1%";
  return `${Number(((part / total) * 100).toFixed(1))}%`;
}

/** Cost of one call. null when there were no calls (never NaN or Infinity). */
export function costPerCall(cost: number, calls: number): number | null {
  if (!isNum(cost) || !isNum(calls) || calls <= 0) return null;
  return cost / calls;
}

/* ───────────────────────── features: labels + colours ───────────────────────── */

/** Used when the backend sends a feature without a label. */
export const FEATURE_LABELS: Record<string, string> = {
  paper_generator: "Paper generator",
  regenerate_question: "Regenerate question",
  test_checker: "Test checker",
  answer_key: "Answer key",
  voice_agent: "Voice agent",
  practice: "Practice",
  pyq_extract: "PYQ extraction",
  other: "Other",
};

/** Colours of the chart and the table swatches; each has at least 3:1 contrast on white. */
export const FEATURE_COLORS: Record<string, string> = {
  paper_generator: "#4f46e5",
  regenerate_question: "#0284c7",
  test_checker: "#059669",
  answer_key: "#d97706",
  voice_agent: "#7c3aed",
  practice: "#e11d48",
  pyq_extract: "#0d9488",
  other: "#64748b",
};
const EXTRA_COLORS = ["#a21caf", "#65a30d", "#c2410c", "#0e7490", "#be185d", "#4d7c0f"];

/** "some_new_feature" → "Some new feature" */
export function humanize(key: string): string {
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

/** The backend's label, else our name for a known feature, else the key made readable. */
export function featureLabel(feature: string, label?: string | null): string {
  const given = typeof label === "string" ? label.trim() : "";
  if (given) return given;
  const key = (feature ?? "").trim();
  return FEATURE_LABELS[key] ?? (humanize(key) || FEATURE_LABELS.other);
}

/** A feature the page has never heard of still gets one steady colour. */
export function featureColor(feature: string): string {
  if (FEATURE_COLORS[feature]) return FEATURE_COLORS[feature];
  let h = 0;
  for (let i = 0; i < feature.length; i++) h = (h * 31 + feature.charCodeAt(i)) >>> 0;
  return EXTRA_COLORS[h % EXTRA_COLORS.length];
}

/** feature key → label, from the by-feature rows (the by-day rows carry no label). */
export function featureLabelMap(rows: readonly CostByFeature[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) out[r.feature] = featureLabel(r.feature, r.label);
  return out;
}

/* ───────────────────────── sorting + picking ───────────────────────── */

/** Copy sorted by cost; equal costs fall back to the name, A to Z. */
export function sortByCost<T extends { cost_inr: number }>(
  rows: readonly T[],
  dir: "asc" | "desc" = "desc",
  name: (row: T) => string = () => "",
): T[] {
  const sign = dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => sign * (a.cost_inr - b.cost_inr) || name(a).localeCompare(name(b)));
}

export function topN<T extends { cost_inr: number }>(rows: readonly T[], n = 10, name?: (row: T) => string): T[] {
  return sortByCost(rows, "desc", name).slice(0, n);
}

/** Model rows that did something: a row with 0 calls and ₹0 (the "unknown" bucket) is left out. */
export function usedModels<T extends { calls: number; cost_inr: number }>(rows: readonly T[]): T[] {
  return rows.filter((r) => r.calls > 0 || r.cost_inr > 0);
}

/** The feature with the highest spend; null when nothing was spent. */
export function mostExpensiveFeature(rows: readonly CostByFeature[]): CostByFeature | null {
  const top = sortByCost(rows, "desc", (r) => featureLabel(r.feature, r.label))[0];
  return top && top.cost_inr > 0 ? top : null;
}

/* ───────────────────────── daily chart ───────────────────────── */

/** One bar of the chart. Feature columns are named by seriesKey(feature), so no feature can clash with day / total. */
export interface DailyRow { day: string; total: number; [column: string]: number | string }

export interface DailySeries {
  /** feature keys, bottom of the stack first */
  features: string[];
  /** one row per day, in order; days with no usage are zero rows */
  rows: DailyRow[];
  total: number;
  /** the most expensive day (the earliest if tied); null when nothing was spent */
  peak: { day: string; total: number } | null;
}

export const seriesKey = (feature: string) => `cost:${feature}`;

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Pivot the by-day rows into one row per day. Every day of the range is on the axis (empty days stay empty),
 * plus any day the data has outside it. Stack order: `featureOrder` first (the by-feature table, biggest first),
 * then any other feature by its cost.
 */
export function buildDailySeries(byDay: readonly CostByDay[], range: DateRange, featureOrder: readonly string[] = []): DailySeries {
  const perDay = new Map<string, Map<string, number>>();
  const perFeature = new Map<string, number>();
  for (const r of byDay) {
    if (!isIsoDay(r.day)) continue;
    const f = r.feature || "other";
    const cost = isNum(r.cost_inr) ? r.cost_inr : 0;
    let m = perDay.get(r.day);
    if (!m) perDay.set(r.day, (m = new Map()));
    m.set(f, (m.get(f) ?? 0) + cost);
    perFeature.set(f, (perFeature.get(f) ?? 0) + cost);
  }

  const features: string[] = [];
  for (const f of featureOrder) if (perFeature.has(f) && !features.includes(f)) features.push(f);
  [...perFeature.keys()]
    .filter((f) => !features.includes(f))
    .sort((a, b) => (perFeature.get(b) ?? 0) - (perFeature.get(a) ?? 0) || a.localeCompare(b))
    .forEach((f) => features.push(f));

  const days = new Set<string>([...perDay.keys(), ...eachDay(range.from, range.to)]);
  const rows: DailyRow[] = [];
  let total = 0;
  let peak: DailySeries["peak"] = null;
  for (const day of [...days].sort()) {
    const m = perDay.get(day);
    const row: DailyRow = { day, total: 0 };
    let dayTotal = 0;
    for (const f of features) {
      const v = round6(m?.get(f) ?? 0);
      row[seriesKey(f)] = v;
      dayTotal += v;
    }
    row.total = round6(dayTotal);
    total += row.total;
    if (row.total > 0 && (!peak || row.total > peak.total)) peak = { day, total: row.total };
    rows.push(row);
  }
  return { features, rows, total: round6(total), peak };
}

/** The sentence a screen reader gets for the chart (the chart itself is a picture). */
export function chartSummary(series: DailySeries, range: DateRange, labels: Record<string, string> = {}): string {
  const where = formatRangeLabel(range);
  const head = `Stacked bar chart of daily cost by feature${where ? `, ${where}` : ""}.`;
  if (!series.peak) return `${head} No cost in this range.`;
  const names = series.features.map((f) => labels[f] ?? featureLabel(f)).join(", ");
  return `${head} Total ${formatInr(series.total)}. Highest day ${formatDayLong(series.peak.day)}: ${formatInr(series.peak.total)}. Features: ${names}.`;
}
