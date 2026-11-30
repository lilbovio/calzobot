import { motion, useReducedMotion, type Variants } from "framer-motion";
import { useSearchParams } from "react-router";
import { TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { Input } from "../../components/ui/Input";
import { Tooltip } from "../../components/ui/Tooltip";
import { useToast } from "../../components/ui/Toast";
import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import type { WarnItem } from "../../lib/types";
import { staggerContainer, staggerItem } from "../../motion";
import { absoluteTime, relativeTime, useNow } from "../../lib/time";
import { displayName, isSnowflake, NO_REASON } from "./format";
import { useDebouncedValue, useLoadingReport } from "./hooks";
import { ListSkeleton, PanelError, StaleNotice } from "./States";
import type { ModerationDetail, PanelProps } from "./types";

const fadeItem: Variants = { hidden: { opacity: 0 }, show: { opacity: 1 } };
const ID_ERROR = "Introduce un ID válido: entre 17 y 20 dígitos.";

/**
 * Warns for the server's newest-first feed, filtered by ?userId=, with cursor pagination.
 */
export function WarnsPanel({ version, onLoadingChange, onOpen }: PanelProps) {
  const [params, setParams] = useSearchParams();
  const rawUserId = params.get("userId") ?? "";
  const filter = isSnowflake(rawUserId) ? rawUserId : null;

  const [draft, setDraft] = useState(rawUserId);
  const debounced = useDebouncedValue(draft.trim(), 300);
  const invalid = debounced !== "" && !isSnowflake(debounced);

  // Mirror the debounced search into the URL so the filter is linkable.
  useEffect(() => {
    const desired = invalid ? "" : debounced;
    if (desired === rawUserId) return;
    setParams(
      previous => {
        const next = new URLSearchParams(previous);
        if (desired) next.set("userId", desired);
        else next.delete("userId");
        return next;
      },
      { replace: true },
    );
    // rawUserId and setParams are read from the same render; only the typed value drives this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced, invalid]);

  const [items, setItems] = useState<WarnItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const generation = useRef(0);
  const { toast } = useToast();

  useLoadingReport(loading, onLoadingChange);

  useEffect(() => {
    const current = ++generation.current;
    setLoading(true);
    setError(null);
    api
      .warns({ userId: filter ?? undefined })
      .then(page => {
        if (generation.current !== current) return;
        setItems(page.items);
        setCursor(page.nextCursor);
        setLoading(false);
      })
      .catch((failure: unknown) => {
        if (generation.current !== current) return;
        setError(failure instanceof Error ? failure.message : "Algo salió mal. Inténtalo más tarde.");
        setLoading(false);
      });
    // version and retryTick are reload triggers, not inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, version, retryTick]);

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    const current = generation.current;
    setLoadingMore(true);
    try {
      const page = await api.warns({ userId: filter ?? undefined, cursor });
      if (generation.current !== current) return;
      setItems(previous => {
        const seen = new Set(previous.map(item => item.id));
        return [...previous, ...page.items.filter(item => !seen.has(item.id))];
      });
      setCursor(page.nextCursor);
    } catch (failure: unknown) {
      const message = failure instanceof Error ? failure.message : "Algo salió mal. Inténtalo más tarde.";
      toast({ tone: "error", title: "No se pudieron cargar más advertencias", description: message });
    } finally {
      setLoadingMore(false);
    }
  };

  const showSkeleton = loading && items.length === 0 && error === null;
  const showError = error !== null && items.length === 0;

  return (
    <Card title="Advertencias" description="Las más recientes primero. Filtra por el ID de un usuario.">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <Input
            label="ID de usuario"
            name="userId"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            placeholder="Ej. 123456789012345678"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            error={invalid ? ID_ERROR : undefined}
            hint={invalid ? undefined : "Déjalo vacío para ver todas."}
          />
        </div>
        {draft !== "" ? (
          <Button variant="ghost" size="sm" onClick={() => setDraft("")} className="self-start sm:mb-7 sm:self-auto">
            Limpiar
          </Button>
        ) : null}
      </div>

      {showSkeleton ? <ListSkeleton rows={3} /> : null}
      {showError ? <PanelError message={error} onRetry={() => setRetryTick(value => value + 1)} /> : null}
      {!showSkeleton && !showError && items.length === 0 ? (
        <EmptyState
          level={3}
          icon={TriangleAlert}
          title={filter ? "Sin advertencias para este usuario" : "Sin advertencias"}
          description={
            filter
              ? "Este ID no tiene advertencias registradas en el servidor."
              : "Cuando se registre una advertencia, aparecerá aquí."
          }
        />
      ) : null}

      {items.length > 0 ? (
        <>
          {error ? (
            <div className="mb-3">
              <StaleNotice onRetry={() => setRetryTick(value => value + 1)} />
            </div>
          ) : null}
          <WarnList items={items} onOpen={onOpen} />
          {cursor ? (
            <div className="mt-6 flex justify-center">
              <Button variant="secondary" onClick={loadMore} loading={loadingMore}>
                Cargar más
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function WarnList({ items, onOpen }: { items: WarnItem[]; onOpen: (detail: ModerationDetail) => void }) {
  const now = useNow(60_000);
  const reduce = useReducedMotion();
  return (
    <motion.ul
      aria-label="Advertencias"
      variants={staggerContainer}
      initial="hidden"
      animate="show"
      className="flex flex-col divide-y divide-hairline"
    >
      {items.map(item => (
        <WarnRow key={item.id} item={item} now={now} onOpen={onOpen} reduce={Boolean(reduce)} />
      ))}
    </motion.ul>
  );
}

interface WarnRowProps {
  item: WarnItem;
  now: number;
  onOpen: (detail: ModerationDetail) => void;
  reduce: boolean;
}

/**
 * One warning. The reason is clamped to three lines with a "Ver más" toggle when it overflows.
 */
function WarnRow({ item, now, onOpen, reduce }: WarnRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);
  const reasonRef = useRef<HTMLSpanElement>(null);
  const name = displayName(item.user, item.userId);
  const moderatorName = displayName(item.moderator, item.moderatorId);

  useLayoutEffect(() => {
    const element = reasonRef.current;
    if (!element || expanded) return;
    const measure = () => setClamped(element.scrollHeight > element.clientHeight + 1);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [item.reason, expanded]);

  const detail: ModerationDetail = { kind: "warn", item };
  const absolute = absoluteTime(item.timestamp);

  return (
    <motion.li layout={!reduce} variants={reduce ? fadeItem : staggerItem} className="py-1">
      <div className="rounded-control px-3 py-3 transition-colors duration-200 hover:bg-fg/5">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => onOpen(detail)}
            className="flex min-w-0 flex-1 items-start gap-3 rounded-control text-left outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40"
          >
            <Avatar name={name} src={item.user?.avatarUrl} size="md" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold tracking-tight text-fg">{name}</span>
              <span className="block truncate text-sm text-fg-muted">Por {moderatorName}</span>
              <span
                ref={reasonRef}
                className={cn("mt-1 block text-[15px] leading-relaxed text-fg", !expanded && "line-clamp-3")}
              >
                {item.reason || NO_REASON}
              </span>
            </span>
          </button>
          <Tooltip content={absolute}>
            <time
              dateTime={item.timestamp}
              tabIndex={0}
              className="shrink-0 rounded-sm pt-0.5 text-xs tabular-nums text-fg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40"
            >
              {relativeTime(item.timestamp, now)}
            </time>
          </Tooltip>
        </div>
        {clamped || expanded ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
            className="-my-2 ml-[40px] inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-accent outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40"
          >
            {expanded ? "Ver menos" : "Ver más"}
          </button>
        ) : null}
      </div>
    </motion.li>
  );
}
