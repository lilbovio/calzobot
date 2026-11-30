import { motion } from "framer-motion";
import { useId } from "react";
import { cn } from "../../lib/cn";
import { springs } from "../../motion";

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

/**
 * iOS-style switch with a spring-animated knob. Exposes role="switch".
 */
export function Toggle({ checked, onChange, label, description, disabled = false }: ToggleProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const descriptionId = `${id}-desc`;

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <span id={labelId} className="text-[15px] font-medium text-fg">
          {label}
        </span>
        {description ? (
          <p id={descriptionId} className="mt-0.5 text-sm text-fg-muted">
            {description}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={description ? descriptionId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full p-[2px] outline-none before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] transition-colors duration-300 ease-apple focus-visible:ring-[3px] focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-50",
          checked ? "bg-accent" : "bg-fg/15",
        )}
      >
        <motion.span
          aria-hidden
          className="block size-[27px] rounded-full bg-white shadow-md"
          animate={{ x: checked ? 20 : 0 }}
          transition={springs.snappy}
        />
      </button>
    </div>
  );
}
