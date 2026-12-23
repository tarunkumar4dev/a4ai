// parts.tsx — controls of the custom plan builder on /pricing: pill picker, number stepper, slider row, switch.
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { Minus, Plus, type LucideIcon } from "lucide-react";
import { clampCount, count, stepCount, type GroupId, type Range } from "@/lib/pricing/customPlan";
import { TILE, TONE } from "./tones";

export function IconTile({ icon: Icon, group }: { icon: LucideIcon; group: GroupId }) {
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl" style={TILE[group]} aria-hidden="true">
      <Icon className="h-5 w-5" />
    </span>
  );
}

/** Pick-one pills. Real radio inputs, so arrow keys and screen readers work. */
export function PillPicker<T extends string>({ name, legend, value, options, onChange, size = "sm", className = "" }: {
  name: string;
  legend: string;
  value: T;
  options: { value: T; label: string; note?: string; icon?: LucideIcon }[];
  onChange: (v: T) => void;
  size?: "sm" | "lg";
  className?: string;
}) {
  return (
    <fieldset className={`min-w-0 ${className}`}>
      <legend className="sr-only">{legend}</legend>
      <div className="gl-dock flex p-1">
        {options.map((o) => {
          const active = o.value === value;
          const Icon = o.icon;
          return (
            <label
              key={o.value}
              className={`gl-btn flex-1 ${active ? "gl-black" : "border border-transparent text-[#5D6570] before:hidden hover:text-[#1B1B1B]"} ${
                size === "lg" ? "min-h-[44px] px-3 text-[14px]" : "min-h-[36px] px-3.5 text-[13px]"
              } has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#F95D6A]`}
            >
              <input type="radio" name={name} className="sr-only" checked={active} onChange={() => onChange(o.value)} />
              {Icon && <Icon className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />}
              <span>{o.label}</span>
              {o.note && <span className={active ? "font-semibold text-white/80" : "font-semibold"}>{o.note}</span>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Number box: type any amount; what is typed counts at once, an empty box becomes 0 on leaving it. */
export function CountInput({ id, label, value, cap, onChange, className = "" }: {
  id: string; label: string; value: number; cap: number; onChange: (n: number) => void; className?: string;
}) {
  const [text, setText] = useState<string | null>(null); // null = not being edited
  useEffect(() => { setText((t) => (t !== null && Number(t || 0) !== value ? null : t)); }, [value]);
  return (
    <input
      id={id}
      aria-label={label}
      inputMode="numeric"
      autoComplete="off"
      value={text ?? count(value)}
      onFocus={(e) => { setText(String(value)); const el = e.currentTarget; requestAnimationFrame(() => el.select()); }}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, "").slice(0, 7);
        const n = clampCount(Number(digits), cap);
        setText(digits === "" ? "" : String(n));
        onChange(n);
      }}
      onBlur={() => setText(null)}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      className={`bg-transparent text-center font-bold text-[#1B1B1B] outline-none ${className}`}
    />
  );
}

function Stepper({ id, label, value, range, onChange }: { id: string; label: string; value: number; range: Range; onChange: (n: number) => void }) {
  const btn = "gl-btn gl-white h-9 w-9 shrink-0";
  return (
    <div className="gl-dock flex items-center p-1 focus-within:border-[#F95D6A]">
      <button type="button" className={btn} aria-label={`Fewer: ${label}`} disabled={value <= 0} onClick={() => onChange(stepCount(value, -1, range))}>
        <Minus className="h-4 w-4" />
      </button>
      <CountInput id={id} label={label} value={value} cap={range.cap} onChange={onChange} className="h-9 w-[60px] text-[16px] sm:w-[68px]" />
      <button type="button" className={btn} aria-label={`More: ${label}`} disabled={value >= range.cap} onClick={() => onChange(stepCount(value, 1, range))}>
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Slider plus stepper for one monthly amount. */
export function UsageRow({ id, group, icon, title, sub, unit, value, range, onChange, children }: {
  id: string; group: GroupId; icon: LucideIcon; title: string; sub: string; unit: string;
  value: number; range: Range; onChange: (n: number) => void; children?: ReactNode;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <span className="hidden sm:block"><IconTile icon={icon} group={group} /></span>
        <div className="min-w-[120px] flex-1">
          <p className="text-[16px] font-bold text-[#1B1B1B]">{title}</p>
          <p className="text-[13px] text-[#5D6570]">{sub}</p>
        </div>
        <Stepper id={id} label={unit} value={value} range={range} onChange={onChange} />
      </div>
      <UsageSlider label={unit} group={group} value={value} range={range} onChange={onChange} />
      {children}
    </div>
  );
}

export function UsageSlider({ label, group, value, range, onChange }: {
  label: string; group: GroupId; value: number; range: Range; onChange: (n: number) => void;
}) {
  return (
    <div className="mt-4" style={{ "--tone": TONE[group] } as CSSProperties}>
      <SliderPrimitive.Root
        className="relative flex h-8 w-full touch-none select-none items-center"
        min={0}
        max={range.max}
        step={range.step}
        value={[Math.min(value, range.max)]}
        onValueChange={([n]) => onChange(n)}
      >
        <SliderPrimitive.Track className="gl-track relative w-full grow overflow-hidden">
          <SliderPrimitive.Range className="gl-range absolute" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb className="gl-thumb" aria-label={label} aria-valuetext={`${count(value)} ${label.toLowerCase()}`} />
      </SliderPrimitive.Root>
      <div className="mt-0.5 flex justify-between text-[12px] font-medium text-[#5D6570]" aria-hidden="true">
        <span>0</span>
        <span>{count(range.max)}+</span>
      </div>
    </div>
  );
}

export function GlossSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <SwitchPrimitive.Root className="gl-switch" aria-label={label} checked={checked} onCheckedChange={onChange}>
      <SwitchPrimitive.Thumb />
    </SwitchPrimitive.Root>
  );
}
