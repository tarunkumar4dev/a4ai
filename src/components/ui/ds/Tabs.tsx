// Tabs on Radix (arrow keys, roving focus, aria wiring). Active tab = ink text + 2 px accent underline, the same
// mark as the landing navbar's active link (follows the colour picker).
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";

export const Tabs = TabsPrimitive.Root;

export const TabsList = forwardRef<ElementRef<typeof TabsPrimitive.List>, ComponentPropsWithoutRef<typeof TabsPrimitive.List>>(
  function TabsList({ className, ...rest }, ref) {
    return (
      <TabsPrimitive.List
        ref={ref}
        className={cn("flex items-stretch gap-1 overflow-x-auto border-b border-line a4-no-scrollbar", className)}
        {...rest}
      />
    );
  },
);

export const TabsTrigger = forwardRef<ElementRef<typeof TabsPrimitive.Trigger>, ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>>(
  function TabsTrigger({ className, ...rest }, ref) {
    return (
      <TabsPrimitive.Trigger
        ref={ref}
        className={cn(
          "relative inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap px-3 text-ds-base font-medium text-ink-secondary",
          "hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus rounded-t-ds-sm",
          "data-[state=active]:text-ink data-[state=active]:after:absolute data-[state=active]:after:inset-x-3 data-[state=active]:after:-bottom-px",
          "data-[state=active]:after:h-[2px] data-[state=active]:after:rounded-full data-[state=active]:after:bg-brand",
          "disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4",
          className,
        )}
        {...rest}
      />
    );
  },
);

export const TabsContent = forwardRef<ElementRef<typeof TabsPrimitive.Content>, ComponentPropsWithoutRef<typeof TabsPrimitive.Content>>(
  function TabsContent({ className, ...rest }, ref) {
    return <TabsPrimitive.Content ref={ref} className={cn("mt-4 focus-visible:outline-none", className)} {...rest} />;
  },
);
