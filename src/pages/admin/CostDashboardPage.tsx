// /admin/costs — what each feature spends on model calls, per day, model, institute and teacher.
// Route guard: RoleRoute 'admin' (an INSTITUTE admin passes it). The real gate is the backend: it answers 403 to
// everyone but the platform admin, and this page then shows the "not allowed" state.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Activity, Calculator, Flame, IndianRupee, LogIn, RefreshCw, ShieldAlert } from "lucide-react";
import { rememberRedirectAfterLogin } from "@/lib/authHelpers";
import {
  PRESETS, buildCostQuery, costPerCall, featureLabelMap, formatCount, formatGeneratedAt, formatInr, formatInrPerCall,
  formatPercent, formatRangeLabel, istToday, mostExpensiveFeature, presetRange, validateRange, featureLabel,
  type DateRange, type PresetId, type RangeChoice, parseCostQuery,
} from "@/lib/costDashboard";
import { CostApiError, CostReportCache, fetchCostReport, type CostReport } from "@/lib/costDashboardApi";
import DailyCostChart from "./costs/DailyCostChart";
import { FeatureTable, InstituteTable, ModelTable, Panel, TeacherTable, UnattributedLine } from "./costs/CostTables";

type Load =
  | { status: "loading" }
  | { status: "ok"; report: CostReport }
  | { status: "error"; error: CostApiError };

const chip = "inline-flex min-h-[40px] items-center rounded-xl border px-3.5 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2";
const chipOn = `${chip} border-slate-900 bg-slate-900 text-white`;
const chipOff = `${chip} border-slate-300 bg-white text-slate-800 hover:bg-slate-50`;

function Tile({ icon, label, value, sub, id }: { icon: ReactNode; label: string; value: string; sub: string; id: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <dt className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">{icon}{label}</dt>
      <dd data-testid={id} className="mt-1 break-words text-2xl font-extrabold tabular-nums text-slate-900">{value}</dd>
      <dd className="mt-0.5 text-xs text-slate-600">{sub}</dd>
    </div>
  );
}

function Tiles({ report, labels }: { report: CostReport; labels: Record<string, string> }) {
  const t = report.totals;
  const top = mostExpensiveFeature(report.by_feature);
  const perCall = costPerCall(t.cost_inr, t.calls);
  return (
    <section aria-label="Summary">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile id="tile-total" icon={<IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />} label="Total cost" value={formatInr(t.cost_inr)} sub={formatRangeLabel(report)} />
        <Tile id="tile-calls" icon={<Activity className="h-3.5 w-3.5" aria-hidden="true" />} label="Model calls" value={formatCount(t.calls)}
          sub={`${formatCount(t.input_tokens)} tokens in, ${formatCount(t.output_tokens)} out`} />
        <Tile id="tile-per-call" icon={<Calculator className="h-3.5 w-3.5" aria-hidden="true" />} label="Cost per call" value={formatInrPerCall(perCall)}
          sub={perCall === null ? "No calls in this range" : "Total cost divided by calls"} />
        <Tile id="tile-top" icon={<Flame className="h-3.5 w-3.5" aria-hidden="true" />} label="Most expensive feature"
          value={top ? (labels[top.feature] ?? featureLabel(top.feature, top.label)) : "—"}
          sub={top ? `${formatInr(top.cost_inr)} · ${formatPercent(top.cost_inr, t.cost_inr)} of the total` : "Nothing spent in this range"} />
      </dl>
    </section>
  );
}

function Skeleton() {
  const bar = "animate-pulse rounded-2xl bg-slate-200/70";
  return (
    <div aria-busy="true" className="space-y-4">
      <p role="status" className="text-sm text-slate-600">Loading costs…</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className={`${bar} h-24`} />)}</div>
      <div className={`${bar} h-72`} />
      <div className={`${bar} h-48`} />
    </div>
  );
}

function ErrorPanel({ error, onRetry }: { error: CostApiError; onRetry: () => void }) {
  const box = "mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm";
  if (error.kind === "forbidden") {
    return (
      <div role="alert" className={box}>
        <ShieldAlert className="mx-auto h-8 w-8 text-slate-700" aria-hidden="true" />
        <h2 className="mt-2 text-lg font-bold text-slate-900">Not allowed</h2>
        <p className="mt-1 text-sm text-slate-700">Only the owner can see model costs. Your account does not have this access.</p>
      </div>
    );
  }
  if (error.kind === "unauthenticated") {
    return (
      <div role="alert" className={box}>
        <LogIn className="mx-auto h-8 w-8 text-slate-700" aria-hidden="true" />
        <h2 className="mt-2 text-lg font-bold text-slate-900">Please log in again</h2>
        <p className="mt-1 text-sm text-slate-700">Your session has ended.</p>
        <Link to="/login" onClick={rememberRedirectAfterLogin} className={`${chipOn} mt-4`}>Log in</Link>
      </div>
    );
  }
  return (
    <div role="alert" className={box}>
      <h2 className="text-lg font-bold text-slate-900">Couldn't load costs</h2>
      <p className="mt-1 text-sm text-slate-700">{error.message}</p>
      <button type="button" onClick={onRetry} className={`${chipOn} mt-4`}>Try again</button>
    </div>
  );
}

