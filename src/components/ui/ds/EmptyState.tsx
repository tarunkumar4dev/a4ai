// What a list shows when it has nothing yet: an icon on a soft tint, one plain line (+ an optional second), one action.
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { GROUP_TINT, type NavGroup } from "./groups";

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  /** tint of the icon: the screen's group (default teach = the accent) */
  tone?: NavGroup;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ title, description, icon: Icon, tone = "teach", action, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center px-4 py-10 text-center", className)}>
      {Icon && (
        <span className={cn("mb-3 grid h-12 w-12 place-items-center rounded-ds-full", GROUP_TINT[tone])} aria-hidden="true">
          <Icon className="h-5 w-5" />
        </span>
      )}
      <p className="text-ds-base font-semibold text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm text-ds-sm text-ink-secondary">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
