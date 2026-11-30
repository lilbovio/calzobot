import { motion, useReducedMotion } from "framer-motion";
import { Card } from "../../components/ui/Card";
import { cn } from "../../lib/cn";
import type { Overview } from "../../lib/types";
import { formatCount, formatDuration, relativeTime } from "../../lib/time";

function StatusDot({ online }: { online: boolean }) {
  const reduce = useReducedMotion();
  return (
    <span aria-hidden className="relative flex size-3 shrink-0">
      {online && !reduce ? (
        <motion.span
          className="absolute inset-0 rounded-full bg-success"
          animate={{ scale: [1, 2.8], opacity: [0.55, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
        />
      ) : null}
      <span className={cn("relative size-3 rounded-full", online ? "bg-success" : "bg-fg/35")} />
    </span>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wider text-fg-muted">{label}</dt>
      <dd className="mt-1 truncate text-lg font-semibold tracking-tight text-fg tabular-nums">{value}</dd>
    </div>
  );
}

export interface BotStatusCardProps {
  bot: Overview["bot"];
  now: number;
}

/**
 * Bot health: a live dot (pulsing when online), uptime, latency, version and member count.
 */
export function BotStatusCard({ bot, now }: BotStatusCardProps) {
  const statusText = bot.online ? "En línea" : "Sin conexión";
  const lastSeen = bot.lastSeen ? relativeTime(bot.lastSeen, now) : null;

  return (
    <Card title="Estado del bot" description={lastSeen ? `Último latido ${lastSeen}.` : "Sin latidos registrados."}>
      <div className="flex items-center gap-3">
        <StatusDot online={bot.online} />
        <p className={cn("text-xl font-semibold tracking-tight", bot.online ? "text-success" : "text-fg-muted")}>{statusText}</p>
      </div>
      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        <Metric
          label="Tiempo activo"
          value={bot.online && bot.startedAt ? formatDuration(now - Date.parse(bot.startedAt)) : "—"}
        />
        <Metric label="Latencia" value={bot.ping === null ? "—" : `${bot.ping} ms`} />
        <Metric label="Versión" value={bot.version ?? "—"} />
        <Metric label="Miembros" value={formatCount(bot.memberCount)} />
      </dl>
    </Card>
  );
}
