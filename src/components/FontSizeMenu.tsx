// Quick "Aa" text-size control for app headers. Same preference as Settings → Font size
// (FontSizeContext); picking an option resizes the whole app immediately.
import { useState } from "react";
import { Link } from "react-router-dom";
import { ALargeSmall, Check } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FONT_SIZE_OPTIONS, useFontSize, type FontSize } from "@/context/FontSizeContext";
import { cn } from "@/lib/utils";

export function FontSizeMenu({ className, iconClassName, showSettingsLink = true }: {
  className?: string; iconClassName?: string; showSettingsLink?: boolean;
}) {
  const { fontSize, setFontSize } = useFontSize();
  const [open, setOpen] = useState(false);
  // Hover/focus previews an option in the sample below without applying it.
  const [hovered, setHovered] = useState<FontSize | null>(null);
  const preview = FONT_SIZE_OPTIONS.find((o) => o.value === (hovered ?? fontSize)) ?? FONT_SIZE_OPTIONS[1];

  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setHovered(null); }}>
      <PopoverTrigger
        aria-label="Text size"
        title="Text size"
        className={cn(
          "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/60 data-[state=open]:bg-slate-100 data-[state=open]:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white dark:data-[state=open]:bg-white/10 dark:data-[state=open]:text-white",
          className,
        )}
      >
        <ALargeSmall className={cn("h-[18px] w-[18px]", iconClassName)} aria-hidden />
      </PopoverTrigger>

      <PopoverContent align="end" sideOffset={8} className="z-[200] w-72 rounded-2xl p-4 shadow-xl">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-foreground">Text size</p>
          <span className="text-xs text-muted-foreground">{preview.label} · {preview.px}px</span>
        </div>

        <div
          role="radiogroup"
          aria-label="Text size"
          className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-muted p-1"
          onMouseLeave={() => setHovered(null)}
        >
          {FONT_SIZE_OPTIONS.map((opt) => {
            const active = opt.value === fontSize;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setFontSize(opt.value)}
                onMouseEnter={() => setHovered(opt.value)}
                onFocus={() => setHovered(opt.value)}
                onBlur={() => setHovered(null)}
                className={cn(
                  "relative flex flex-col items-center justify-center gap-1 rounded-lg py-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && <Check className="absolute right-1.5 top-1.5 h-3 w-3" aria-hidden />}
                <span className="font-bold leading-none" style={{ fontSize: `${opt.px + 2}px` }}>Aa</span>
                <span className="text-[11px] font-medium">{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* Live preview in px, so it shows the exact size of the option being previewed */}
        <div className="mt-3 rounded-xl border border-border bg-background p-3" aria-live="polite">
          <div style={{ fontSize: `${preview.px}px` }} className="transition-[font-size] duration-200">
            <p className="font-semibold leading-snug text-foreground">Motion in a Straight Line</p>
            <p className="mt-1 leading-snug text-muted-foreground">Find the acceleration of a car going 0 → 20 m/s in 5 s.</p>
          </div>
        </div>

        {showSettingsLink && (
          <Link
            to="/settings"
            onClick={() => setOpen(false)}
            className="mt-3 inline-block text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            More display settings
          </Link>
        )}
      </PopoverContent>
    </Popover>
  );
}

export default FontSizeMenu;
