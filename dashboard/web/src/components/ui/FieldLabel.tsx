import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export interface FieldLabelProps {
  id?: string;
  /** When set, renders a <label> for this control id; otherwise a <span> referenced by aria-labelledby. */
  htmlFor?: string;
  required?: boolean;
  hidden?: boolean;
  children: ReactNode;
  /** Right-aligned extra content, such as a character counter. */
  aside?: ReactNode;
}

/**
 * Form field label with an optional "Obligatorio" tag and a right-aligned slot.
 */
export function FieldLabel({ id, htmlFor, required = false, hidden = false, children, aside }: FieldLabelProps) {
  const text = (
    <>
      {children}
      {required ? <span className="ml-2 text-xs font-medium text-fg-muted">Obligatorio</span> : null}
    </>
  );
  const labelClass = "text-sm font-medium text-fg";
  return (
    <div className={cn("flex items-baseline justify-between gap-3", hidden && "sr-only")}>
      {htmlFor ? (
        <label id={id} htmlFor={htmlFor} className={labelClass}>
          {text}
        </label>
      ) : (
        <span id={id} className={labelClass}>
          {text}
        </span>
      )}
      {aside}
    </div>
  );
}
