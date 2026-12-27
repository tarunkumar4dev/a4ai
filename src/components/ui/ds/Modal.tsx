// Dialog on Radix: focus trap, Esc closes, focus returns to the trigger, aria-labelledby/-describedby.
// Bottom sheet on phones, centred above 640 px. Portals into .dashboard-root (see portal.ts).
import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { LAYER_Z, portalHost } from "./portal";

export type ModalSize = "sm" | "md" | "lg";

const WIDTH: Record<ModalSize, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-lg",
  lg: "sm:max-w-2xl",
};

export interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons row, right-aligned (primary action last) */
  footer?: ReactNode;
  size?: ModalSize;
  testId?: string;
}

export function Modal({ open, onOpenChange, title, description, children, footer, size = "md", testId }: ModalProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={portalHost()}>
        <Dialog.Overlay className={cn("fixed inset-0 bg-[color:var(--color-overlay)]", LAYER_Z)} />
        <Dialog.Content
          data-testid={testId}
          className={cn(
            "fixed inset-x-0 bottom-0 flex max-h-[90dvh] w-full flex-col rounded-t-ds-lg border border-line bg-surface-raised text-ink shadow-ds-lg",
            "sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-ds-lg",
            "focus-visible:outline-none font-ui",
            WIDTH[size],
            LAYER_Z,
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-line-subtle px-5 py-4">
            <div className="min-w-0">
              <Dialog.Title className="text-ds-lg font-semibold tracking-ds-tight text-ink">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-0.5 text-ds-sm text-ink-secondary">{description}</Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">{title}</Dialog.Description>
              )}
            </div>
            <Dialog.Close
              aria-label="Close"
              className="-mr-1 grid h-9 w-9 shrink-0 place-items-center rounded-ds-sm text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-ds-base">{children}</div>
          {footer && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-line-subtle px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {footer}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
