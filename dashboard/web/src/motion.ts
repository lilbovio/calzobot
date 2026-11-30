import type { Transition, Variants } from "framer-motion";

/**
 * Apple-like cubic-bezier used for non-elastic transitions.
 */
export const easeApple: [number, number, number, number] = [0.25, 0.1, 0.25, 1];

/**
 * Shared spring configs. `soft` for entrances and panels, `snappy` for controls.
 */
export const springs = {
  soft: { type: "spring", stiffness: 170, damping: 24, mass: 0.9 },
  snappy: { type: "spring", stiffness: 420, damping: 32, mass: 0.7 },
} satisfies Record<string, Transition>;

/**
 * Route-level transition: fade and a 12px rise. Only opacity and transform animate (no filter), so it stays
 * on the compositor even for long pages.
 */
export const pageVariants: Variants = {
  initial: { opacity: 0, y: 12 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.4, ease: easeApple },
  },
  exit: {
    opacity: 0,
    y: -6,
    transition: { duration: 0.18, ease: easeApple },
  },
};

/**
 * Stagger container; children use `staggerItem`.
 */
export const staggerContainer: Variants = {
  hidden: {},
  show: {
    transition: { staggerChildren: 0.06, delayChildren: 0.04 },
  },
};

/**
 * Stagger child entrance with the soft spring.
 */
export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: springs.soft },
};

/**
 * Hover lift for interactive cards. Spread onto a motion element.
 */
export const hoverLift = {
  whileHover: { y: -4 },
  whileTap: { scale: 0.99 },
  transition: springs.snappy,
};
