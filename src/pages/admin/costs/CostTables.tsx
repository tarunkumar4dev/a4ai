// The tables of the cost page. Every table is named by its heading (aria-labelledby) and has real column headers.
import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  featureColor, featureLabel, formatCount, formatInr, formatInrPerCall, formatPercent, sortByCost, topN, costPerCall, usedModels,
} from "@/lib/costDashboard";
import type { CostReport } from "@/lib/costDashboardApi";

type Dir = "asc" | "desc";
interface Col<T> {
  header: string;
  right?: boolean;
  /** token columns: hidden on a phone so Cost stays on screen (the totals are in the Summary tiles) */
  wide?: boolean;
  cell: (row: T) => ReactNode;
  /** the sortable column: current direction + toggle */
  sort?: { dir: Dir; toggle: () => void };
}

const th = "h-10 px-3 text-xs font-semibold uppercase tracking-wide text-slate-600";
const td = "px-3 py-2.5 text-sm text-slate-800";

function DataTable<T>({ headingId, cols, data, rowKey, empty }: {
  headingId: string; cols: Col<T>[]; data: T[]; rowKey: (row: T, i: number) => string; empty: string;
}) {
  return (
    <Table aria-labelledby={headingId}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {cols.map((c) => (
            <TableHead key={c.header} scope="col" className={`${th} ${c.right ? "text-right" : ""} ${c.wide ? "hidden sm:table-cell" : ""}`}
              aria-sort={c.sort ? (c.sort.dir === "desc" ? "descending" : "ascending") : undefined}>
              {c.sort ? (
                <button type="button" onClick={c.sort.toggle}
                  className="inline-flex items-center gap-1 rounded uppercase tracking-wide focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
                  {c.header}
                  {c.sort.dir === "desc" ? <ArrowDown className="h-3 w-3" aria-hidden="true" /> : <ArrowUp className="h-3 w-3" aria-hidden="true" />}
                </button>
              ) : c.header}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.length === 0 ? (
          <TableRow className="hover:bg-transparent">
            <TableCell colSpan={cols.length} className="px-3 py-6 text-center text-sm text-slate-600">{empty}</TableCell>
          </TableRow>
        ) : data.map((row, i) => (
          <TableRow key={rowKey(row, i)}>
            {cols.map((c, ci) => ci === 0
              ? <TableHead key={c.header} scope="row" className={`h-auto ${td} font-medium`}>{c.cell(row)}</TableHead>
              : <TableCell key={c.header} className={`${td} tabular-nums ${c.right ? "text-right" : ""} ${c.wide ? "hidden sm:table-cell" : ""}`}>{c.cell(row)}</TableCell>)}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function Panel({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 id={id} className="text-base font-bold text-slate-900">{title}</h2>
      {hint && <p className="mt-0.5 text-xs text-slate-600">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function FeatureTable({ report, labels }: { report: CostReport; labels: Record<string, string> }) {
  const [dir, setDir] = useState<Dir>("desc");
  const total = report.totals.cost_inr;
  const data = sortByCost(report.by_feature, dir, (r) => labels[r.feature] ?? featureLabel(r.feature, r.label));
  return (
    <Panel id="cost-by-feature" title="Cost by feature" hint="Sorted by cost. Use the Cost heading to flip the order.">
      <DataTable headingId="cost-by-feature" data={data} rowKey={(r) => r.feature} empty="No model calls in this range."
        cols={[
          { header: "Feature", cell: (r) => (
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: featureColor(r.feature) }} aria-hidden="true" />
              {labels[r.feature] ?? featureLabel(r.feature, r.label)}
            </span>) },
          { header: "Calls", right: true, cell: (r) => formatCount(r.calls) },
          { header: "Cost (₹)", right: true, sort: { dir, toggle: () => setDir(dir === "desc" ? "asc" : "desc") }, cell: (r) => formatInr(r.cost_inr) },
          { header: "Per call", right: true, cell: (r) => formatInrPerCall(r.calls > 0 ? (Number.isFinite(r.cost_per_call_inr) ? r.cost_per_call_inr : costPerCall(r.cost_inr, r.calls)) : null) },
          { header: "Share", right: true, cell: (r) => formatPercent(r.cost_inr, total) },
          { header: "Input tokens", right: true, wide: true, cell: (r) => formatCount(r.input_tokens) },
          { header: "Output tokens", right: true, wide: true, cell: (r) => formatCount(r.output_tokens) },
        ]} />
    </Panel>
  );
}

export function ModelTable({ report }: { report: CostReport }) {
  const total = report.totals.cost_inr;
  return (
    <Panel id="cost-by-model" title="Cost by model">
      <DataTable headingId="cost-by-model" data={sortByCost(usedModels(report.by_model), "desc", (r) => r.model)} rowKey={(r) => r.model} empty="No model calls in this range."
        cols={[
          { header: "Model", cell: (r) => r.model },
          { header: "Calls", right: true, cell: (r) => formatCount(r.calls) },
          { header: "Cost (₹)", right: true, cell: (r) => formatInr(r.cost_inr) },
          { header: "Share", right: true, cell: (r) => formatPercent(r.cost_inr, total) },
          { header: "Input tokens", right: true, wide: true, cell: (r) => formatCount(r.input_tokens) },
          { header: "Output tokens", right: true, wide: true, cell: (r) => formatCount(r.output_tokens) },
        ]} />
    </Panel>
  );
}

export function InstituteTable({ report }: { report: CostReport }) {
  return (
    <Panel id="cost-by-institute" title="Top 10 institutes" hint="By cost in this range.">
      <DataTable headingId="cost-by-institute" data={topN(report.top_institutes, 10, (r) => r.name)} rowKey={(r, i) => r.institute_id || String(i)} empty="No institute spent anything in this range."
        cols={[
          { header: "Institute", cell: (r) => r.name || "Unnamed institute" },
          { header: "Calls", right: true, cell: (r) => formatCount(r.calls) },
          { header: "Cost (₹)", right: true, cell: (r) => formatInr(r.cost_inr) },
          { header: "Share", right: true, cell: (r) => formatPercent(r.cost_inr, report.totals.cost_inr) },
        ]} />
    </Panel>
  );
}

export function TeacherTable({ report }: { report: CostReport }) {
  return (
    <Panel id="cost-by-teacher" title="Top 10 teachers" hint="By cost in this range.">
      <DataTable headingId="cost-by-teacher" data={topN(report.top_teachers, 10, (r) => r.name)} rowKey={(r, i) => r.teacher_id || String(i)} empty="No teacher spent anything in this range."
        cols={[
          { header: "Teacher", cell: (r) => r.name || "Unnamed teacher" },
          { header: "Institute", cell: (r) => r.institute_name || "—" },
          { header: "Calls", right: true, cell: (r) => formatCount(r.calls) },
          { header: "Cost (₹)", right: true, cell: (r) => formatInr(r.cost_inr) },
        ]} />
    </Panel>
  );
}

export function UnattributedLine({ report }: { report: CostReport }) {
  return (
    <p data-testid="unattributed" className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-3 text-sm text-slate-700">
      <strong className="text-slate-900">Unattributed:</strong>{" "}
      <span className="font-bold tabular-nums text-slate-900">{formatInr(report.unattributed_cost_inr)}</span>{" "}
      ({formatPercent(report.unattributed_cost_inr, report.totals.cost_inr)} of the total) was spent on model calls that are not linked to an institute or a teacher.
    </p>
  );
}
