import { Lock } from "lucide-react";
import type { ReactNode } from "react";

export interface ReadOnlyNoticeProps {
  children?: ReactNode;
}

/**
 * Banner shown to moderators on sections only administrators can change.
 */
export function ReadOnlyNotice({ children }: ReadOnlyNoticeProps) {
  return (
    <div role="note" className="flex items-start gap-3 rounded-card border border-glass-border bg-glass px-5 py-4 text-sm leading-relaxed text-fg-muted backdrop-blur-glass">
      <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        {children ?? "Solo lectura. Tu rol de moderador te permite ver esta sección, pero solo un administrador puede cambiarla."}
      </p>
    </div>
  );
}
