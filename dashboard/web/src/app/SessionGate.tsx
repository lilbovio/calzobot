import { RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../components/ui/Button";
import { GlassPanel } from "../components/ui/GlassPanel";
import { Skeleton } from "../components/ui/Skeleton";
import Login from "../pages/Login";
import NoAccess from "../pages/NoAccess";
import { useSession } from "./SessionProvider";

/**
 * Decides what the whole app shows: a loader, the login screen (anonymous),
 * the no-access screen (signed in, role null), a retryable error, or the children when signed in.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const { state, refresh } = useSession();

  switch (state.status) {
    case "loading":
      return (
        <div className="flex min-h-dvh items-center justify-center px-6" role="status" aria-label="Cargando sesión">
          <Skeleton className="h-14 w-56 rounded-full" />
        </div>
      );
    case "anonymous":
      return <Login />;
    case "no-access":
      return <NoAccess />;
    case "error":
      return (
        <main className="flex min-h-dvh items-center justify-center px-5">
          <GlassPanel strong className="flex max-w-md flex-col items-center gap-5 p-8 text-center">
            <h1 className="text-2xl font-semibold tracking-tight text-fg">No se pudo cargar tu sesión</h1>
            <p className="text-[15px] leading-relaxed text-fg-muted">{state.message}</p>
            <Button variant="secondary" icon={RotateCw} onClick={() => void refresh()}>
              Reintentar
            </Button>
          </GlassPanel>
        </main>
      );
    case "ready":
      return <>{children}</>;
  }
}
