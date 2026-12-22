// src/components/institute/fees/parts.tsx — small pieces shared by the Fees screens, in the institute dashboard's
// own look (customStyles of dashboardTheme: card-shadow, btn-orange, btn-ghost, field, stat-number; accent #FF7043).
import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { modalsOf, useBackToClose } from "@/hooks/useBackToClose";
import { SectionSkeleton } from "@/components/LazySection";
import { formatINR, modeLabel, overdueSeverity, type Severity } from "@/lib/fees/format";
import { customStyles } from "@/pages/institute/dashboardTheme";

/**
 * The institute theme's component classes (btn-orange, btn-ghost, field, card-shadow, …) scoped under .a4-fees, so the
 * Fees screens look the same on the teacher dashboard without loading the institute theme's fonts / page rules.
 * <FeesScope> renders it; Modal portals carry the class too.
 */
const SCOPED = ["card-shadow", "card-hover", "progress-bar-bg", "progress-fill", "stat-number", "btn-orange", "btn-ghost", "field", "touch-target"];
// rules that START a line with one of the classes (so ".dark-mode .field { … }" is never picked up as ".field")
export const FEES_SCOPED_CSS = (customStyles.match(/^[ \t]*\.[a-z-]+(?::{1,2}[a-z-]+)*[ \t]*\{[^}]*\}/gm) ?? [])
  .map(rule => rule.trim().replace(/\s+/g, " "))   // one rule per line
  .filter(rule => SCOPED.includes(rule.slice(1).split(/[\s:{]/)[0]))
  .map(rule => `.a4-fees ${rule}`).join("\n");
export function FeesScope({ children }: { children: React.ReactNode }) {
  return <div className="a4-fees"><style dangerouslySetInnerHTML={{ __html: FEES_SCOPED_CSS }} />{children}</div>;
}
import type { DueStatus, FeeError, PaymentStatus } from "@/lib/fees/feesApi";

export const label = "block text-[11px] font-bold text-slate-500 mb-1";
export const input = "field !py-2.5";   // .field = 16px text on phones (no iOS zoom on focus)

export function StatCard({ title, value, sub, tint = "bg-orange-100 text-[#FF7043]", icon }: {
  title: string; value: React.ReactNode; sub?: React.ReactNode; tint?: string; icon?: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 card-shadow border border-slate-50 flex flex-col justify-between min-h-[7rem]">
      <div className="flex items-start gap-2 sm:gap-3">
        {icon && <div className={`w-9 h-9 sm:w-11 sm:h-11 rounded-full ${tint} flex items-center justify-center shrink-0`}>{icon}</div>}
        <div className="min-w-0">
          <p className="text-[11px] sm:text-[12px] font-bold text-slate-400">{title}</p>
          <p className="text-xl sm:text-2xl font-black text-slate-800 mt-0.5 sm:mt-1 stat-number break-words">{value}</p>
        </div>
      </div>
      {sub != null && <p className="text-[11px] font-bold text-slate-400 mt-2">{sub}</p>}
    </div>
  );
}

const PAYMENT_BADGE: Record<PaymentStatus, [string, string]> = {
  paid: ["Paid", "bg-green-100 text-green-700"],
  partially_paid: ["Partial", "bg-amber-100 text-amber-700"],
  unpaid: ["Unpaid", "bg-slate-100 text-slate-600"],
  waived: ["Waived", "bg-slate-200 text-slate-500"],
};
const DUE_BADGE: Record<DueStatus, [string, string] | null> = {
  upcoming: ["Upcoming", "bg-blue-50 text-blue-600"],
  due: ["Due", "bg-slate-100 text-slate-600"],
  overdue: ["Overdue", "bg-red-100 text-red-600"],
  past_due: null,
};

export function Badge({ text, cls }: { text: string; cls: string }) {
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide whitespace-nowrap ${cls}`}>{text}</span>;
}

/** One badge: settled installments show how (Paid / Waived), open ones show when (Overdue / Due / Upcoming) + Partial. */
export function InstallmentBadges({ payment, due }: { payment: PaymentStatus; due: DueStatus }) {
  if (payment === "paid" || payment === "waived") return <Badge text={PAYMENT_BADGE[payment][0]} cls={PAYMENT_BADGE[payment][1]} />;
  const d = DUE_BADGE[due];
  return (
    <span className="inline-flex flex-wrap gap-1">
      {payment === "partially_paid" && <Badge text="Partial" cls={PAYMENT_BADGE.partially_paid[1]} />}
      {d && <Badge text={d[0]} cls={d[1]} />}
    </span>
  );
}

export function ModeBadge({ mode }: { mode: string }) {
  return <Badge text={modeLabel(mode)} cls="bg-slate-100 text-slate-600" />;
}

/** Left border of a dues row by how long it is overdue (1–29 yellow, 30–60 orange, 60+ red). */
export const SEVERITY_BORDER: Record<Severity, string> = {
  none: "border-l-4 border-l-transparent",
  low: "border-l-4 border-l-yellow-400",
  mid: "border-l-4 border-l-orange-500",
  high: "border-l-4 border-l-red-500",
};
export const severityBorder = (days: number | null | undefined) => SEVERITY_BORDER[overdueSeverity(days)];

export function OverdueDays({ days }: { days: number }) {
  if (!days) return <span className="text-slate-400">—</span>;
  const s = overdueSeverity(days);
  const cls = s === "high" ? "text-red-600" : s === "mid" ? "text-orange-600" : "text-yellow-700";
  return <span className={`font-bold ${cls}`}>{days} day{days === 1 ? "" : "s"}</span>;
}

/** Daily bars like the dashboard's enrollment chart (CSS, no chart library). */
export function DayBars({ days }: { days: { date: string; amount: number }[] }) {
  const max = Math.max(1, ...days.map(d => d.amount));
  if (!days.some(d => d.amount > 0)) {
    return <div className="h-40 flex items-center justify-center text-sm text-slate-500 font-medium">No collection this month yet</div>;
  }
  return (
    <div className="relative h-44 w-full flex items-end gap-[3px] sm:gap-1 px-1 pb-6 border-b border-slate-100" role="img"
      aria-label={`Daily collection, highest ${formatINR(max)}`}>
      {days.map((d, i) => {
        const day = Number(d.date.slice(8, 10));
        return (
          <div key={d.date} className="flex-1 min-w-0 flex flex-col items-center justify-end h-full group" title={`${day}: ${formatINR(d.amount)}`}>
            <div className={`w-full max-w-[18px] rounded-t-md transition-colors duration-200 ${d.amount > 0 ? "bg-[#FFAB91] group-hover:bg-[#FF7043]" : "bg-slate-100"}`}
              style={{ height: `${d.amount > 0 ? Math.max((d.amount / max) * 100, 4) : 2}%` }} />
            <span className={`text-[9px] font-bold text-slate-400 mt-1.5 ${i % 5 === 0 || i === days.length - 1 ? "" : "invisible"}`}>{day}</span>
          </div>
        );
      })}
    </div>
  );
}

export function EmptyState({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="bg-white rounded-2xl p-8 sm:p-10 text-center card-shadow border border-slate-50">
      <p className="text-sm text-slate-500 font-medium mb-4">{text}</p>
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error as FeeError | null;
  const msg = e?.kind === "permission" ? "You don't have access to this section. Contact your institute admin."
    : e?.message || "Something went wrong. Please try again.";
  return (
    <div role="alert" className="bg-white rounded-2xl p-6 sm:p-8 text-center card-shadow border border-red-100">
      <p className="text-sm font-bold text-slate-800 mb-1">{e?.kind === "permission" ? "No access" : "Couldn't load this"}</p>
      <p className="text-sm text-slate-500 mb-4">{msg}</p>
      {onRetry && e?.kind !== "permission" && e?.kind !== "missing" &&
        <button onClick={onRetry} className="btn-orange px-5 py-2.5 rounded-xl text-[13px] mx-auto touch-target">Retry</button>}
    </div>
  );
}

export const Loading = ({ what, rows = 4 }: { what: string; rows?: number }) => <SectionSkeleton label={what} rows={rows} />;

/**
 * Close a <Modal> from a button. The Modal is unmounted when closed and useBackToClose only drops its history entry
 * on open → false, so a button pops that entry instead; useBackToClose then sees it gone and calls onClose. (No
 * unmount cleanup: StrictMode's mount → unmount → mount would close the dialog right after it opens.)
 */
export function useHistoryClose(id: string, onClose: () => void) {
  const navigate = useNavigate();
  return useCallback(() => {
    if (modalsOf((window.history.state as { usr?: unknown } | null)?.usr).at(-1) === id) navigate(-1);
    else onClose();
  }, [id, navigate, onClose]);
}

/** Dialog of the institute dashboard: centred card on desktop, full screen on phones. Back closes it. */
export function Modal({ id, title, subtitle, onClose, children, footer, wide }: {
  id: string; title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
  // open → true only after mount: with true on the first render useBackToClose's two effects run in one commit — the
  // push sets `pushed` and the location effect, still seeing the old entry, closes the dialog at once.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useBackToClose(mounted, onClose, id);
  const close = useHistoryClose(id, onClose);
  // Portal: the Fees section sits in an .anim-entrance box whose kept transform would make "fixed" relative to it.
  // Inside .dashboard-root so dark mode applies; above the header (z-150) and the sidebar (z-200).
  const host = (document.querySelector(".dashboard-root") as HTMLElement | null) ?? document.body;
  return createPortal(
    <div className="a4-fees fixed inset-0 z-[250] flex items-stretch sm:items-center justify-center sm:px-4 bg-slate-900/40"
      role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
      <div className={`bg-white sm:rounded-[28px] p-5 sm:p-6 w-full ${wide ? "sm:max-w-3xl" : "sm:max-w-xl"} h-full sm:h-auto sm:max-h-[92vh] flex flex-col shadow-2xl border border-slate-100`}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h3 id={`${id}-title`} className="text-xl font-black text-slate-900">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 mt-1">{subtitle}</p>}
          </div>
          <button onClick={close} aria-label="Close" className="w-11 h-11 -m-2 rounded-lg text-slate-400 hover:bg-slate-100 shrink-0 flex items-center justify-center">✕</button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">{children}</div>
        {footer && <div className="pt-4 mt-2 border-t border-slate-100 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>,
    host,
  );
}

/** Sortable column header (aria-sort for screen readers). */
export function SortHeader<K extends string>({ k, sort, setSort, children, align = "left" }: {
  k: K; sort: { key: K; dir: "asc" | "desc" }; setSort: (s: { key: K; dir: "asc" | "desc" }) => void;
  children: React.ReactNode; align?: "left" | "right";
}) {
  const active = sort.key === k;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      className={`px-3 py-2.5 text-[11px] font-bold text-slate-400 uppercase whitespace-nowrap ${align === "right" ? "text-right" : "text-left"}`}>
      <button type="button" onClick={() => setSort({ key: k, dir: active && sort.dir === "desc" ? "asc" : "desc" })}
        className={`inline-flex items-center gap-1 hover:text-slate-700 ${active ? "text-slate-700" : ""}`}>
        {children}<span aria-hidden="true">{active ? (sort.dir === "desc" ? "▼" : "▲") : "↕"}</span>
      </button>
    </th>
  );
}

export const th = "px-3 py-2.5 text-[11px] font-bold text-slate-400 uppercase whitespace-nowrap text-left";
export const td = "px-3 py-2.5 text-[13px] text-slate-700 whitespace-nowrap";
