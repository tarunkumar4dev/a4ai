// Dashboard colour picker (Home + profile menu). A radio group: arrow keys move and choose, Home/End jump, each
// swatch has its name, the chosen one shows a tick as well as a ring. Swatch colours come from tokens.css — every
// swatch carries its own data-accent, so `bg-brand` inside it is that colour (no hex here).
import { useRef, type KeyboardEvent } from "react";
import { Check, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { ACCENTS, DEFAULT_ACCENT, type AccentKey } from "@/lib/teacherAccent";
import { Button } from "@/components/ui/ds";

export interface AccentPickerProps {
  value: AccentKey;
  onChange: (key: AccentKey) => void;
  /** "grid" = 5 × 2 swatches with names (Home popover); "compact" = one row, names as tooltips */
  layout?: "grid" | "compact";
  /** false when the browser won't keep it (private mode): the colour still applies for this visit */
  saved?: boolean;
  className?: string;
}

export function AccentPicker({ value, onChange, layout = "grid", saved = true, className }: AccentPickerProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, ACCENTS.findIndex((a) => a.key === value));

  const move = (e: KeyboardEvent, i: number) => {
    const last = ACCENTS.length - 1;
    const next =
      e.key === "ArrowRight" || e.key === "ArrowDown" ? (i === last ? 0 : i + 1)
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i === 0 ? last : i - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    onChange(ACCENTS[next].key);
    refs.current[next]?.focus();
  };

  return (
    <div className={cn("space-y-3", className)}>
      <div
        role="radiogroup"
        aria-label="Dashboard colour"
        className={cn(layout === "grid" ? "grid grid-cols-5 gap-x-2 gap-y-3" : "flex flex-wrap gap-2")}
      >
        {ACCENTS.map((a, i) => {
          const on = a.key === value;
          return (
            <button
              key={a.key}
              ref={(el) => (refs.current[i] = el)}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={a.name}
              title={a.name}
              tabIndex={i === index ? 0 : -1}
              data-accent={a.key}
              onClick={() => onChange(a.key)}
              onKeyDown={(e) => move(e, i)}
              className="group flex flex-col items-center gap-1 rounded-ds-sm p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <span
                className={cn(
                  "grid h-8 w-8 place-items-center rounded-ds-full bg-brand text-brand-on",
                  on ? "ring-2 ring-focus ring-offset-2 ring-offset-surface-raised" : "ring-1 ring-inset ring-line group-hover:ring-line-strong",
                )}
                aria-hidden="true"
              >
                {on && <Check className="h-4 w-4" strokeWidth={3} />}
              </span>
              {layout === "grid" && <span className={cn("text-ds-xs", on ? "font-semibold text-ink" : "text-ink-secondary")}>{a.name}</span>}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-ds-xs text-ink-muted" aria-live="polite">
          {saved ? "Saved on this device." : "This browser won't keep it — it resets when you close the tab."}
        </p>
        <Button variant="ghost" size="sm" onClick={() => onChange(DEFAULT_ACCENT)} disabled={value === DEFAULT_ACCENT}>
          <RotateCcw aria-hidden="true" /> Reset to default
        </Button>
      </div>
    </div>
  );
}
