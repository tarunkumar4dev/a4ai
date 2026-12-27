// Card = the landing page's card: white surface, 16 px radius, hairline border, no shadow.
// CardHeader puts a title, an optional one-line description and an optional action on one row.
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type CardPadding = "none" | "sm" | "md";

const PADDING: Record<CardPadding, string> = {
  none: "",
  sm: "p-4",
  md: "p-4 sm:p-6",
};

export interface CardProps extends HTMLAttributes<HTMLElement> {
  padding?: CardPadding;
  /** Render as <section> (with aria-labelledby from the caller) instead of <div>. */
  as?: "div" | "section" | "article";
}

export function Card({ padding = "md", as: Tag = "div", className, children, ...rest }: CardProps) {
  return (
    <Tag className={cn("rounded-ds-lg border border-line bg-surface text-ink", PADDING[padding], className)} {...rest}>
      {children}
    </Tag>
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  /** Heading level for the title (default h2). */
  level?: 2 | 3;
  id?: string;
  className?: string;
}

export function CardHeader({ title, description, action, level = 2, id, className }: CardHeaderProps) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <div className={cn("flex items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <H id={id} className="text-ds-lg font-semibold tracking-ds-tight text-ink">
          {title}
        </H>
        {description && <p className="mt-0.5 text-ds-sm text-ink-secondary">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
