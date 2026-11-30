import { Compass } from "lucide-react";
import { Link } from "react-router";
import { buttonClasses } from "../components/ui/Button";
import { EmptyState } from "../components/ui/EmptyState";
import { GlassPanel } from "../components/ui/GlassPanel";

/**
 * Fallback for unknown routes inside the signed-in app.
 */
export default function NotFound() {
  return (
    <GlassPanel className="mt-6">
      <EmptyState
        icon={Compass}
        title="Página no encontrada"
        description="La dirección que buscas no existe o fue movida."
        action={
          <Link to="/" className={buttonClasses("primary", "md")}>
            Volver al resumen
          </Link>
        }
      />
    </GlassPanel>
  );
}
