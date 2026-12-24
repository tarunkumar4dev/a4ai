// Form controls. <Field> wires label, hint and error to its control by id (aria-describedby / aria-invalid);
// Input, Select (native — the phone's own picker) and Textarea share one look.
import {
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

const CONTROL =
  // 16 px text on touch screens so iOS doesn't zoom into the field on focus
  "w-full rounded-ds-md border border-line bg-surface px-3 text-ds-base text-ink placeholder:text-ink-muted [@media(pointer:coarse)]:text-ds-lg " +
  "hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-1 focus-visible:ring-offset-surface " +
  "disabled:cursor-not-allowed disabled:bg-canvas disabled:text-ink-muted " +
  "aria-[invalid=true]:border-status-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(CONTROL, "h-10 [@media(pointer:coarse)]:h-11", className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, rows = 4, ...rest }, ref) {
  return <textarea ref={ref} rows={rows} className={cn(CONTROL, "py-2 leading-relaxed", className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <div className="relative">
      <select ref={ref} className={cn(CONTROL, "h-10 appearance-none pr-9 [@media(pointer:coarse)]:h-11", className)} {...rest}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden="true" />
    </div>
  );
});

export interface FieldProps {
  label: ReactNode;
  /** One control (Input / Select / Textarea); it receives id, aria-describedby and aria-invalid. */
  children: ReactElement;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  className?: string;
}

export function Field({ label, children, hint, error, required, className }: FieldProps) {
  const auto = useId();
  const id = (isValidElement(children) && (children.props as { id?: string }).id) || auto;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="block text-ds-sm font-medium text-ink">
        {label}
        {required && <span className="text-ink-muted"> (required)</span>}
      </label>
      {isValidElement(children)
        ? cloneElement(children as ReactElement<Record<string, unknown>>, {
            id,
            "aria-describedby": describedBy,
            "aria-invalid": error ? true : undefined,
            required,
          })
        : children}
      {hint && !error && (
        <p id={hintId} className="text-ds-xs text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-ds-xs font-medium text-status-danger">
          {error}
        </p>
      )}
    </div>
  );
}
