// Design-system button (docs/design-system.md). Looks match the landing page: black primary, white bordered
// secondary, text-only ghost; "accent" = the pricing page's coral CTA (ink text, AA on every picker colour) for the one
// main action of a screen. Tokens only — no hex here. For links use asChild: <Button asChild><Link …/></Button>.
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Slot } from "@radix-ui/react-slot";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, disables the button and sets aria-busy. Ignored with asChild. */
  loading?: boolean;
  /** Render the child element (e.g. a router Link) with the button's look. */
  asChild?: boolean;
  /** Stretch to the container width. */
  block?: boolean;
}

const BASE =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold select-none " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface " +
  "disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 " +
  "[&_svg]:size-4 [&_svg]:shrink-0";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-cta text-cta-fg hover:bg-cta-hover",
  accent: "bg-brand text-brand-on hover:brightness-95",
  secondary: "border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-hover",
  ghost: "bg-transparent text-ink hover:bg-surface-hover",
  danger: "bg-status-danger text-ink-inverse hover:opacity-90",
};

// 36 / 40 px, one step taller on touch screens (44 px target on phones)
const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 rounded-ds-sm px-3 text-ds-sm [@media(pointer:coarse)]:h-10",
  md: "h-10 rounded-ds-md px-4 text-ds-base [@media(pointer:coarse)]:h-11",
};

export function buttonClass({ variant = "primary", size = "md", block = false }: Pick<ButtonProps, "variant" | "size" | "block"> = {}) {
  return cn(BASE, VARIANTS[variant], SIZES[size], block && "w-full");
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, asChild = false, block = false, className, disabled, children, type, ...rest },
  ref,
) {
  const cls = cn(buttonClass({ variant, size, block }), className);
  if (asChild) {
    return (
      <Slot ref={ref} className={cls} {...rest}>
        {children}
      </Slot>
    );
  }
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      className={cls}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Loader2 className="animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
});
