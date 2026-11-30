import { animate, motion, useReducedMotion } from "framer-motion";
import { Clock, Ticket, TriangleAlert, Lock, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Card } from "../../components/ui/Card";
import { easeApple, staggerContainer, staggerItem } from "../../motion";
import type { Overview } from "../../lib/types";
import { formatCount } from "../../lib/time";

/**
 * Animates from the previous value to `value`. With reduced motion it sets the value directly.
 * The animated text is hidden from assistive tech; a static copy is read instead.
 */
function CountUp({ value }: { value: number }) {
  const reduce = useReducedMotion();
  const [display, setDisplay] = useState(reduce ? value : 0);
  const shown = useRef(reduce ? value : 0);

  useEffect(() => {
    if (reduce) {
      shown.current = value;
      setDisplay(value);
      return;
    }
    const controls = animate(shown.current, value, {
      duration: 0.9,
      ease: easeApple,
      onUpdate: latest => {
        shown.current = latest;
        setDisplay(Math.round(latest));
      },
    });
    return () => controls.stop();
  }, [value, reduce]);

  return (
    <>
      <span aria-hidden>{formatCount(display)}</span>
      <span className="sr-only">{formatCount(value)}</span>
    </>
  );
}

interface TileSpec {
  key: keyof Overview["counts"];
  label: string;
  icon: LucideIcon;
  tone: string;
}

const TILES: TileSpec[] = [
  { key: "activeJails", label: "Jails activos", icon: Lock, tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  { key: "tempBans", label: "Baneos temporales", icon: Clock, tone: "bg-danger/12 text-danger" },
  { key: "warns7d", label: "Advertencias (7 días)", icon: TriangleAlert, tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  { key: "openTickets", label: "Tickets abiertos", icon: Ticket, tone: "bg-accent/12 text-accent" },
];

export interface StatTilesProps {
  counts: Overview["counts"];
}

/**
 * Four counters with count-up numbers, staggered in.
 */
export function StatTiles({ counts }: StatTilesProps) {
  const reduce = useReducedMotion();
  return (
    <motion.ul
      variants={staggerContainer}
      initial={reduce ? false : "hidden"}
      animate="show"
      className="grid grid-cols-2 gap-4 md:grid-cols-4"
    >
      {TILES.map(tile => {
        const Icon = tile.icon;
        return (
          <motion.li key={tile.key} variants={staggerItem} className="flex">
            <Card hoverable className="flex w-full flex-col gap-4 p-5 sm:p-6">
              <span className={`flex size-10 items-center justify-center rounded-full ${tile.tone}`}>
                <Icon className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-4xl font-semibold tracking-[-0.03em] tabular-nums text-fg sm:text-5xl">
                  <CountUp value={counts[tile.key]} />
                </p>
                <p className="mt-1 text-sm font-medium text-fg-muted">{tile.label}</p>
              </div>
            </Card>
          </motion.li>
        );
      })}
    </motion.ul>
  );
}
