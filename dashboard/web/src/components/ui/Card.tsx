import { motion, type HTMLMotionProps } from "framer-motion";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { hoverLift } from "../../motion";
import { glassSurface } from "./GlassPanel";

export interface CardProps extends Omit<HTMLMotionProps<"div">, "title" | "children"> {
  children?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  hoverable?: boolean;
}

/**
 * Glass card with optional title, description and header actions.
 */
export function Card({ title, description, actions, hoverable = false, className, children, ...rest }: CardProps) {
  const hasHeader = Boolean(title || description || actions);
  return (
    <motion.div
      className={cn(glassSurface, "rounded-card bg-glass p-6 sm:p-7", className)}
      {...(hoverable ? hoverLift : {})}
      {...rest}
    >
      {hasHeader ? (
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title ? <h2 className="text-lg font-semibold tracking-tight text-fg">{title}</h2> : null}
            {description ? <p className="mt-1 text-sm leading-relaxed text-fg-muted">{description}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </motion.div>
  );
}
