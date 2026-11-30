import { motion, useReducedMotion } from "framer-motion";
import { Link } from "react-router";
import { Card } from "../../components/ui/Card";
import { staggerContainer, staggerItem } from "../../motion";
import type { Activity } from "../../lib/types";
import { ActivityItem } from "../activity/ActivityItem";

export interface RecentActivityCardProps {
  items: Activity[];
  now: number;
}

/**
 * Latest five settings changes, linking to the full activity page.
 */
export function RecentActivityCard({ items, now }: RecentActivityCardProps) {
  const reduce = useReducedMotion();
  const recent = items.slice(0, 5);

  return (
    <Card
      title="Actividad reciente"
      description="Últimos cambios de configuración."
      actions={
        <Link to="/actividad" className="rounded-full px-3 py-1.5 text-sm font-medium text-accent outline-none transition-colors hover:bg-accent/10 focus-visible:ring-[3px] focus-visible:ring-accent/40">
          Ver todo
        </Link>
      }
    >
      {recent.length === 0 ? (
        <p className="text-[15px] text-fg-muted">Todavía no hay cambios registrados.</p>
      ) : (
        <motion.ol
          variants={staggerContainer}
          initial={reduce ? false : "hidden"}
          animate="show"
          className="flex flex-col gap-3"
        >
          {recent.map(item => (
            <motion.li
              key={item.id}
              variants={staggerItem}
              className="rounded-control border border-glass-border bg-glass-strong/60 p-4"
            >
              <ActivityItem item={item} now={now} />
            </motion.li>
          ))}
        </motion.ol>
      )}
    </Card>
  );
}
