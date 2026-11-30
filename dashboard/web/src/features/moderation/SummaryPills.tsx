import { motion, useReducedMotion } from "framer-motion";
import { ShieldCheck, Ban, TriangleAlert, type LucideIcon } from "lucide-react";
import { staggerContainer, staggerItem } from "../../motion";
import type { Overview } from "../../lib/types";

export interface SummaryPillsProps {
  counts: Overview["counts"] | null;
}

const PILLS: Array<{ key: keyof Overview["counts"]; label: string; icon: LucideIcon }> = [
  { key: "activeJails", label: "Jails activos", icon: ShieldCheck },
  { key: "tempBans", label: "Baneos temporales", icon: Ban },
  { key: "warns7d", label: "Advertencias (7 días)", icon: TriangleAlert },
];

/**
 * Three compact counters at the top of the page.
 */
export function SummaryPills({ counts }: SummaryPillsProps) {
  const reduce = useReducedMotion();
  return (
    <motion.ul
      aria-label="Resumen de moderación"
      variants={staggerContainer}
      initial={reduce ? false : "hidden"}
      animate="show"
      className="flex flex-wrap gap-2.5"
    >
      {PILLS.map(({ key, label, icon: Icon }) => (
        <motion.li
          key={key}
          variants={reduce ? undefined : staggerItem}
          className="flex items-center gap-2.5 rounded-full border border-glass-border bg-glass-strong px-4 py-2 text-sm text-fg-muted shadow-glass backdrop-blur-glass"
        >
          <Icon className="size-4 text-accent" aria-hidden />
          <span>{label}</span>
          <span className="font-semibold tabular-nums text-fg">{counts ? counts[key] : "—"}</span>
        </motion.li>
      ))}
    </motion.ul>
  );
}
