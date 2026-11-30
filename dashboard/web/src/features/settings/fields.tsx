import { AnimatePresence, motion } from "framer-motion";
import type { ReactNode } from "react";
import { Select } from "../../components/ui/Select";
import { MultiSelect } from "../../components/ui/MultiSelect";
import { FieldLabel } from "../../components/ui/FieldLabel";
import { fieldClasses } from "../../components/ui/Input";
import type { ListboxOption } from "../../components/ui/useListbox";
import { cn } from "../../lib/cn";
import { easeApple } from "../../motion";

/**
 * Animated validation message. It grows in with height auto and collapses on exit.
 */
export function FieldError({ id, message }: { id: string; message: string | null | undefined }) {
  return (
    <AnimatePresence initial={false}>
      {message ? (
        <motion.p
          key="error"
          id={id}
          role="alert"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.22, ease: easeApple }}
          className="overflow-hidden text-sm leading-relaxed text-danger"
        >
          {message}
        </motion.p>
      ) : null}
    </AnimatePresence>
  );
}

/**
 * Help text below a field, referenced by aria-describedby.
 */
export function FieldHelp({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="text-sm leading-relaxed text-fg-muted">
      {children}
    </p>
  );
}

export interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  help?: string;
  error?: string | null;
  disabled?: boolean;
  placeholder?: string;
  maxLength?: number;
  showCounter?: boolean;
  multiline?: boolean;
  rows?: number;
  autoComplete?: string;
  required?: boolean;
}

/**
 * Labelled input or textarea. Help and error are linked through aria-describedby.
 */
export function TextField({
  id,
  label,
  value,
  onChange,
  help,
  error,
  disabled = false,
  placeholder,
  maxLength,
  showCounter = false,
  multiline = false,
  rows = 5,
  autoComplete,
  required = false,
}: TextFieldProps) {
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help ? helpId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  const overLimit = maxLength !== undefined && value.length > maxLength;
  const common = {
    id,
    value,
    disabled,
    placeholder,
    maxLength,
    autoComplete,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
  };

  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel
        htmlFor={id}
        required={required}
        aside={
          showCounter && maxLength !== undefined ? (
            <span className={cn("text-xs tabular-nums", overLimit ? "text-danger" : "text-fg-muted")}>
              {value.length}/{maxLength}
            </span>
          ) : null
        }
      >
        {label}
      </FieldLabel>
      {multiline ? (
        <textarea
          {...common}
          rows={rows}
          onChange={event => onChange(event.target.value)}
          className={cn(fieldClasses, "resize-y leading-relaxed")}
        />
      ) : (
        <input {...common} type="text" onChange={event => onChange(event.target.value)} className={fieldClasses} />
      )}
      {help ? <FieldHelp id={helpId}>{help}</FieldHelp> : null}
      <FieldError id={errorId} message={error} />
    </div>
  );
}

export interface SelectFieldProps {
  id: string;
  label: string;
  options: ListboxOption[];
  value: string;
  onChange: (value: string) => void;
  help: string;
  error?: string | null;
  disabled?: boolean;
  /** Shows "Obligatorio" next to the label. */
  required?: boolean;
  /** Shows a "Quitar" action when a value is set. */
  clearable?: boolean;
  placeholder?: string;
  emptyText?: string;
}

/**
 * Searchable single picker for channels, categories or roles. An empty string means no value. Help and error
 * text are linked to the trigger through aria-describedby.
 */
export function SelectField({
  id,
  label,
  options,
  value,
  onChange,
  help,
  error,
  disabled = false,
  required = false,
  clearable = false,
  placeholder = "Elige una opción",
  emptyText = "No hay opciones disponibles",
}: SelectFieldProps) {
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <Select
        label={label}
        options={options}
        value={value || null}
        onChange={onChange}
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        emptyText={emptyText}
        describedBy={[helpId, error ? errorId : null].filter(Boolean).join(" ")}
        invalid={Boolean(error)}
      />
      <div className="flex items-start justify-between gap-3">
        <FieldHelp id={helpId}>{help}</FieldHelp>
        {clearable && value && !disabled ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={`Quitar ${label.toLowerCase()}`}
            className="-my-2.5 inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm font-medium text-accent outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-accent/35"
          >
            Quitar
          </button>
        ) : null}
      </div>
      <FieldError id={errorId} message={error} />
    </div>
  );
}

export interface RoleFieldProps {
  label: string;
  options: ListboxOption[];
  value: string[];
  onChange: (value: string[]) => void;
  help: string;
  error?: string | null;
  disabled?: boolean;
  max?: number;
  id: string;
  emptyText?: string;
}

/**
 * Multi role picker with a limit. Help and error are linked to the trigger through aria-describedby.
 */
export function RoleField({ id, label, options, value, onChange, help, error, disabled = false, max, emptyText }: RoleFieldProps) {
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <MultiSelect
        label={label}
        options={options}
        value={value}
        onChange={onChange}
        max={max}
        placeholder="Elige uno o más roles"
        disabled={disabled}
        emptyText={emptyText ?? "No hay roles disponibles"}
        describedBy={[helpId, error ? errorId : null].filter(Boolean).join(" ")}
      />
      <FieldHelp id={helpId}>{help}</FieldHelp>
      <FieldError id={errorId} message={error} />
    </div>
  );
}
