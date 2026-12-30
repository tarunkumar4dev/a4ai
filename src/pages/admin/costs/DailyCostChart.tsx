// Stacked bar chart: cost per day, one colour per feature. The picture gets one sentence as its accessible name.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  buildDailySeries, chartSummary, featureColor, featureLabel, formatDayLong, formatDayShort, formatInr, formatInrCompact,
  seriesKey, type DailyRow, type DailySeries,
} from "@/lib/costDashboard";
import type { CostReport } from "@/lib/costDashboardApi";

function CostTooltip({ active, payload, series, labels }: { active?: boolean; payload?: { payload: DailyRow }[]; series: DailySeries; labels: Record<string, string> }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  const lines = series.features.filter((f) => Number(row[seriesKey(f)]) > 0);
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-900/95 px-3 py-2 text-xs text-white shadow-lg">
      <p className="mb-1 font-bold text-slate-200">{formatDayLong(row.day, true)}</p>
      {lines.map((f) => (
        <p key={f} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: featureColor(f) }} aria-hidden="true" />
            {labels[f] ?? featureLabel(f)}
          </span>
          <span className="tabular-nums">{formatInr(row[seriesKey(f)])}</span>
        </p>
      ))}
      <p className="mt-1 flex justify-between gap-4 border-t border-slate-600 pt-1 font-bold">
        <span>Total</span><span className="tabular-nums">{formatInr(row.total)}</span>
      </p>
    </div>
  );
}

export default function DailyCostChart({ report, labels }: { report: CostReport; labels: Record<string, string> }) {
  const order = [...report.by_feature].sort((a, b) => b.cost_inr - a.cost_inr).map((f) => f.feature);
  const series = buildDailySeries(report.by_day, { from: report.from, to: report.to }, order);
  const summary = chartSummary(series, { from: report.from, to: report.to }, labels);
  return (
    <div>
      <div role="img" aria-label={summary} className="h-[300px] w-full sm:h-[340px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={series.rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="rgba(148,163,184,0.25)" />
            <XAxis dataKey="day" tickFormatter={formatDayShort} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} minTickGap={14} />
            <YAxis tickFormatter={formatInrCompact} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} width={56} />
            <Tooltip cursor={{ fill: "rgba(148,163,184,0.12)" }} content={<CostTooltip series={series} labels={labels} />} />
            {series.features.map((f) => (
              <Bar key={f} dataKey={seriesKey(f)} name={labels[f] ?? featureLabel(f)} stackId="cost" fill={featureColor(f)}
                stroke="#ffffff" strokeWidth={0.5} maxBarSize={28} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Colour key">
        {series.features.map((f) => (
          <li key={f} className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: featureColor(f) }} aria-hidden="true" />
            {labels[f] ?? featureLabel(f)}
          </li>
        ))}
      </ul>
    </div>
  );
}
