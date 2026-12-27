// Title of a screen + one line saying what it is for + the screen's main action on the right, on a soft wash of the
// screen's group colour (Teach = the accent / colour picker, Students = blue, Tools = amber) — the same on every tab.
// A <div>, not a <header>: TeacherAttendanceView looks for the first <header> inside <main> to find a sticky bar.
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { GROUP_ICON, type NavGroup } from "./groups";

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Primary action (and at most one secondary) */
  actions?: ReactNode;
  /** group of the screen → wash colour; "plain" = no wash (e.g. under a hero) */
  tone?: NavGroup | "plain";
  icon?: LucideIcon;
  className?: string;
}

const WASH: Record<NavGroup, string> = {
  teach: "bg-brand-soft before:bg-brand",
  students: "bg-students-soft before:bg-students",
  tools: "bg-tools-soft before:bg-tools",
};

export function PageHeader({ title, description, actions, tone = "teach", icon: Icon, className }: PageHeaderProps) {
  const washed = tone !== "plain";
  return (
    <div
      className={cn(
        "relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between",
        washed && "overflow-hidden rounded-ds-lg px-5 py-4 before:absolute before:inset-y-0 before:left-0 before:w-1",
        washed && WASH[tone as NavGroup],
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        {Icon && washed && (
          <span className={cn("mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-ds-md bg-surface", GROUP_ICON[tone as NavGroup])} aria-hidden="true">
            <Icon className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="font-halenoir text-ds-2xl font-bold tracking-ds-tight text-ink sm:text-ds-3xl">{title}</h1>
          {description && <p className="mt-1 text-ds-base text-ink-secondary">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
