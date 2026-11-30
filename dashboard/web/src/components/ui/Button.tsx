import { AnimatePresence, motion, type HTMLMotionProps } from "framer-motion";
import { Check, Loader2, type LucideIcon } from "lucide-react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { springs } from "../../motion";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive" | "save";
export type ButtonSize = "sm" | "md" | "lg";

const baseClasses =
  "relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium tracking-[-0.01em] outline-none transition-colors duration-200 ease-apple focus-visible:ring-[3px] focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-50";

const variantClasses: Record<ButtonVariant, string> = {
  primary: "bg-accent text-white shadow-lg shadow-accent/25 hover:brightness-110",
  save: "bg-accent text-white shadow-lg shadow-accent/25 hover:brightness-110",
  secondary: "border border-glass-border bg-glass-strong text-fg shadow-glass hover:bg-fg/5",
  ghost: "text-fg-muted hover:bg-fg/6 hover:text-fg",
  destructive: "bg-danger text-white shadow-lg shadow-danger/25 hover:brightness-110",
};

/** `sm` grows to 44 px on touch screens so every tap target meets the minimum size. */
const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-9 px-4 text-sm pointer-coarse:h-11",
  md: "h-11 px-5 text-[15px]",
  lg: "h-[52px] px-7 text-base",
};

/**
 * Class string for a button look, usable on links (router Link or anchor).
 */
export function buttonClasses(variant: ButtonVariant = "primary", size: ButtonSize = "md", className?: string): string {
  return cn(baseClasses, variantClasses[variant], sizeClasses[size], className);
}

export interface ButtonProps extends Omit<HTMLMotionProps<"button">, "children"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner and disables the button. */
  loading?: boolean;
  /**
   * Only for `variant="save"`: morphs the label into a checkmark.
   * The parent resets it after the feedback window.
   */
  success?: boolean;
  icon?: LucideIcon;
  children?: ReactNode;
}

/**
 * Pill button. The `save` variant animates its width and morphs into a checkmark on success.
 */
export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  success = false,
  icon: Icon,
  children,
  className,
  disabled = false,
  type = "button",
  ...rest
}: ButtonProps) {
  const isSave = variant === "save";
  const state = loading ? "loading" : isSave && success ? "success" : "idle";
  const inactive = disabled || loading;

  return (
    <motion.button
      {...rest}
      type={type}
      layout={isSave}
      transition={springs.snappy}
      whileTap={inactive ? undefined : { scale: 0.97 }}
      disabled={inactive}
      aria-busy={loading || undefined}
      className={buttonClasses(variant, size, cn(isSave && "min-w-[7rem]", className))}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={state}
          className="inline-flex items-center justify-center gap-2"
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.08 } }}
          transition={springs.snappy}
        >
          {state === "loading" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {state === "success" ? (
            <>
              <Check className="size-4" aria-hidden />
              <span className="sr-only">Guardado</span>
            </>
          ) : null}
          {state === "idle" && Icon ? <Icon className="size-4" aria-hidden /> : null}
          {state !== "success" ? children : null}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

export interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  children?: ReactNode;
}

/**
 * Anchor styled as a button, for full navigations such as /auth/login.
 */
export function ButtonLink({ variant = "primary", size = "md", icon: Icon, className, children, ...rest }: ButtonLinkProps) {
  return (
    <a {...rest} className={buttonClasses(variant, size, className)}>
      {Icon ? <Icon className="size-4" aria-hidden /> : null}
      {children}
    </a>
  );
}