function RangeControls({ range, choice, today, onPreset, onCustom }: {
  range: DateRange; choice: RangeChoice; today: string; onPreset: (id: PresetId) => void; onCustom: (r: DateRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange>(range);
  const [error, setError] = useState<string | null>(null);
  const toggle = () => { if (!open) { setDraft(range); setError(null); } setOpen(!open); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const msg = validateRange(draft.from, draft.to, istToday());
    setError(msg);
    if (!msg) onCustom(draft);
  };
  const input = "mt-1 block min-h-[40px] rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900";
  return (
    <section aria-label="Date range" className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Date range presets" className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" aria-pressed={choice === p.id} className={choice === p.id ? chipOn : chipOff}
              onClick={() => { setOpen(false); onPreset(p.id); }}>{p.label}</button>
          ))}
          <button type="button" aria-pressed={choice === "custom"} aria-expanded={open} aria-controls="cost-custom-range"
            className={choice === "custom" || open ? chipOn : chipOff} onClick={toggle}>Custom</button>
        </div>
        <p data-testid="range-label" className="text-sm text-slate-700 sm:ml-auto">Showing {formatRangeLabel(range)} (IST)</p>
      </div>
      {open && (
        <form id="cost-custom-range" aria-label="Custom date range" onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3 border-t border-slate-200 pt-3">
          <label className="text-xs font-semibold text-slate-700">From
            <input type="date" className={input} value={draft.from} max={today} aria-invalid={!!error}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          </label>
          <label className="text-xs font-semibold text-slate-700">To
            <input type="date" className={input} value={draft.to} max={today} aria-invalid={!!error}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          </label>
          <button type="submit" className={chipOn}>Apply</button>
          {error && <p role="alert" className="w-full text-sm font-semibold text-red-700">{error}</p>}
        </form>
      )}
    </section>
  );
}

export default function CostDashboardPage() {
  const [params, setParams] = useSearchParams();
  const today = useMemo(() => istToday(), []);
  const query = useMemo(() => parseCostQuery(params, today), [params, today]);
  const [notice, setNotice] = useState<string | null>(query.invalid ? "That date range could not be used, so the last 30 days are shown." : null);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const cache = useRef<CostReportCache>();
  if (!cache.current) cache.current = new CostReportCache();
  const force = useRef(false);

  useEffect(() => {
    const prev = document.title;
    document.title = "Model costs | a4ai";
    return () => { document.title = prev; };
  }, []);

  // no usable range in the URL: write the one in use, so the address can be shared
  useEffect(() => {
    if (!query.explicit) setParams(buildCostQuery(query.range, query.preset), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { from, to } = query.range;
  useEffect(() => {
    let live = true;
    const range = { from, to };
    const forced = force.current;
    force.current = false;
    const hit = forced ? undefined : cache.current!.peek(range);
    if (hit) { setLoad({ status: "ok", report: hit }); return; }
    setLoad({ status: "loading" });
    cache.current!.load(range, () => fetchCostReport(range), forced)
      .then((report) => { if (live) setLoad({ status: "ok", report }); })
      .catch((err) => {
        if (!live) return;
        setLoad({ status: "error", error: err instanceof CostApiError ? err : new CostApiError("server", "Something went wrong. Try again.") });
      });
    return () => { live = false; };
  }, [from, to, tick]);

  const choose = (range: DateRange, choice: RangeChoice) => { setNotice(null); setParams(buildCostQuery(range, choice)); };
  const retry = () => { force.current = true; setTick((n) => n + 1); };

  const report = load.status === "ok" ? load.report : null;
  const labels = useMemo(() => (report ? featureLabelMap(report.by_feature) : {}), [report]);
  const blocked = load.status === "error" && (load.error.kind === "forbidden" || load.error.kind === "unauthenticated");
  const empty = report && report.totals.calls === 0 && report.by_feature.length === 0 && report.by_day.length === 0;

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-50 to-white p-4 md:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Model costs</h1>
            <p className="mt-0.5 max-w-2xl text-sm text-slate-600">
              What each feature spends on model calls, by day, by model, and by institute and teacher. Amounts are in rupees; days are IST.
            </p>
          </div>
          {!blocked && (
            <div className="flex items-center gap-3">
              {report && formatGeneratedAt(report.generated_at) && <p className="text-xs text-slate-600">Updated {formatGeneratedAt(report.generated_at)}</p>}
              <button type="button" onClick={retry} disabled={load.status === "loading"} className={`${chipOff} gap-1.5 disabled:opacity-50`}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />Refresh
              </button>
            </div>
          )}
        </header>

        {!blocked && (
          <RangeControls range={query.range} choice={query.preset} today={today}
            onPreset={(id) => choose(presetRange(id, istToday()), id)} onCustom={(r) => choose(r, "custom")} />
        )}
        {notice && <p role="status" className="text-sm font-semibold text-amber-800">{notice}</p>}

        {load.status === "loading" && <Skeleton />}
        {load.status === "error" && <ErrorPanel error={load.error} onRetry={retry} />}
        {report && (
          <>
            <Tiles report={report} labels={labels} />
            {empty ? (
              <div role="status" className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                <h2 className="text-base font-bold text-slate-900">No model calls in this range</h2>
                <p className="mt-1 text-sm text-slate-600">Try a longer range.</p>
              </div>
            ) : (
              <>
                <Panel id="cost-daily" title="Daily cost by feature">
                  <DailyCostChart report={report} labels={labels} />
                </Panel>
                <FeatureTable report={report} labels={labels} />
                <ModelTable report={report} />
                <div className="grid gap-5 xl:grid-cols-2">
                  <InstituteTable report={report} />
                  <TeacherTable report={report} />
                </div>
                <UnattributedLine report={report} />
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}
