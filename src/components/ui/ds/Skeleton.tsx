// Grey placeholder block while data loads. Static under lite.css (no pulse in the WebView); hidden from screen readers —
// pair it with a visually hidden "Loading…" on the region (see SkeletonList).
import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("animate-pulse rounded-ds-sm bg-line-subtle", className)} />;
}

/** n rows of a list, with the loading text for screen readers */
export function SkeletonList({ rows = 3, rowClassName = "h-14", label = "Loading…" }: { rows?: number; rowClassName?: string; label?: string }) {
  return (
    <div role="status" className="space-y-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={rowClassName} />
      ))}
    </div>
  );
}
