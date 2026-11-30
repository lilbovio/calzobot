import { ErrorState } from "../../components/ui/ErrorState";
import { PageSkeleton } from "../../components/ui/Skeleton";
import type { LoadStatus } from "./store";

/**
 * Placeholder shown until the settings load, or the shared error state with retry when loading failed.
 */
export function SettingsStatus({ status, error, onRetry }: { status: LoadStatus; error: string | null; onRetry: () => void }) {
  if (status === "error") {
    return (
      <ErrorState
        title="No se pudo cargar la configuración"
        message={error ?? "Inténtalo de nuevo en un momento."}
        onRetry={onRetry}
      />
    );
  }
  return <PageSkeleton label="Cargando configuración" />;
}
