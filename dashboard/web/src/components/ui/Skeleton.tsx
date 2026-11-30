import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";

/**
 * Shimmering placeholder block shown while data loads. The shimmer is a transform-only CSS animation that
 * stops under prefers-reduced-motion.
 */
export function Skeleton({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div aria-hidden {...rest} className={cn("relative overflow-hidden rounded-control bg-fg/8", className)}>
      <div className="skeleton-shimmer absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent dark:via-white/8" />
    </div>
  );
}

/**
 * Loading placeholder for a whole page section: a few card-sized blocks with an accessible status label.
 */
export function PageSkeleton({ label, blocks = ["h-44", "h-32"] }: { label: string; blocks?: string[] }) {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label={label}>
      {blocks.map((height, index) => (
        <Skeleton key={index} className={cn(height, "rounded-card")} />
      ))}
    </div>
  );
}
