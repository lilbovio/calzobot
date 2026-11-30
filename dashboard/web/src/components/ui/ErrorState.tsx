import { AlertCircle, RotateCw } from "lucide-react";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { GlassPanel } from "./GlassPanel";

export interface ErrorStateProps {
  /** What failed to load, e.g. "No se pudo cargar el resumen". */
  title: string;
  /** Message from the API (already Spanish and safe to show). */
  message: string;
  onRetry: () => void;
  /** `card` wraps it in a glass panel (page level); `inline` is for use inside an existing card. */
  variant?: "card" | "inline";
  level?: 2 | 3;
}

/**
 * The one load-error pattern: icon, title, the server's message and a retry button.
 */
export function ErrorState({ title, message, onRetry, variant = "card", level = 2 }: ErrorStateProps) {
  const body = (
    <div role="alert">
      <EmptyState
        icon={AlertCircle}
        tone="danger"
        level={level}
        title={title}
        description={message}
        action={
          <Button variant="secondary" size="sm" icon={RotateCw} onClick={onRetry}>
            Reintentar
          </Button>
        }
      />
    </div>
  );
  return variant === "card" ? <GlassPanel className="rounded-card">{body}</GlassPanel> : body;
}

/**
 * Slim banner for a failed background refresh while older data stays on screen.
 */
export function StaleBanner({
  onRetry,
  message = "No se pudo actualizar. Se muestran los últimos datos.",
}: {
  onRetry: () => void;
  message?: string;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger/20 bg-danger/10 px-4 py-2 text-sm text-danger"
    >
      <span>{message}</span>
      <Button variant="ghost" size="sm" icon={RotateCw} onClick={onRetry}>
        Reintentar
      </Button>
    </div>
  );
}
