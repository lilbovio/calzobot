import { useEffect, useState } from "react";

/**
 * Shared date, time and number formatting (Spanish), plus one ticking clock hook.
 * Every page uses these so relative labels and counters read the same everywhere.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const NUMBER = new Intl.NumberFormat("es");
const ABSOLUTE = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" });
const SHORT_DATE = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });
const DAY_LABEL = new Intl.DateTimeFormat("es", { weekday: "long", day: "numeric", month: "long" });

/**
 * Parses an ISO date; NaN when missing or invalid.
 */
function parse(iso: string | null | undefined): number {
  return iso ? Date.parse(iso) : Number.NaN;
}

/**
 * Thousands-separated integer, or an em dash when unknown.
 */
export function formatCount(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : NUMBER.format(value);
}

/**
 * Full local date and time, e.g. "29 nov 2026, 21:43". Em dash when invalid.
 */
export function absoluteTime(iso: string | null | undefined): string {
  const time = parse(iso);
  return Number.isNaN(time) ? "—" : ABSOLUTE.format(time);
}

/**
 * Duration as "3 d 4 h", "2 h 14 min", "12 min" or "45 s". Negative values count as zero.
 */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  if (minutes > 0) return `${minutes} min`;
  return `${totalSeconds % 60} s`;
}

/**
 * Short relative phrase: "hace un momento", "hace 5 min", "hace 3 h", "hace 2 d", or the date when older
 * than a week. Future dates read "en 5 min". `now` comes from useNow so one clock drives every label.
 */
export function relativeTime(iso: string | null | undefined, now: number): string {
  const time = parse(iso);
  if (Number.isNaN(time)) return "—";
  const diff = now - time;
  const abs = Math.abs(diff);
  if (abs < 45_000) return diff >= 0 ? "hace un momento" : "en un momento";
  if (abs >= 7 * DAY_MS) return SHORT_DATE.format(time);
  const amount =
    abs < HOUR_MS ? `${Math.floor(abs / MINUTE_MS)} min` : abs < DAY_MS ? `${Math.floor(abs / HOUR_MS)} h` : `${Math.floor(abs / DAY_MS)} d`;
  return diff >= 0 ? `hace ${amount}` : `en ${amount}`;
}

/**
 * Local calendar day key (YYYY-MM-DD), used to group timelines. Empty string when invalid.
 */
export function dayKey(value: string | number | null | undefined): string {
  const time = typeof value === "number" ? value : parse(value);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Heading for a day group: "Hoy", "Ayer" or the full date ("Sin fecha" when invalid).
 */
export function dayLabel(iso: string | null | undefined, now: number): string {
  const key = dayKey(iso);
  if (!key) return "Sin fecha";
  if (key === dayKey(now)) return "Hoy";
  if (key === dayKey(now - DAY_MS)) return "Ayer";
  const label = DAY_LABEL.format(parse(iso));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Current time in ms, refreshed every `intervalMs` while the tab is visible. Hidden tabs stop ticking and
 * catch up immediately when shown again. Pass `enabled: false` to stop entirely.
 */
export function useNow(intervalMs = 30_000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const start = () => {
      if (timer !== undefined) return;
      setNow(Date.now());
      timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    };
    const stop = () => {
      window.clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [intervalMs, enabled]);

  return now;
}
