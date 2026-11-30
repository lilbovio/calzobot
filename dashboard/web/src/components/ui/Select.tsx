import { AnimatePresence } from "framer-motion";
import { ChevronsUpDown } from "lucide-react";
import { useId } from "react";
import { cn } from "../../lib/cn";
import { FieldLabel } from "./FieldLabel";
import { fieldClasses } from "./Input";
import { ListboxPanel } from "./ListboxPanel";
import { useListbox, type ListboxOption } from "./useListbox";

export interface SelectProps {
  label: string;
  options: ListboxOption[];
  value: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  emptyText?: string;
  hideLabel?: boolean;
  /** Shows "Obligatorio" next to the label. */
  required?: boolean;
  /** Ids of external help or error text, added to the trigger's aria-describedby. */
  describedBy?: string;
  /** Marks the trigger invalid when the error text lives outside the component. */
  invalid?: boolean;
}

/**
 * Searchable single-choice picker. Options may carry a leading node (channel '#', role color dot) and a group
 * name (rendered as a header, e.g. the channel's category).
 */
export function Select({
  label,
  options,
  value,
  onChange,
  placeholder = "Elige una opción",
  hint,
  error,
  disabled = false,
  emptyText = "Sin resultados",
  hideLabel = false,
  required = false,
  describedBy,
  invalid = false,
}: SelectProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const messageId = `${id}-message`;
  const selectedOption = value ? (options.find(option => option.value === value) ?? null) : null;
  const selectedValues = value ? [value] : [];
  const lb = useListbox({ options, selected: selectedValues, multiple: false, onPick: onChange });
  const described = [describedBy, error || hint ? messageId : null].filter(Boolean).join(" ") || undefined;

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
          aria-invalid={error || invalid ? true : undefined}
          onClick={lb.toggle}
          className={cn(fieldClasses, "flex cursor-pointer items-center gap-2.5 text-left")}
        >
          {selectedOption?.leading}
          <span className={cn("min-w-0 flex-1 truncate", !selectedOption && "text-fg-muted")}>
            {selectedOption ? (
              <>
                {selectedOption.label}
                {selectedOption.group ? <span className="text-fg-muted"> · {selectedOption.group}</span> : null}
              </>
            ) : value ? (
              "Elemento no disponible"
            ) : (
              placeholder
            )}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-fg-muted" aria-hidden />
        </button>
        <AnimatePresence>
          {lb.open ? (
            <ListboxPanel key="panel" lb={lb} selected={selectedValues} multiple={false} label={label} emptyText={emptyText} />
          ) : null}
        </AnimatePresence>
      </div>
      {error ? (
        <p id={messageId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={messageId} className="text-sm text-fg-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
