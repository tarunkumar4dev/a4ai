// Table with a sticky header, row hover, an empty state and a phone layout: below 640 px each row becomes a
// stacked item (first column as the title, the rest as label: value lines) instead of a sideways-scrolling table.
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SkeletonList } from "./Skeleton";

export interface DataColumn<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
  /** extra classes for the <th>/<td> (e.g. a width) */
  className?: string;
  /** leave this column out of the phone layout */
  hideOnMobile?: boolean;
}

export interface DataTableProps<T> {
  columns: DataColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string;
  /** Read by screen readers (visually hidden) */
  caption: string;
  onRowClick?: (row: T) => void;
  loading?: boolean;
  /** Shown when rows is empty and not loading */
  empty?: ReactNode;
  /** "stack" (default) = stacked items on phones; "scroll" = keep the table and scroll sideways */
  mobile?: "stack" | "scroll";
  className?: string;
}

const ALIGN = { left: "text-left", right: "text-right", center: "text-center" } as const;

export function DataTable<T>({
  columns, rows, getRowId, caption, onRowClick, loading, empty, mobile = "stack", className,
}: DataTableProps<T>) {
  if (loading) return <div className={cn("p-4", className)}><SkeletonList rows={4} rowClassName="h-10" /></div>;
  if (!rows.length) return <div className={className}>{empty}</div>;

  const activate = (row: T) => (e: KeyboardEvent) => {
    if (onRowClick && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onRowClick(row); }
  };
  const rowProps = (row: T) =>
    onRowClick ? { tabIndex: 0, onClick: () => onRowClick(row), onKeyDown: activate(row) } : {};
  const [first, ...rest] = columns;

  return (
    <div className={className}>
      <div className={cn(mobile === "stack" ? "hidden sm:block" : "overflow-x-auto")}>
        <table className="w-full border-collapse text-ds-base">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    "sticky top-0 z-[1] border-b border-line bg-surface px-4 py-2.5 text-ds-xs font-semibold text-ink-muted",
                    ALIGN[c.align ?? "left"], c.className,
                  )}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={getRowId(row)}
                className={cn(
                  "border-b border-line-subtle last:border-0 hover:bg-surface-hover",
                  onRowClick && "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus",
                )}
                {...rowProps(row)}
              >
                {columns.map((c) => (
                  <td key={c.key} className={cn("px-4 py-3 align-middle text-ink", ALIGN[c.align ?? "left"], c.className)}>
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {mobile === "stack" && (
        <ul className="divide-y divide-line-subtle sm:hidden" aria-label={caption}>
          {rows.map((row) => (
            <li
              key={getRowId(row)}
              className={cn("px-4 py-3", onRowClick && "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus")}
              {...rowProps(row)}
            >
              <div className="font-medium text-ink">{first.cell(row)}</div>
              <dl className="mt-1 space-y-0.5">
                {rest.filter((c) => !c.hideOnMobile).map((c) => (
                  <div key={c.key} className="flex justify-between gap-3 text-ds-sm">
                    <dt className="text-ink-muted">{c.header}</dt>
                    <dd className="text-right text-ink">{c.cell(row)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
