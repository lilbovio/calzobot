import { AnimatePresence, motion } from "framer-motion";
import { History } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorState } from "../../components/ui/ErrorState";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { SegmentedControl, type SegmentedOption } from "../../components/ui/SegmentedControl";
import { PageSkeleton } from "../../components/ui/Skeleton";
import { Toggle } from "../../components/ui/Toggle";
import { useNow } from "../../lib/time";
import { easeApple } from "../../motion";
import { ActivityTimeline } from "./ActivityTimeline";
import { useActivity } from "./useActivity";

type SourceFilter = "all" | "dashboard" | "command";

const FILTER_OPTIONS: SegmentedOption<SourceFilter>[] = [
  { value: "all", label: "Todo" },
  { value: "dashboard", label: "Panel" },
  { value: "command", label: "Comandos" },
];

/**
 * Full activity feed: source filter, timeline, cursor pagination with a
 * "Cargar más" button and optional infinite scroll.
 */
export function ActivityFeed() {
  const feed = useActivity();
  const now = useNow(30_000);
  const [filter, setFilter] = useState<SourceFilter>("all");
  const [autoLoad, setAutoLoad] = useState(true);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { nextCursor, loadMore } = feed;

  const visible = useMemo(
    () => (filter === "all" ? feed.items : feed.items.filter(item => item.source === filter)),
    [feed.items, filter],
  );

  useEffect(() => {
    const node = sentinelRef.current;
    if (!autoLoad || !nextCursor || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [autoLoad, nextCursor, loadMore]);

  return (
    <div className="flex flex-col gap-8">
      <GlassPanel className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <SegmentedControl
          label="Filtrar por origen"
          options={FILTER_OPTIONS}
          value={filter}
          onChange={setFilter}
          className="w-full sm:w-auto"
          fullWidth
        />
        <div className="sm:w-72">
          <Toggle
            checked={autoLoad}
            onChange={setAutoLoad}
            label="Cargar automáticamente"
            description="Carga más cambios al llegar al final."
          />
        </div>
      </GlassPanel>

      {feed.status === "loading" && feed.items.length === 0 ? (
        <PageSkeleton label="Cargando actividad" blocks={["h-24", "h-24", "h-24", "h-24"]} />
      ) : null}

      {feed.status === "error" && feed.items.length === 0 ? (
        <ErrorState
          title="No se pudo cargar la actividad"
          message={feed.error ?? "Inténtalo de nuevo en un momento."}
          onRetry={() => void feed.retry()}
        />
      ) : null}

      {feed.status === "ready" && feed.items.length === 0 ? (
        <GlassPanel className="rounded-card">
          <EmptyState
            icon={History}
            title="Todavía no hay cambios"
            description="Cuando alguien cambie la configuración desde el panel o con un comando, aparecerá aquí."
          />
        </GlassPanel>
      ) : null}

      {feed.items.length > 0 ? (
        <AnimatePresence mode="wait" initial={false}>
          {visible.length > 0 ? (
            <motion.div key="timeline" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, ease: easeApple }}>
              <ActivityTimeline items={visible} now={now} />
            </motion.div>
          ) : (
            <motion.p key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="py-10 text-center text-[15px] text-fg-muted">
              No hay cambios de este origen en lo cargado.
            </motion.p>
          )}
        </AnimatePresence>
      ) : null}

      {feed.items.length > 0 ? (
        <div className="flex flex-col items-center gap-3">
          <div ref={sentinelRef} aria-hidden className="h-px w-full" />
          {nextCursor ? (
            <Button variant="secondary" loading={feed.loadingMore} onClick={() => void loadMore()}>
              Cargar más
            </Button>
          ) : (
            <p className="text-sm text-fg-muted">No hay más cambios.</p>
          )}
          {feed.moreError ? (
            <p role="alert" className="text-sm text-danger">
              {feed.moreError}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
