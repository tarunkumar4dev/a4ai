// What a list shows when it has nothing yet: one plain line (+ an optional second), one action. No illustration.
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ title, description, icon: Icon, action, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center px-4 py-10 text-center", className)}>
      {Icon && <Icon className="mb-3 h-5 w-5 text-ink-faint" aria-hidden="true" />}
      <p className="text-ds-base font-semibold text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm text-ds-sm text-ink-secondary">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
