/**
 * API response shapes. Mirrors dashboard/CONTRACT.md. Dates arrive as ISO strings.
 */

/** Role in the managed guild. `Me.role` is `null` for an account without access. */
export type Role = "admin" | "mod";

/** Discord user summary. `avatarUrl` is always set (the server falls back to Discord's default avatar). */
export interface UserLite {
  id: string;
  username: string;
  globalName: string | null;
  avatarUrl: string;
}

export interface Me {
  user: UserLite;
  role: Role | null;
  csrfToken: string;
  guild: { id: string; name: string; iconUrl: string | null };
}

export type ChannelType = "text" | "voice" | "category" | "announcement" | "forum" | "other";

export interface GuildChannel {
  id: string;
  name: string;
  type: ChannelType;
  parentId: string | null;
  position: number;
}

export interface GuildRole {
  id: string;
  name: string;
  color: number;
  position: number;
  managed: boolean;
}

export interface GuildMeta {
  channels: GuildChannel[];
  roles: GuildRole[];
}

export type ActivitySource = "command" | "dashboard" | "import";

export interface Activity {
  id: string;
  key: string;
  oldValue: unknown;
  newValue: unknown;
  /** The server sends `null` for fields missing in old documents. */
  actorId: string | null;
  actor: UserLite | null;
  source: ActivitySource | null;
  createdAt: string | null;
}

export interface Overview {
  bot: {
    online: boolean;
    lastSeen: string | null;
    startedAt: string | null;
    ping: number | null;
    version: string | null;
    memberCount: number | null;
  };
  counts: {
    activeJails: number;
    tempBans: number;
    warns7d: number;
    openTickets: number;
  };
  recent: Activity[];
}

/**
 * Stored settings. LOG_CHANNEL_ID, AUDITORY_CHANNEL_ID and JAIL_ROLE_ID can be `null` when the bot imported
 * them empty, but PATCH /api/settings rejects `null` for them (see SettingsPatch).
 */
export interface GuildSettings {
  LOG_CHANNEL_ID: string | null;
  AUDITORY_CHANNEL_ID: string | null;
  REPORT_CHANNEL_ID: string | null;
  JAIL_ROLE_ID: string | null;
  TICKETS_CATEGORY_ID: string | null;
  videosChannel: string | null;
  youtubeChannelId: string | null;
  MOD_ROLES: string[];
}

export type SettingsKey = keyof GuildSettings;

/** Keys that must stay set: the server answers 400 to `null`. */
export type RequiredSettingsKey = "LOG_CHANNEL_ID" | "AUDITORY_CHANNEL_ID" | "JAIL_ROLE_ID";

/** PATCH /api/settings body: any subset of the keys; `null` clears only the optional ones. */
export type SettingsPatch = Partial<Omit<GuildSettings, RequiredSettingsKey> & Record<RequiredSettingsKey, string>>;

export interface Welcome {
  channelId: string;
  message: string;
  image: boolean;
}

export interface PrefixResponse {
  prefix: string;
}

export interface SettingsResponse {
  settings: GuildSettings;
  /** `null` means the guild has no custom prefix and the bot uses `defaultPrefix`. */
  prefix: string | null;
  /** Prefix the bot uses when the guild has none stored. */
  defaultPrefix: string;
  welcome: Welcome | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface JailItem {
  userId: string;
  user: UserLite | null;
  razon: string | null;
  liberacion: string;
  timesJailed: number;
}

export interface TempBanItem {
  userId: string;
  user: UserLite | null;
  reason: string | null;
  moderatorId: string | null;
  expiresAt: string;
}

export interface WarnItem {
  id: string;
  userId: string;
  user: UserLite | null;
  reason: string;
  moderatorId: string;
  moderator: UserLite | null;
  timestamp: string;
}

export interface ItemsResponse<T> {
  items: T[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
