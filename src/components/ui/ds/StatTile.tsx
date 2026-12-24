// A number with its label. Number first, label under it, optional hint or trend. One colour for every tile:
// tiles never get their own accent colour (docs/design-system.md, "don't").
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

export interface StatTrend {
  direction: "up" | "down" | "flat";
  /** e.g. "+4 vs last week" — say what it is compared with */
  text: string;
  /** Whether "up" is good (default) — attendance up is good, absences up is not. */
  upIsGood?: boolean;
}

export interface StatTileProps {
  label: ReactNode;
  /** null / undefined shows "—" (unknown), never a made-up number */
  value: ReactNode | null | undefined;
  hint?: ReactNode;
  trend?: StatTrend;
  /** the one figure that matters most on the screen: shown in the accent */
  emphasis?: boolean;
  className?: string;
}

export function StatTile({ label, value, hint, trend, emphasis = false, className }: StatTileProps) {
  const good = trend && trend.direction !== "flat" && (trend.direction === "up") === (trend.upIsGood ?? true);
  const TrendIcon = trend?.direction === "up" ? ArrowUpRight : trend?.direction === "down" ? ArrowDownRight : Minus;
  return (
    <div className={cn("min-w-0", className)}>
      <p className={cn("text-ds-2xl font-bold tracking-ds-tight tabular-nums", emphasis ? "text-brand-strong" : "text-ink")}>{value ?? "—"}</p>
      <p className="mt-0.5 text-ds-sm text-ink-secondary">{label}</p>
      {trend && (
        <p
          className={cn(
            "mt-1 inline-flex items-center gap-1 text-ds-xs font-medium",
            trend.direction === "flat" ? "text-ink-muted" : good ? "text-status-success" : "text-status-danger",
          )}
        >
          <TrendIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {trend.text}
        </p>
      )}
      {hint && !trend && <p className="mt-1 text-ds-xs text-ink-muted">{hint}</p>}
    </div>
  );
}
