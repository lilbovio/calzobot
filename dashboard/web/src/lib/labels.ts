import type { ActivitySource } from "./types";

/**
 * Spanish labels for every key that can appear in `settingschanges.key`.
 * Unknown keys fall back to the raw key via `settingLabel`.
 */
export const SETTING_LABELS: Record<string, string> = {
  LOG_CHANNEL_ID: "Canal de registros",
  AUDITORY_CHANNEL_ID: "Canal de auditoría",
  REPORT_CHANNEL_ID: "Canal de reportes",
  JAIL_ROLE_ID: "Rol de jail",
  TICKETS_CATEGORY_ID: "Categoría de tickets",
  videosChannel: "Canal de videos",
  youtubeChannelId: "Canal de YouTube",
  MOD_ROLES: "Roles de moderación",
  prefix: "Prefijo",
  welcome: "Bienvenida",
};

/**
 * Human label for a settings key, or the key itself when it is not mapped.
 */
export function settingLabel(key: string): string {
  return SETTING_LABELS[key] ?? key;
}

/**
 * Spanish label for where a change came from.
 */
export const SOURCE_LABELS: Record<ActivitySource, string> = {
  command: "Comando",
  dashboard: "Panel",
  import: "Importación",
};
