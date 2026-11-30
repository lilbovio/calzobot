import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useDismiss } from "../../lib/useDismiss";

export interface ListboxOption {
  value: string;
  label: string;
  leading?: ReactNode;
  /**
   * Group header shown above the option (for example the channel's category). Options of one group must be
   * adjacent; options without a group are listed without a header.
   */
  group?: string;
}

export interface UseListboxOptions {
  options: ListboxOption[];
  selected: string[];
  multiple: boolean;
  onPick: (value: string) => void;
}

export interface ListboxState {
  listId: string;
  rootRef: RefObject<HTMLDivElement>;
  triggerRef: RefObject<HTMLButtonElement>;
  open: boolean;
  query: string;
  filtered: ListboxOption[];
  active: number;
  updateQuery: (query: string) => void;
  setActive: (index: number) => void;
  optionId: (index: number) => string;
  toggle: () => void;
  pick: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * Shared state and keyboard handling for Select and MultiSelect popovers.
 * ArrowDown opens; arrows move the highlight; Enter picks; Escape closes and
 * returns focus to the trigger; outside press closes.
 */
export function useListbox({ options, selected, multiple, onPick }: UseListboxOptions): ListboxState {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [rawActive, setActive] = useState(0);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter(
      option => option.label.toLowerCase().includes(needle) || (option.group?.toLowerCase().includes(needle) ?? false),
    );
  }, [options, query]);

  const active = Math.min(rawActive, Math.max(filtered.length - 1, 0));

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const dismiss = useCallback(() => close(false), [close]);
  useDismiss(rootRef, open, dismiss);

  const openPanel = () => {
    setQuery("");
    setActive(Math.max(0, options.findIndex(option => selected.includes(option.value))));
    setOpen(true);
  };

  const pick = (value: string) => {
    onPick(value);
    if (!multiple) close(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!open) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        openPanel();
      }
      return;
    }
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActive(Math.min(active + 1, filtered.length - 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActive(Math.max(active - 1, 0));
        break;
      case "Enter": {
        const option = filtered[active];
        if (option) {
          event.preventDefault();
          pick(option.value);
        }
        break;
      }
      case "Escape":
        event.preventDefault();
        close(true);
        break;
      case "Tab":
        close();
        break;
      default:
        break;
    }
  };

  return {
    listId: `${id}-list`,
    rootRef,
    triggerRef,
    open,
    query,
    filtered,
    active,
    updateQuery: (next: string) => {
      setQuery(next);
      setActive(0);
    },
    setActive,
    optionId: (index: number) => `${id}-opt-${index}`,
    toggle: () => (open ? close(true) : openPanel()),
    pick,
    onKeyDown,
  };
}
