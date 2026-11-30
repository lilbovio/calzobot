import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  /** Heading level of the title: 2 on a page section, 3 inside a titled card. */
  level?: 2 | 3;
  /** Icon tint: neutral for "nothing here", danger for errors. */
  tone?: "neutral" | "danger";
}

/**
 * Centered message for lists or pages with no data, also used for load errors (see ErrorState).
 */
export function EmptyState({ icon: Icon, title, description, action, level = 2, tone = "neutral" }: EmptyStateProps) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <span
        className={cn(
          "flex size-14 items-center justify-center rounded-full",
          tone === "danger" ? "bg-danger/12 text-danger" : "bg-fg/6 text-fg-muted",
        )}
      >
        <Icon className="size-7" aria-hidden />
      </span>
      <Heading className="text-lg font-semibold tracking-tight text-fg">{title}</Heading>
      {description ? <p className="max-w-sm text-sm leading-relaxed text-fg-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
