import { ActivityFeed } from "../features/activity/ActivityFeed";
import { PageHeader } from "../components/ui/PageHeader";

/**
 * Actividad: audit log of settings changes, newest first.
 */
export default function Activity() {
  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Actividad" description="Historial de cambios de configuración, del más reciente al más antiguo." />
      <ActivityFeed />
    </div>
  );
}
