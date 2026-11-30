import { motion, useReducedMotion } from "framer-motion";
import { RefreshCw } from "lucide-react";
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
 * Large greeting with a subtle indicator of the background refresh, aligned right on desktop and below on phones.
 */
export function OverviewHero({ me, refreshing, lastUpdated, now }: OverviewHeroProps) {
  const reduce = useReducedMotion();
  const name = me.user.globalName ?? me.user.username;
  const updated = lastUpdated ? relativeTime(new Date(lastUpdated).toISOString(), now) : null;

  return (
    <motion.header
      initial={reduce ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-6"
    >
      <motion.h1
        variants={staggerItem}
        initial={reduce ? false : "hidden"}
        animate="show"
        className="min-w-0 text-5xl font-semibold tracking-[-0.045em] text-fg sm:text-7xl"
      >
        Hola, {name}
      </motion.h1>
      <p className="flex items-center gap-2 text-sm text-fg-muted sm:shrink-0 sm:pb-2">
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
    </motion.header>
  );
}
