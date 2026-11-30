import { AnimatePresence, motion, useReducedMotion, type Variants } from "framer-motion";
import { useMemo } from "react";
import { springs } from "../../motion";
import type { Activity } from "../../lib/types";
import { ActivityItem } from "./ActivityItem";
import { dayKey, dayLabel } from "../../lib/time";

/** Entrance stagger is capped so long pages do not wait too long. */
const STAGGER_STEP = 0.05;
const STAGGER_CAP = 8;
const PAGE_SIZE = 25;

const entrance: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: (delay: number) => ({ opacity: 1, y: 0, transition: { ...springs.soft, delay } }),
};

interface DayGroup {
  key: string;
  label: string;
  items: Array<{ item: Activity; index: number }>;
}

export interface ActivityTimelineProps {
  items: Activity[];
  now: number;
}

/**
 * Newest-first timeline grouped by local day. Each day is a labelled section with its
 * own ordered list. Items stagger in and slide to their place when the list changes.
 */
export function ActivityTimeline({ items, now }: ActivityTimelineProps) {
  const reduce = useReducedMotion();

  const groups = useMemo(() => {
    const result: DayGroup[] = [];
    items.forEach((item, index) => {
      const key = dayKey(item.createdAt);
      let group = result[result.length - 1];
      if (!group || group.key !== key) {
        group = { key, label: dayLabel(item.createdAt, now), items: [] };
        result.push(group);
      }
      group.items.push({ item, index });
    });
    return result;
  }, [items, now]);

  return (
    <div className="flex flex-col gap-8">
      {groups.map(group => (
        <section key={group.key || "sin-fecha"} aria-labelledby={`day-${group.key || "sin-fecha"}`} className="flex flex-col gap-4">
          <h2 id={`day-${group.key || "sin-fecha"}`} className="text-sm font-semibold uppercase tracking-[0.12em] text-fg-muted">
            {group.label}
          </h2>
          <ol className="flex flex-col gap-3">
            <AnimatePresence>
              {group.items.map(({ item, index }) => (
                <motion.li
                  key={item.id}
                  layout={!reduce}
                  variants={entrance}
                  custom={Math.min(index % PAGE_SIZE, STAGGER_CAP) * STAGGER_STEP}
                  initial={reduce ? false : "hidden"}
                  animate="show"
                  exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.15 } }}
                  whileHover={reduce ? undefined : { y: -2 }}
                  transition={springs.snappy}
                  className="relative rounded-card border border-glass-border bg-glass p-4 shadow-glass backdrop-blur-glass sm:p-5"
                >
                  <ActivityItem item={item} now={now} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        </section>
      ))}
    </div>
  );
}
