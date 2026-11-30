import { ArrowRight } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Badge, type BadgeTone } from "../../components/ui/Badge";
import { Tooltip } from "../../components/ui/Tooltip";
import { SOURCE_LABELS, settingLabel } from "../../lib/labels";
import type { Activity, ActivitySource } from "../../lib/types";
import { absoluteTime, relativeTime } from "../../lib/time";
import { IdPill, ValueView } from "./ValueView";

const SOURCE_TONE: Record<ActivitySource, BadgeTone> = {
  command: "accent",
  dashboard: "success",
  import: "warning",
};

export interface ActivityItemProps {
  item: Activity;
  /** Current time in ms, from useNow. */
  now: number;
}

/**
 * One settings change: who, what, old to new value, source and time.
 * Rendered inside a list item by the caller.
 */
export function ActivityItem({ item, now }: ActivityItemProps) {
  const name = item.actor ? (item.actor.globalName ?? item.actor.username) : null;
  const label = settingLabel(item.key);

  return (
    <div className="flex min-w-0 gap-3">
      <Avatar name={name ?? "Usuario desconocido"} src={item.actor?.avatarUrl} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-snug text-fg">
          {name ? (
            <span className="font-semibold">{name}</span>
          ) : (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className="font-semibold">Usuario desconocido</span>
              {item.actorId ? <IdPill value={item.actorId} /> : null}
            </span>
          )}{" "}
          <span className="text-fg-muted">cambió</span> <span className="font-medium">{label}</span>
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
          <span className="sr-only">Valor anterior:</span>
          <ValueView settingKey={item.key} value={item.oldValue} />
          <ArrowRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
          <span className="sr-only">Valor nuevo:</span>
          <ValueView settingKey={item.key} value={item.newValue} />
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-fg-muted">
          {item.source ? <Badge tone={SOURCE_TONE[item.source] ?? "neutral"}>{SOURCE_LABELS[item.source] ?? item.source}</Badge> : null}
          {item.createdAt ? (
            <Tooltip content={absoluteTime(item.createdAt)}>
              <time
                dateTime={item.createdAt}
                tabIndex={0}
                className="cursor-default rounded-sm underline decoration-dotted underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40"
              >
                {relativeTime(item.createdAt, now)}
              </time>
            </Tooltip>
          ) : null}
        </div>
      </div>
    </div>
  );
}
