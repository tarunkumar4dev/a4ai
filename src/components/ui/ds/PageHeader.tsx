// Title of a screen + one line saying what it is for + the screen's main action on the right.
// A <div>, not a <header>: TeacherAttendanceView looks for the first <header> inside <main> to find a sticky bar.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Primary action (and at most one secondary) */
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0">
        <h1 className="font-halenoir text-ds-2xl font-bold tracking-ds-tight text-ink sm:text-ds-3xl">{title}</h1>
        {description && <p className="mt-1 text-ds-base text-ink-secondary">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
