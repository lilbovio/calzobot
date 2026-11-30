import { motion, useReducedMotion } from "framer-motion";
import { RefreshCw } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { staggerItem } from "../../motion";
import type { Me } from "../../lib/types";
import { relativeTime } from "../../lib/time";

export interface OverviewHeroProps {
  me: Me;
  refreshing: boolean;
  lastUpdated: number | null;
  now: number;
}

/**
 * Guild identity, a large greeting and a subtle indicator of the background refresh.
 */
export function OverviewHero({ me, refreshing, lastUpdated, now }: OverviewHeroProps) {
  const reduce = useReducedMotion();
  const name = me.user.globalName ?? me.user.username;
  const updated = lastUpdated ? relativeTime(new Date(lastUpdated).toISOString(), now) : null;

  return (
    <motion.header
      initial={reduce ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col gap-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={me.guild.name} src={me.guild.iconUrl} size="lg" />
          <p className="min-w-0 truncate text-base font-semibold tracking-tight text-fg-muted">{me.guild.name}</p>
        </div>
        <p className="flex items-center gap-2 text-sm text-fg-muted">
          {refreshing ? (
            <>
              <RefreshCw className="size-3.5 animate-spin" aria-hidden />
              <span>Actualizando…</span>
            </>
          ) : updated ? (
            <>
              <span className="size-1.5 rounded-full bg-fg/30" aria-hidden />
              <span>Actualizado {updated}</span>
            </>
          ) : null}
        </p>
      </div>
      <motion.h1
        variants={staggerItem}
        initial={reduce ? false : "hidden"}
        animate="show"
        className="text-5xl font-semibold tracking-[-0.045em] text-fg sm:text-7xl"
      >
        Hola, {name}
      </motion.h1>
    </motion.header>
  );
}
