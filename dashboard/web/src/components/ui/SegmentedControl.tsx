import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { useId, useRef, type KeyboardEvent } from "react";
import { cn } from "../../lib/cn";
import { springs } from "../../motion";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** Shorter label shown below the `sm` breakpoint; the full label stays the accessible name. */
  shortLabel?: string;
  icon?: LucideIcon;
}

export interface SegmentedControlProps<T extends string> {
  label: string;
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  /** Stretches to the container width with equal segments (narrow screens, menus). */
  fullWidth?: boolean;
}

/**
 * Radio-group style switch with a shared layoutId indicator that slides between segments.
 * Arrow keys move the selection.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
  fullWidth = false,
}: SegmentedControlProps<T>) {
  const indicatorId = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  const move = (from: number, delta: number, event: KeyboardEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const next = (from + delta + options.length) % options.length;
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    buttons.current[next]?.focus();
  };

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") move(index, 1, event);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") move(index, -1, event);
  };

  return (
    <div role="radiogroup" aria-label={label} className={cn("relative rounded-full bg-fg/6 p-1", fullWidth ? "flex w-full" : "inline-flex max-w-full", className)}>
      {options.map((option, index) => {
        const selected = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            ref={element => {
              buttons.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={onKeyDown(index)}
            aria-label={option.shortLabel ? option.label : undefined}
            className={cn(
              "relative isolate z-10 inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium outline-none transition-colors duration-200 focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:h-11",
              fullWidth && "flex-1",
              selected ? "text-fg" : "text-fg-muted hover:text-fg",
            )}
          >
            {selected ? (
              <motion.span
                layoutId={indicatorId}
                aria-hidden
                className="absolute inset-0 -z-10 rounded-full border border-glass-border bg-glass-solid shadow-glass"
                transition={springs.snappy}
              />
            ) : null}
            {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
            {option.shortLabel ? (
              <>
                <span className="truncate sm:hidden">{option.shortLabel}</span>
                <span className="hidden truncate sm:inline">{option.label}</span>
              </>
            ) : (
              <span className="truncate">{option.label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
