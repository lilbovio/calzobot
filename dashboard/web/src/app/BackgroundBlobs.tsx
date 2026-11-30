import { motion, useReducedMotion } from "framer-motion";

interface BlobConfig {
  className: string;
  x: number[];
  y: number[];
  duration: number;
}

/**
 * Each blob is a radial gradient (soft edge without a blur filter), so the drift is a compositor-only
 * transform animation and nothing is re-rasterised per frame.
 */
const BLOBS: BlobConfig[] = [
  {
    className: "-left-[10%] -top-[12%] size-[46vmax] bg-[radial-gradient(closest-side,var(--c-blob-1),transparent)]",
    x: [0, 80, -30, 0],
    y: [0, 60, 20, 0],
    duration: 28,
  },
  {
    className: "-right-[14%] top-[18%] size-[40vmax] bg-[radial-gradient(closest-side,var(--c-blob-2),transparent)]",
    x: [0, -70, 20, 0],
    y: [0, -50, 40, 0],
    duration: 34,
  },
  {
    className: "-bottom-[18%] left-[25%] size-[44vmax] bg-[radial-gradient(closest-side,var(--c-blob-3),transparent)]",
    x: [0, 50, -60, 0],
    y: [0, -40, -20, 0],
    duration: 30,
  },
];

/**
 * Very low-contrast drifting color blobs behind the app. Only transform animates; nothing moves when the user
 * prefers reduced motion.
 */
export function BackgroundBlobs() {
  const reduce = useReducedMotion();
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {BLOBS.map((blob, index) => (
        <motion.div
          key={index}
          className={`absolute rounded-full opacity-60 ${reduce ? "" : "will-change-transform"} ${blob.className}`}
          animate={reduce ? undefined : { x: blob.x, y: blob.y, scale: [1, 1.08, 0.96, 1] }}
          transition={{ duration: blob.duration, repeat: Infinity, ease: "easeInOut" }}
        />
      ))}
    </div>
  );
}
