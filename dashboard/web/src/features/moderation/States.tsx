import { ErrorState, StaleBanner } from "../../components/ui/ErrorState";
import { Skeleton } from "../../components/ui/Skeleton";

/**
 * Placeholder rows shown before the first response arrives.
 */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-4 py-2" role="status" aria-label="Cargando">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4 px-3 py-2">
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-40 max-w-[60%]" />
            <Skeleton className="h-3 w-64 max-w-[85%]" />
          </div>
          <Skeleton className="hidden size-9 shrink-0 rounded-full sm:block" />
        </div>
      ))}
    </div>
  );
}

/**
 * Load error inside a panel card (the shared ErrorState, inline, with an h3 under the card title).
 */
export function PanelError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <ErrorState variant="inline" level={3} title="No se pudieron cargar los datos" message={message} onRetry={onRetry} />;
}

/**
 * Notice for a failed refresh while the previous list stays visible.
 */
export function StaleNotice({ onRetry }: { onRetry: () => void }) {
  return <StaleBanner onRetry={onRetry} message="No se pudo actualizar la lista. Se muestran los datos anteriores." />;
}
