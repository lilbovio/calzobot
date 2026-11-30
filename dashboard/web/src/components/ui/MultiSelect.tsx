import { AnimatePresence } from "framer-motion";
import { ChevronsUpDown } from "lucide-react";
import { useId } from "react";
import { cn } from "../../lib/cn";
import { FieldLabel } from "./FieldLabel";
import { fieldClasses } from "./Input";
import { ListboxPanel } from "./ListboxPanel";
import { useListbox, type ListboxOption } from "./useListbox";

export interface MultiSelectProps {
  label: string;
  options: ListboxOption[];
  value: string[];
  onChange: (value: string[]) => void;
  /** Upper bound; picking more than this is ignored and the counter explains it. */
  max?: number;
  placeholder?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  emptyText?: string;
  hideLabel?: boolean;
  required?: boolean;
  /** Ids of external help or error text, added to the trigger's aria-describedby. */
  describedBy?: string;
}

/**
 * Searchable multi-choice picker with optional group headers. The popover stays open while toggling options.
 */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
  max,
  placeholder = "Elige una o más opciones",
  hint,
  error,
  disabled = false,
  emptyText = "Sin resultados",
  hideLabel = false,
  required = false,
  describedBy,
}: MultiSelectProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const messageId = `${id}-message`;
  const selectedOptions = options.filter(option => value.includes(option.value));
  const atLimit = max !== undefined && value.length >= max;

  const toggle = (next: string) => {
    if (value.includes(next)) {
      onChange(value.filter(item => item !== next));
    } else if (!atLimit) {
      onChange([...value, next]);
    }
  };

  const lb = useListbox({ options, selected: value, multiple: true, onPick: toggle });

  const summary =
    selectedOptions.length === 0
      ? placeholder
      : selectedOptions.length <= 3
        ? selectedOptions.map(option => option.label).join(", ")
        : `${selectedOptions.length} seleccionados`;

  const helper = error ?? (max !== undefined ? `${value.length} de ${max} como máximo` : hint);
  const described = [describedBy, helper ? messageId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel id={labelId} required={required} hidden={hideLabel}>
        {label}
      </FieldLabel>
      <div ref={lb.rootRef} className="relative" onKeyDown={lb.onKeyDown}>
        <button
          ref={lb.triggerRef}
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={lb.open}
          aria-controls={lb.open ? lb.listId : undefined}
          aria-labelledby={labelId}
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
          onClick={lb.toggle}
          className={cn(fieldClasses, "flex cursor-pointer items-center gap-2.5 text-left")}
        >
          <span className={cn("min-w-0 flex-1 truncate", selectedOptions.length === 0 && "text-fg-muted")}>{summary}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-fg-muted" aria-hidden />
        </button>
        <AnimatePresence>
          {lb.open ? <ListboxPanel key="panel" lb={lb} selected={value} multiple label={label} emptyText={emptyText} /> : null}
        </AnimatePresence>
      </div>
      {helper ? (
        <p id={messageId} role={error ? "alert" : undefined} className={cn("text-sm", error ? "text-danger" : "text-fg-muted")}>
          {helper}
        </p>
      ) : null}
    </div>
  );
}
