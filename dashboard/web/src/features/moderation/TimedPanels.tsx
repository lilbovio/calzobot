import { motion, useReducedMotion, type Variants } from "framer-motion";
import { Ban, ShieldCheck, type LucideIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Avatar } from "../../components/ui/Avatar";
import { Badge } from "../../components/ui/Badge";
import { Card } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import type { JailItem, TempBanItem, UserLite } from "../../lib/types";
import { staggerContainer, staggerItem } from "../../motion";
import { absoluteTime, useNow } from "../../lib/time";
import { countdownLabel, displayName, NO_REASON, progressFraction, progressScale, timesJailedLabel } from "./format";
import { useLoadingReport, useResource } from "./hooks";
import { ProgressRing } from "./ProgressRing";
import { ListSkeleton, PanelError, StaleNotice } from "./States";
import type { ModerationDetail, PanelProps } from "./types";

const fadeItem: Variants = { hidden: { opacity: 0 }, show: { opacity: 1 } };

interface TimedEntry {
  key: string;
  userId: string;
  user: UserLite | null;
  reason: string;
  endsAt: number;
  endsIso: string;
  detail: ModerationDetail;
  badge: ReactNode;
}

function toEntries(items: JailItem[] | TempBanItem[], kind: "jail" | "ban"): TimedEntry[] {
  const entries = items.map((raw): TimedEntry => {
    if (kind === "jail") {
      const item = raw as JailItem;
      return {
        key: item.userId,
        userId: item.userId,
        user: item.user,
        reason: item.razon ?? NO_REASON,
        endsAt: new Date(item.liberacion).getTime(),
        endsIso: item.liberacion,
        detail: { kind: "jail", item },
        badge: <Badge tone="warning">{timesJailedLabel(item.timesJailed)}</Badge>,
      };
    }
    const item = raw as TempBanItem;
    return {
      key: `${item.userId}-${item.expiresAt}`,
      userId: item.userId,
      user: item.user,
      reason: item.reason ?? NO_REASON,
      endsAt: new Date(item.expiresAt).getTime(),
      endsIso: item.expiresAt,
      detail: { kind: "ban", item },
      badge: <Badge tone="danger">Baneo temporal</Badge>,
    };
  });
  return entries.sort((a, b) => a.endsAt - b.endsAt);
}

interface TimedListProps {
  kind: "jail" | "ban";
  entries: TimedEntry[];
  now: number;
  onOpen: (detail: ModerationDetail) => void;
}

/**
 * Rows with avatar, reason, live countdown and a progress ring. Soonest end first.
 */
function TimedList({ kind, entries, now, onOpen }: TimedListProps) {
  const reduce = useReducedMotion();
  const scale = useMemo(() => progressScale(entries.map(entry => entry.endsAt), now), [entries, now]);

  return (
    <motion.ul
      aria-label={kind === "jail" ? "Jails activos" : "Baneos temporales"}
      variants={staggerContainer}
      initial="hidden"
      animate="show"
      className="flex flex-col divide-y divide-hairline"
    >
      {entries.map(entry => {
        const name = displayName(entry.user, entry.userId);
        const progress = progressFraction(entry.endsAt, now, scale);
        const countdown = countdownLabel(entry.endsAt, now, kind);
        const pending = countdown.includes("pendiente");
        return (
          <motion.li key={entry.key} variants={reduce ? fadeItem : staggerItem}>
            <button
              type="button"
              onClick={() => onOpen(entry.detail)}
              className="flex w-full items-center gap-4 rounded-control px-3 py-3.5 text-left outline-none transition-colors duration-200 hover:bg-fg/5 focus-visible:ring-[3px] focus-visible:ring-accent/40"
            >
              <Avatar name={name} src={entry.user?.avatarUrl} size="md" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-semibold tracking-tight text-fg">{name}</span>
                  {entry.badge}
                </span>
                <span className="mt-0.5 block truncate text-sm text-fg-muted">{entry.reason}</span>
                <span className={cn("mt-0.5 block text-sm tabular-nums sm:hidden", pending ? "text-fg-muted" : "text-fg")}>
                  {countdown}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-3">
                <span className="hidden flex-col items-end text-right sm:flex">
                  <span className={cn("text-sm font-medium tabular-nums", pending ? "text-fg-muted" : "text-fg")}>{countdown}</span>
                  <span className="text-xs tabular-nums text-fg-muted">{absoluteTime(entry.endsIso)}</span>
                </span>
                <ProgressRing value={progress} />
              </span>
            </button>
          </motion.li>
        );
      })}
    </motion.ul>
  );
}

interface TimedPanelBodyProps {
  kind: "jail" | "ban";
  loading: boolean;
  error: string | null;
  hasData: boolean;
  entries: TimedEntry[];
  onRetry: () => void;
  onOpen: (detail: ModerationDetail) => void;
  emptyIcon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
}

function TimedPanelBody(props: TimedPanelBodyProps) {
  const { kind, loading, error, hasData, entries, onRetry, onOpen } = props;
  const now = useNow(1000);

  if (!hasData && loading) return <ListSkeleton />;
  if (!hasData && error) return <PanelError message={error} onRetry={onRetry} />;
  if (entries.length === 0) {
    return <EmptyState level={3} icon={props.emptyIcon} title={props.emptyTitle} description={props.emptyDescription} />;
  }
  return (
    <div className="flex flex-col gap-4">
      {error ? <StaleNotice onRetry={onRetry} /> : null}
      <TimedList kind={kind} entries={entries} now={now} onOpen={onOpen} />
    </div>
  );
}

/**
 * Active jails, soonest release first.
 */
export function JailsPanel({ version, onLoadingChange, onOpen }: PanelProps) {
  const resource = useResource(api.jails, [version]);
  useLoadingReport(resource.loading, onLoadingChange);
  const entries = useMemo(() => (resource.data ? toEntries(resource.data.items, "jail") : []), [resource.data]);

  return (
    <Card title="Jails activos" description="Ordenados por liberación más cercana.">
      <TimedPanelBody
        kind="jail"
        loading={resource.loading}
        error={resource.error}
        hasData={resource.data !== null}
        entries={entries}
        onRetry={resource.reload}
        onOpen={onOpen}
        emptyIcon={ShieldCheck}
        emptyTitle="No hay jails activos"
        emptyDescription="Cuando un moderador aplique un jail, aparecerá aquí con su hora de liberación."
      />
    </Card>
  );
}

/**
 * Active temporary bans, soonest expiry first.
 */
export function BansPanel({ version, onLoadingChange, onOpen }: PanelProps) {
  const resource = useResource(api.tempBans, [version]);
  useLoadingReport(resource.loading, onLoadingChange);
  const entries = useMemo(() => (resource.data ? toEntries(resource.data.items, "ban") : []), [resource.data]);

  return (
    <Card title="Baneos temporales" description="Ordenados por expiración más cercana.">
      <TimedPanelBody
        kind="ban"
        loading={resource.loading}
        error={resource.error}
        hasData={resource.data !== null}
        entries={entries}
        onRetry={resource.reload}
        onOpen={onOpen}
        emptyIcon={Ban}
        emptyTitle="No hay baneos temporales"
        emptyDescription="Los baneos temporales aparecerán aquí hasta que expiren."
      />
    </Card>
  );
}
