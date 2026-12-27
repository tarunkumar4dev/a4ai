// src/lib/costDashboardApi.ts — GET /api/v1/admin/costs (the owner's cost page).
// The contract as types, a tolerant parser (missing arrays / nulls / numeric strings never crash the page),
// the fetch (same base URL + Supabase JWT as every other backend call) and a per-range in-memory cache.

import { backendUrl } from "@/lib/apiBase";
import { isIsoDay, type DateRange } from "./costDashboard";

export const COST_ENDPOINT = "/v1/admin/costs";

export interface CostTotals { calls: number; input_tokens: number; output_tokens: number; cost_inr: number }
export interface CostByFeature extends CostTotals { feature: string; label: string; cost_per_call_inr: number }
export interface CostByDay { day: string; feature: string; calls: number; cost_inr: number }
export interface CostByModel extends CostTotals { model: string }
export interface CostInstitute { institute_id: string; name: string; calls: number; cost_inr: number }
export interface CostTeacher { teacher_id: string; name: string; institute_name: string; calls: number; cost_inr: number }

export interface CostReport {
  currency: "INR";
  from: string;
  to: string;
  generated_at: string;
  totals: CostTotals;
  by_feature: CostByFeature[];
  by_day: CostByDay[];
  by_model: CostByModel[];
  top_institutes: CostInstitute[];
  top_teachers: CostTeacher[];
  unattributed_cost_inr: number;
}

/** unauthenticated = 401 (log in), forbidden = 403 (not allowed) */
export type CostErrorKind = "unauthenticated" | "forbidden" | "network" | "server" | "bad_response";

export class CostApiError extends Error {
  kind: CostErrorKind;
  status: number | null;
  constructor(kind: CostErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = "CostApiError";
    this.kind = kind;
    this.status = status;
  }
}

/* ───────────── parsing ───────────── */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A finite number from a number or a numeric string (Decimal fields often arrive as "12.50"); else null. */
function maybeNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
const num = (v: unknown): number => maybeNum(v) ?? 0;
const text = (v: unknown): string =>
  typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** "2026-12-01" from "2026-12-01" or "2026-12-01T00:00:00+05:30"; "" when it is no day. */
function dayOf(v: unknown): string {
  const m = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(text(v));
  return m && isIsoDay(m[1]) ? m[1] : "";
}

function parseTotals(r: Record<string, unknown>): CostTotals {
  return { calls: num(r.calls), input_tokens: num(r.input_tokens), output_tokens: num(r.output_tokens), cost_inr: num(r.cost_inr) };
}

/** Turn the JSON body into a CostReport. `requested` fills from / to when the reply has none. */
export function parseCostReport(raw: unknown, requested?: DateRange): CostReport {
  if (!isObj(raw)) throw new CostApiError("bad_response", "The server sent a reply this page can't read.");
  const currency = text(raw.currency);
  if (currency && currency.toUpperCase() !== "INR") {
    throw new CostApiError("bad_response", `Costs came back in ${currency}; this page only shows rupees.`);
  }
  const by_feature: CostByFeature[] = rows(raw.by_feature).map((r) => {
    const t = parseTotals(r);
    const given = maybeNum(r.cost_per_call_inr);
    return {
      feature: text(r.feature) || "other",
      label: text(r.label),
      ...t,
      cost_per_call_inr: given ?? (t.calls > 0 ? t.cost_inr / t.calls : 0),
    };
  });
  const by_day: CostByDay[] = [];
  for (const r of rows(raw.by_day)) {
    const day = dayOf(r.day);
    if (day) by_day.push({ day, feature: text(r.feature) || "other", calls: num(r.calls), cost_inr: num(r.cost_inr) });
  }
  const totals: CostTotals = isObj(raw.totals)
    ? parseTotals(raw.totals)
    : by_feature.reduce<CostTotals>(
        (a, f) => ({
          calls: a.calls + f.calls,
          input_tokens: a.input_tokens + f.input_tokens,
          output_tokens: a.output_tokens + f.output_tokens,
          cost_inr: a.cost_inr + f.cost_inr,
        }),
        { calls: 0, input_tokens: 0, output_tokens: 0, cost_inr: 0 },
      );
  return {
    currency: "INR",
    from: dayOf(raw.from) || requested?.from || "",
    to: dayOf(raw.to) || requested?.to || "",
    generated_at: text(raw.generated_at),
    totals,
    by_feature,
    by_day,
    by_model: rows(raw.by_model).map((r) => ({ model: text(r.model) || "unknown", ...parseTotals(r) })),
    top_institutes: rows(raw.top_institutes).map((r) => ({
      institute_id: text(r.institute_id), name: text(r.name), calls: num(r.calls), cost_inr: num(r.cost_inr),
    })),
    top_teachers: rows(raw.top_teachers).map((r) => ({
      teacher_id: text(r.teacher_id), name: text(r.name), institute_name: text(r.institute_name),
      calls: num(r.calls), cost_inr: num(r.cost_inr),
    })),
    unattributed_cost_inr: num(raw.unattributed_cost_inr),
  };
}

