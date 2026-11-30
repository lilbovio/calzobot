import { ErrorState, StaleBanner } from "../components/ui/ErrorState";
import { Skeleton } from "../components/ui/Skeleton";
import { useSession } from "../app/SessionProvider";
import { useNow } from "../lib/time";
import { BotStatusCard } from "../features/overview/BotStatusCard";
import { OverviewHero } from "../features/overview/OverviewHero";
import { RecentActivityCard } from "../features/overview/RecentActivityCard";
import { StatTiles } from "../features/overview/StatTiles";
import { useOverview } from "../features/overview/useOverview";

/**
 * Resumen: greeting, bot status, counters and the latest activity. Refreshes every 30 s while visible.
 */
export default function Overview() {
  const { me } = useSession();
  const overview = useOverview();
  const now = useNow(30_000);

  if (!me) return null;

  if (overview.error && !overview.data) {
    return (
      <div className="flex flex-col gap-8">
        <h1 className="sr-only">Resumen</h1>
        <ErrorState title="No se pudo cargar el resumen" message={overview.error} onRetry={() => void overview.retry()} />
      </div>
    );
  }

  const data = overview.data;

  return (
    <div className="flex flex-col gap-8" aria-busy={overview.loading || undefined}>
      <OverviewHero me={me} refreshing={overview.refreshing} lastUpdated={overview.lastUpdated} now={now} />

      {overview.error && data ? <StaleBanner onRetry={() => void overview.retry()} /> : null}

      {data ? (
        <>
          <BotStatusCard bot={data.bot} now={now} />
          <StatTiles counts={data.counts} />
          <RecentActivityCard items={data.recent} now={now} />
        </>
      ) : (
        <div className="flex flex-col gap-6" role="status" aria-label="Cargando resumen">
          <Skeleton className="h-44 rounded-card" />
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-36 rounded-card" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-card" />
        </div>
      )}
    </div>
  );
}
