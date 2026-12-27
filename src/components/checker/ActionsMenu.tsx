// src/components/checker/ActionsMenu.tsx
// The "⋯" menu used across Check Copies (a check in the list, the open check, a student row).
// modal={false} + setTimeout: the menu closes before a confirm / edit dialog opens (otherwise Radix can leave
// focus or pointer-events stuck). Items that are false / null are left out, so callers can write `cond && {...}`.

import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type Action = {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** native tooltip on hover, e.g. "Coming soon" on a disabled item */
  title?: string;
  /** extra classes for the item, e.g. "sm:hidden" for an item that has its own button on larger screens */
  className?: string;
};

export default function ActionsMenu({ actions, label, buttonClassName = "h-10 w-10", contentClassName = "" }: {
  actions: (Action | false | null | undefined)[];
  /** accessible name of the ⋯ button, e.g. "Actions for Asha Verma" */
  label: string;
  buttonClassName?: string;
  /** e.g. "z-[75]" when the menu opens on top of the student-copy sheet (z-[60]) */
  contentClassName?: string;
}) {
  const list = actions.filter(Boolean) as Action[];
  if (!list.length) return null;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} className={`ck-icon-btn ${buttonClassName}`}>
          <MoreHorizontal size={18} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={`min-w-[13rem] rounded-xl p-1 font-halenoir ${contentClassName}`}>
        {list.map(a => (
          <DropdownMenuItem key={a.label} disabled={a.disabled} title={a.title} onSelect={() => setTimeout(a.onSelect, 0)}
            className={`min-h-[44px] gap-2 rounded-lg font-semibold ${a.danger ? "text-red-600 focus:text-red-700" : ""} ${a.className ?? ""}`}>
            <a.icon size={15} aria-hidden="true" className="shrink-0" /> {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
