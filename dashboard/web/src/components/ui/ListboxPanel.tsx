import { motion } from "framer-motion";
import { Check, Search } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { cn } from "../../lib/cn";
import { springs } from "../../motion";
import { glassSurface } from "./GlassPanel";
import type { ListboxOption, ListboxState } from "./useListbox";

export interface ListboxPanelProps {
  lb: ListboxState;
  selected: string[];
  multiple: boolean;
  label: string;
  emptyText: string;
}

interface OptionGroup {
  name: string | undefined;
  items: Array<{ option: ListboxOption; index: number }>;
}

/**
 * Splits the filtered options into consecutive runs that share a group name, keeping each option's flat index
 * (used for keyboard highlight and aria-activedescendant).
 */
function groupOptions(options: ListboxOption[]): OptionGroup[] {
  const groups: OptionGroup[] = [];
  options.forEach((option, index) => {
    const last = groups[groups.length - 1];
    if (last && last.name === option.group) last.items.push({ option, index });
    else groups.push({ name: option.group, items: [{ option, index }] });
  });
  return groups;
}

/**
 * Searchable popover list used by Select and MultiSelect. Focuses its search field on mount, exposes the
 * highlighted option via aria-activedescendant and renders group headers (role="group") when options have one.
 */
export function ListboxPanel({ lb, selected, multiple, label, emptyText }: ListboxPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const groups = useMemo(() => groupOptions(lb.filtered), [lb.filtered]);
  const activeId = lb.filtered.length > 0 ? lb.optionId(lb.active) : undefined;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  /** Keeps the highlighted option visible while moving with the keyboard. */
  useEffect(() => {
    if (!activeId) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[id="${activeId}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const renderOption = ({ option, index }: { option: ListboxOption; index: number }) => {
    const isSelected = selected.includes(option.value);
    return (
      <li
        key={option.value}
        id={lb.optionId(index)}
        role="option"
        aria-selected={isSelected}
        onMouseEnter={() => lb.setActive(index)}
        onMouseDown={event => event.preventDefault()}
        onClick={() => lb.pick(option.value)}
        className={cn(
          "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-control px-3 py-2 text-[15px] text-fg",
          index === lb.active && "bg-accent/12",
        )}
      >
        {option.leading}
        <span className="min-w-0 flex-1 truncate">{option.label}</span>
        {isSelected ? <Check className="size-4 shrink-0 text-accent" aria-hidden /> : null}
      </li>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.14 } }}
      transition={springs.snappy}
      className={cn(glassSurface, "absolute left-0 right-0 top-full z-50 mt-2 origin-top rounded-card bg-glass-solid p-2 shadow-float")}
    >
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={lb.listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          aria-label={`Buscar en ${label}`}
          placeholder="Buscar…"
          value={lb.query}
          onChange={event => lb.updateQuery(event.target.value)}
          className="min-h-11 w-full rounded-control bg-fg/5 py-2 pl-9 pr-3 text-[15px] text-fg placeholder:text-fg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-accent/35"
        />
      </div>
      <ul
        ref={listRef}
        id={lb.listId}
        role="listbox"
        aria-label={label}
        aria-multiselectable={multiple || undefined}
        className="mt-2 max-h-72 overflow-y-auto overscroll-contain"
      >
        {lb.filtered.length === 0 ? (
          <li role="presentation" className="px-3 py-6 text-center text-sm text-fg-muted">
            {emptyText}
          </li>
        ) : (
          groups.map((group, groupIndex) =>
            group.name === undefined ? (
              group.items.map(renderOption)
            ) : (
              <li key={`group-${groupIndex}-${group.name}`} role="presentation">
                <div
                  id={`${lb.listId}-g${groupIndex}`}
                  role="presentation"
                  className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wider text-fg-muted"
                >
                  {group.name}
                </div>
                <ul role="group" aria-labelledby={`${lb.listId}-g${groupIndex}`}>
                  {group.items.map(renderOption)}
                </ul>
              </li>
            ),
          )
        )}
      </ul>
    </motion.div>
  );
}
