// A big tap target that starts a task (the home screen's "start here" row). One tile per row may be primary
// (black, like the landing CTA); the rest are white cards whose icon sits on the soft tint of the task's group.
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { GROUP_TINT, type NavGroup } from "./groups";

export interface ActionTileProps {
  title: string;
  /** One short line; hidden on phones so the 2×2 grid stays compact */
  description?: ReactNode;
  icon: LucideIcon;
  onClick: () => void;
  primary?: boolean;
  /** group of the task (icon tint): teach = accent, students = blue, tools = amber */
  tone?: NavGroup;
  testId?: string;
  className?: string;
}

export function ActionTile({ title, description, icon: Icon, onClick, primary = false, tone = "teach", testId, className }: ActionTileProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "group flex min-h-[7rem] w-full flex-col items-start justify-between gap-3 rounded-ds-lg border p-4 text-left",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        primary
          ? "border-cta bg-cta text-cta-fg hover:bg-cta-hover"
          : "border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-hover",
        className,
      )}
    >
      <span className="flex w-full items-center justify-between">
        <span
          className={cn(
            "grid h-9 w-9 place-items-center rounded-ds-md",
            primary ? "bg-cta-hover text-cta-fg" : GROUP_TINT[tone],
          )}
          aria-hidden="true"
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <ArrowRight className={cn("h-4 w-4", primary ? "text-cta-fg" : "text-ink-faint group-hover:text-ink")} aria-hidden="true" />
      </span>
      <span className="block">
        <span className="block text-ds-md font-semibold leading-snug">{title}</span>
        {description && (
          <span className={cn("mt-0.5 hidden text-ds-sm sm:block", primary ? "text-cta-fg opacity-80" : "text-ink-secondary")}>
            {description}
          </span>
        )}
      </span>
    </button>
  );
}
