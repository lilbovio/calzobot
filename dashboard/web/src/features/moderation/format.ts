import { formatDuration } from "../../lib/time";
import type { UserLite } from "../../lib/types";

const SNOWFLAKE = /^\d{17,20}$/;
const HOUR_MS = 3_600_000;

/** Text shown when a sanction has no reason stored. */
export const NO_REASON = "Sin razón indicada";

/**
 * True when the text is a Discord snowflake (17 to 20 digits).
 */
export function isSnowflake(value: string): boolean {
  return SNOWFLAKE.test(value);
}

/**
 * Name shown for a member: global name, then username, then the raw ID (or "Desconocido").
 */
export function displayName(user: UserLite | null | undefined, id: string | null | undefined): string {
  return user?.globalName ?? user?.username ?? id ?? "Desconocido";
}

/**
 * Countdown copy for a timed sanction. Past end dates read as pending (the bot releases on its next check).
 */
export function countdownLabel(endsAt: number, now: number, kind: "jail" | "ban"): string {
  const remaining = endsAt - now;
  if (Number.isNaN(remaining)) return "Sin fecha de fin";
  if (remaining <= 0) return kind === "jail" ? "Liberación pendiente" : "Expiración pendiente";
  return `${kind === "jail" ? "Sale" : "Expira"} en ${formatDuration(remaining)}`;
}

/**
 * Share of the sanction already served, 0 to 1. `scale` is the longest remaining time in the list.
 */
export function progressFraction(endsAt: number, now: number, scale: number): number {
  if (scale <= 0 || Number.isNaN(endsAt)) return 1;
  const remaining = Math.max(0, endsAt - now);
  return Math.min(1, Math.max(0, 1 - remaining / scale));
}

/**
 * Lower bound used to scale progress rings, so a single short sanction is not shown as nearly done.
 */
export function progressScale(endsAts: number[], now: number): number {
  const longest = endsAts.reduce((max, endsAt) => (Number.isNaN(endsAt) ? max : Math.max(max, endsAt - now)), 0);
  return Math.max(longest, HOUR_MS);
}

/**
 * "1 jail" / "3 jails": how many times the member has been jailed.
 */
export function timesJailedLabel(count: number): string {
  return `${count} ${count === 1 ? "jail" : "jails"}`;
}
