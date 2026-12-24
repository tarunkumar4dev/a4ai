// Small status label. Colours come only from the status tokens; "accent" uses ink text on peach because coral
// text on peach is below AA.
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info" | "accent";

const TONES: Record<BadgeTone, string> = {
  neutral: "bg-canvas text-ink-secondary ring-1 ring-inset ring-line", // ring, not border: same height as the others
  success: "bg-status-success-subtle text-status-success",
  warning: "bg-status-warning-subtle text-status-warning",
  danger: "bg-status-danger-subtle text-status-danger",
  info: "bg-status-info-subtle text-status-info",
  accent: "bg-coral-subtle text-ink",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ tone = "neutral", className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-ds-full px-2 py-0.5 text-ds-xs font-semibold", TONES[tone], className)}
      {...rest}
    >
      {children}
    </span>
  );
}
