import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";

/**
 * Shared classes for translucent glass surfaces (border, blur, shadow).
 */
export const glassSurface = "border border-glass-border backdrop-blur-glass backdrop-saturate-150 shadow-glass";

export interface GlassPanelProps extends HTMLAttributes<HTMLDivElement> {
  strong?: boolean;
}

/**
 * Translucent panel with a hairline border and layered shadow.
 */
export function GlassPanel({ strong = false, className, ...rest }: GlassPanelProps) {
  return <div className={cn(glassSurface, "rounded-panel", strong ? "bg-glass-strong" : "bg-glass", className)} {...rest} />;
}
