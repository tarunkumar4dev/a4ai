// Dropdown menu on Radix (arrow keys, type-ahead, Esc, focus return) and a plain popover, both portalled
// into .dashboard-root. Used by the top bar's profile menu and notifications.
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactNode } from "react";
import * as DM from "@radix-ui/react-dropdown-menu";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { MENU_Z, portalHost } from "./portal";
import { ChevronRight } from "lucide-react";

const PANEL = "min-w-[14rem] rounded-ds-md border border-line bg-surface-raised p-1 text-ink shadow-ds-lg font-ui";
const ITEM =
  "relative flex min-h-9 w-full cursor-pointer select-none items-center gap-2 rounded-ds-sm px-2.5 py-1.5 text-ds-base outline-none " +
  "data-[highlighted]:bg-surface-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-secondary";

export const Menu = DM.Root;
export const MenuTrigger = DM.Trigger;
export const MenuGroup = DM.Group;
export const MenuRadioGroup = DM.RadioGroup;

export const MenuContent = forwardRef<ElementRef<typeof DM.Content>, ComponentPropsWithoutRef<typeof DM.Content>>(
  function MenuContent({ className, sideOffset = 8, align = "end", ...rest }, ref) {
    return (
      <DM.Portal container={portalHost()}>
        <DM.Content ref={ref} sideOffset={sideOffset} align={align} className={cn(PANEL, MENU_Z, className)} {...rest} />
      </DM.Portal>
    );
  },
);

export const MenuItem = forwardRef<ElementRef<typeof DM.Item>, ComponentPropsWithoutRef<typeof DM.Item> & { danger?: boolean }>(
  function MenuItem({ className, danger, ...rest }, ref) {
    return <DM.Item ref={ref} className={cn(ITEM, danger && "text-status-danger [&_svg]:text-status-danger", className)} {...rest} />;
  },
);

export const MenuCheckboxItem = forwardRef<ElementRef<typeof DM.CheckboxItem>, ComponentPropsWithoutRef<typeof DM.CheckboxItem>>(
  function MenuCheckboxItem({ className, children, ...rest }, ref) {
    return (
      <DM.CheckboxItem ref={ref} className={cn(ITEM, "pr-8", className)} {...rest}>
        {children}
        <DM.ItemIndicator className="absolute right-2.5">
          <Check aria-hidden="true" />
        </DM.ItemIndicator>
      </DM.CheckboxItem>
    );
  },
);

export const MenuRadioItem = forwardRef<ElementRef<typeof DM.RadioItem>, ComponentPropsWithoutRef<typeof DM.RadioItem>>(
  function MenuRadioItem({ className, children, ...rest }, ref) {
    return (
      <DM.RadioItem ref={ref} className={cn(ITEM, "pr-8", className)} {...rest}>
        {children}
        <DM.ItemIndicator className="absolute right-2.5">
          <Check aria-hidden="true" />
        </DM.ItemIndicator>
      </DM.RadioItem>
    );
  },
);

export function MenuLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <DM.Label className={cn("px-2.5 pb-1 pt-2 text-ds-xs font-semibold text-ink-muted", className)}>{children}</DM.Label>;
}

/* ── Submenu (e.g. Colour ▸) ── */
export const MenuSub = DM.Sub;

export const MenuSubTrigger = forwardRef<ElementRef<typeof DM.SubTrigger>, ComponentPropsWithoutRef<typeof DM.SubTrigger>>(
  function MenuSubTrigger({ className, children, ...rest }, ref) {
    return (
      <DM.SubTrigger ref={ref} className={cn(ITEM, "data-[state=open]:bg-surface-hover", className)} {...rest}>
        {children}
        <ChevronRight className="ml-auto" aria-hidden="true" />
      </DM.SubTrigger>
    );
  },
);

export const MenuSubContent = forwardRef<ElementRef<typeof DM.SubContent>, ComponentPropsWithoutRef<typeof DM.SubContent>>(
  function MenuSubContent({ className, ...rest }, ref) {
    return (
      <DM.Portal container={portalHost()}>
        <DM.SubContent ref={ref} sideOffset={6} collisionPadding={8} className={cn(PANEL, MENU_Z, className)} {...rest} />
      </DM.Portal>
    );
  },
);

export function MenuSeparator() {
  return <DM.Separator className="my-1 h-px bg-line-subtle" />;
}

/* ── Popover: free content (e.g. a notification list), not a list of commands ── */
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

export const PopoverContent = forwardRef<ElementRef<typeof PopoverPrimitive.Content>, ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>>(
  function PopoverContent({ className, sideOffset = 8, align = "end", ...rest }, ref) {
    return (
      <PopoverPrimitive.Portal container={portalHost()}>
        <PopoverPrimitive.Content
          ref={ref}
          sideOffset={sideOffset}
          align={align}
          className={cn(PANEL, "w-[min(20rem,calc(100vw-2rem))] p-2 focus-visible:outline-none", MENU_Z, className)}
          {...rest}
        />
      </PopoverPrimitive.Portal>
    );
  },
);