/* ───────────── fetch ───────────── */

export interface FetchDeps {
  getToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
}

/** The session lives in the "@/lib/supabaseClient" client (same as src/lib/api.ts). */
async function defaultGetToken(): Promise<string | null> {
  const { supabase } = await import("@/lib/supabaseClient");
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

async function detailOf(res: Response): Promise<string> {
  try {
    const j = await res.json();
    return typeof j?.detail === "string" ? j.detail : "";
  } catch {
    return "";
  }
}

export async function fetchCostReport(range: DateRange, deps: FetchDeps = {}): Promise<CostReport> {
  const token = await (deps.getToken ?? defaultGetToken)().catch(() => null);
  if (!token) throw new CostApiError("unauthenticated", "Please log in to see costs.", 401);
  const url = `${backendUrl(COST_ENDPOINT)}?${new URLSearchParams({ from: range.from, to: range.to })}`;
  const doFetch = deps.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
    });
  } catch {
    throw new CostApiError("network", "Couldn't reach the server. Check your internet and try again.");
  }
  if (res.status === 401) throw new CostApiError("unauthenticated", "Please log in again to see costs.", 401);
  if (res.status === 403) throw new CostApiError("forbidden", "Not allowed.", 403);
  if (!res.ok) {
    const detail = res.status < 500 ? await detailOf(res) : "";
    throw new CostApiError("server", detail || `The server had a problem (error ${res.status}). Try again in a moment.`, res.status);
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new CostApiError("bad_response", "The server sent a reply this page can't read.", res.status);
  }
  return parseCostReport(body, range);
}

/* ───────────── per-range cache (lives as long as the page) ───────────── */

export class CostReportCache {
  private done = new Map<string, CostReport>();
  private pending = new Map<string, Promise<CostReport>>();

  static key(r: DateRange): string { return `${r.from}|${r.to}`; }

  peek(r: DateRange): CostReport | undefined { return this.done.get(CostReportCache.key(r)); }

  /** Cached report, or the request already running for this range, else a new one. `force` always asks again. A failure is never kept. */
  load(r: DateRange, loader: () => Promise<CostReport>, force = false): Promise<CostReport> {
    const key = CostReportCache.key(r);
    if (!force) {
      const hit = this.done.get(key);
      if (hit) return Promise.resolve(hit);
      const running = this.pending.get(key);
      if (running) return running;
    }
    const p: Promise<CostReport> = loader().then(
      (report) => {
        if (this.pending.get(key) === p) { this.pending.delete(key); this.done.set(key, report); }
        return report;
      },
      (err) => {
        if (this.pending.get(key) === p) this.pending.delete(key);
        throw err;
      },
    );
    this.pending.set(key, p);
    return p;
  }

  clear(): void { this.done.clear(); this.pending.clear(); }
}
