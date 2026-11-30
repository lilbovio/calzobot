import { RotateCw } from "lucide-react";
import { Button } from "../components/ui/Button";
import { GlassPanel } from "../components/ui/GlassPanel";
import { BackgroundBlobs } from "./BackgroundBlobs";

/**
 * Shown when a route fails to render or its chunk cannot be loaded (for example after a new deploy).
 * Reloading fetches the current build.
 */
export function RouteError() {
  return (
    <main className="relative flex min-h-dvh items-center justify-center px-5 py-16">
      <BackgroundBlobs />
      <GlassPanel strong className="flex w-full max-w-md flex-col items-center gap-5 p-8 text-center sm:p-10">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">No se pudo cargar esta página</h1>
        <p className="text-[15px] leading-relaxed text-fg-muted">
          Puede que haya una versión nueva del panel o que se haya cortado la conexión. Recarga para intentarlo de nuevo.
        </p>
        <Button variant="primary" icon={RotateCw} onClick={() => window.location.reload()}>
          Recargar
        </Button>
      </GlassPanel>
    </main>
  );
}
