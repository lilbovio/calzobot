import { ApiError } from "./errors";
import type {
  Activity,
  GuildChannel,
  GuildMeta,
  GuildRole,
  GuildSettings,
  ItemsResponse,
  JailItem,
  Me,
  Overview,
  Page,
  SettingsPatch,
  SettingsResponse,
  TempBanItem,
  Welcome,
  WarnItem,
} from "./types";

const GUILD_ID = "912345678901234567";
const ACTIVITY_PAGE_SIZE = 4;

const ADMIN_USER = {
  id: "100000000000000001",
  username: "ejemplo_admin",
  globalName: "Ana Admin",
  avatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png",
};

const MOD_USER = {
  id: "100000000000000002",
  username: "moderador_demo",
  globalName: "Luis Mod",
  avatarUrl: "https://cdn.discordapp.com/embed/avatars/3.png",
};

const VISITOR_USER = {
  id: "100000000000000003",
  username: "visitante_demo",
  globalName: "Visitante Demo",
  avatarUrl: "https://cdn.discordapp.com/embed/avatars/4.png",
};

/**
 * Role of the mock session. `none` is a signed-in account without access (role null).
 * Set with VITE_MOCK_ROLE=none|mod|admin; defaults to admin.
 */
const MOCK_ROLES = ["none", "mod", "admin"] as const;
type MockRole = (typeof MOCK_ROLES)[number];
const rawMockRole: string = import.meta.env.VITE_MOCK_ROLE ?? "admin";
const MOCK_ROLE: MockRole = (MOCK_ROLES as readonly string[]).includes(rawMockRole) ? (rawMockRole as MockRole) : "admin";

const SESSION_USER = MOCK_ROLE === "admin" ? ADMIN_USER : MOCK_ROLE === "mod" ? MOD_USER : VISITOR_USER;

const MEMBERS = [
  { id: "200000000000000001", username: "sofi_gamer", globalName: "Sofía", avatarUrl: "https://cdn.discordapp.com/embed/avatars/1.png" },
  { id: "200000000000000002", username: "pablo.dev", globalName: null, avatarUrl: "https://cdn.discordapp.com/embed/avatars/2.png" },
  { id: "200000000000000003", username: "nico_99", globalName: "Nicolás", avatarUrl: "https://cdn.discordapp.com/embed/avatars/5.png" },
];

const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();

const ME: Me = {
  user: SESSION_USER,
  role: MOCK_ROLE === "none" ? null : MOCK_ROLE,
  csrfToken: "mock-csrf-token",
  guild: { id: GUILD_ID, name: "Calzobot Comunidad", iconUrl: null },
};

const CHANNELS: GuildChannel[] = [
  { id: "2001", name: "COMUNIDAD", type: "category", parentId: null, position: 0 },
  { id: "1001", name: "general", type: "text", parentId: "2001", position: 0 },
  { id: "1002", name: "anuncios", type: "announcement", parentId: "2001", position: 1 },
  { id: "1005", name: "bienvenidas", type: "text", parentId: "2001", position: 2 },
  { id: "2002", name: "STAFF", type: "category", parentId: null, position: 1 },
  { id: "1003", name: "logs-moderacion", type: "text", parentId: "2002", position: 0 },
  { id: "1009", name: "reportes", type: "text", parentId: "2002", position: 1 },
  { id: "2003", name: "SOPORTE", type: "category", parentId: null, position: 2 },
  { id: "1004", name: "tickets-soporte", type: "text", parentId: "2003", position: 0 },
  { id: "2004", name: "MULTIMEDIA", type: "category", parentId: null, position: 3 },
  { id: "1006", name: "videos-youtube", type: "text", parentId: "2004", position: 0 },
  { id: "1007", name: "Charla", type: "voice", parentId: "2004", position: 1 },
  { id: "1008", name: "foro-ideas", type: "forum", parentId: null, position: 4 },
];

const ROLES: GuildRole[] = [
  { id: GUILD_ID, name: "@everyone", color: 0, position: 0, managed: false },
  { id: "3001", name: "Staff", color: 5793266, position: 5, managed: false },
  { id: "3002", name: "Moderador", color: 5763719, position: 4, managed: false },
  { id: "3003", name: "Soporte", color: 15105570, position: 3, managed: false },
  { id: "3004", name: "Miembro", color: 0, position: 2, managed: false },
  { id: "3005", name: "Calzobot", color: 3447003, position: 6, managed: true },
  { id: "3006", name: "Jail", color: 9807270, position: 1, managed: false },
];

/** Same value the server reads from DEFAULT_PREFIX (default c!). */
const DEFAULT_PREFIX = "c!";

const state: {
  settings: GuildSettings;
  prefix: string | null;
  welcome: Welcome | null;
  updatedAt: string | null;
  updatedBy: string | null;
} = {
  settings: {
    LOG_CHANNEL_ID: "1003",
    AUDITORY_CHANNEL_ID: "1003",
    REPORT_CHANNEL_ID: "1009",
    JAIL_ROLE_ID: "3006",
    TICKETS_CATEGORY_ID: "2003",
    videosChannel: "1006",
    youtubeChannelId: "UCxxxxxxxxxxxxxxxxxxxxxx",
    MOD_ROLES: ["3001", "3002"],
  },
  prefix: "!",
  welcome: { channelId: "1005", message: "¡Bienvenid@ {usuario}! Lee las reglas en #anuncios y preséntate.", image: true },
  updatedAt: hoursAgo(5),
  updatedBy: ADMIN_USER.id,
};

const jails: JailItem[] = [
  { userId: MEMBERS[0].id, user: MEMBERS[0], razon: "Spam de enlaces en #general", liberacion: new Date(Date.now() + 3 * 3_600_000).toISOString(), timesJailed: 2 },
  { userId: MEMBERS[2].id, user: MEMBERS[2], razon: "Insultos repetidos", liberacion: new Date(Date.now() + 26 * 3_600_000).toISOString(), timesJailed: 1 },
];

const tempBans: TempBanItem[] = [
  { userId: MEMBERS[1].id, user: MEMBERS[1], reason: "Raid de cuentas nuevas", moderatorId: MOD_USER.id, expiresAt: new Date(Date.now() + 2 * 86_400_000).toISOString() },
];

const warns: WarnItem[] = [
  { id: "w1", userId: MEMBERS[0].id, user: MEMBERS[0], reason: "Publicidad sin permiso", moderatorId: MOD_USER.id, moderator: MOD_USER, timestamp: hoursAgo(2) },
  { id: "w2", userId: MEMBERS[1].id, user: MEMBERS[1], reason: "Off-topic en #general", moderatorId: ADMIN_USER.id, moderator: ADMIN_USER, timestamp: hoursAgo(30) },
  { id: "w3", userId: MEMBERS[0].id, user: MEMBERS[0], reason: "Lenguaje inapropiado", moderatorId: MOD_USER.id, moderator: MOD_USER, timestamp: hoursAgo(80) },
];

const activity: Activity[] = [
  { id: "a1", key: "prefix", oldValue: "?", newValue: "!", actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "dashboard", createdAt: hoursAgo(1) },
  { id: "a2", key: "MOD_ROLES", oldValue: ["3002"], newValue: ["3001", "3002"], actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "dashboard", createdAt: hoursAgo(4) },
  { id: "a3", key: "welcome", oldValue: null, newValue: { channelId: "1005", message: "¡Bienvenid@ {usuario}! Lee las reglas en #anuncios y preséntate.", image: true }, actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "dashboard", createdAt: hoursAgo(5) },
  { id: "a4", key: "LOG_CHANNEL_ID", oldValue: "1001", newValue: "1003", actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "command", createdAt: hoursAgo(9) },
  { id: "a5", key: "youtubeChannelId", oldValue: null, newValue: "UCxxxxxxxxxxxxxxxxxxxxxx", actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "dashboard", createdAt: hoursAgo(24) },
  { id: "a6", key: "JAIL_ROLE_ID", oldValue: null, newValue: "3006", actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "import", createdAt: hoursAgo(50) },
  { id: "a7", key: "TICKETS_CATEGORY_ID", oldValue: "2001", newValue: "2003", actorId: MOD_USER.id, actor: MOD_USER, source: "command", createdAt: hoursAgo(72) },
  { id: "a8", key: "prefix", oldValue: "$", newValue: "?", actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "command", createdAt: hoursAgo(120) },
  { id: "a9", key: "MOD_ROLES", oldValue: [], newValue: ["3002"], actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "dashboard", createdAt: hoursAgo(130) },
  { id: "a10", key: "REPORT_CHANNEL_ID", oldValue: "1003", newValue: null, actorId: MOD_USER.id, actor: MOD_USER, source: "command", createdAt: hoursAgo(200) },
  { id: "a11", key: "videosChannel", oldValue: null, newValue: "1006", actorId: "200000000000000009", actor: null, source: "import", createdAt: hoursAgo(260) },
  { id: "a12", key: "welcome", oldValue: { channelId: "1001", message: "Hola {usuario}", image: false }, newValue: { channelId: "1005", message: "¡Bienvenid@ {usuario}! Lee las reglas en #anuncios y preséntate.", image: true }, actorId: ADMIN_USER.id, actor: ADMIN_USER, source: "dashboard", createdAt: hoursAgo(300) },
];

const OVERVIEW: Overview = {
  bot: {
    online: true,
    lastSeen: new Date().toISOString(),
    startedAt: hoursAgo(72),
    ping: 48,
    version: "2.4.1",
    memberCount: 1284,
  },
  counts: { activeJails: jails.length, tempBans: tempBans.length, warns7d: warns.length, openTickets: 3 },
  recent: activity.slice(0, 5),
};

const META: GuildMeta = { channels: CHANNELS, roles: ROLES };

const delay = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 280 + Math.random() * 220));

function settingsResponse(): SettingsResponse {
  return {
    settings: state.settings,
    prefix: state.prefix,
    defaultPrefix: DEFAULT_PREFIX,
    welcome: state.welcome,
    updatedAt: state.updatedAt,
    updatedBy: state.updatedBy,
  };
}

function paginate<T>(items: T[], cursor: string | null, size: number): Page<T> {
  const offset = cursor ? Number(cursor) : 0;
  const slice = items.slice(offset, offset + size);
  const next = offset + size < items.length ? String(offset + size) : null;
  return { items: slice, nextCursor: next };
}

const WRITE_METHODS = ["PATCH", "PUT", "POST"];

function route(method: string, url: URL, body: unknown): unknown {
  const key = `${method} ${url.pathname}`;
  if (MOCK_ROLE === "none" && key !== "GET /api/me" && key !== "POST /auth/logout") {
    throw new ApiError(403, "no_access", "Tu cuenta no tiene acceso a este panel.");
  }
  if (WRITE_METHODS.includes(method) && key !== "POST /auth/logout" && MOCK_ROLE !== "admin") {
    throw new ApiError(403, "forbidden", "Solo los administradores pueden hacer esto.");
  }
  switch (key) {
    case "GET /api/me":
      return ME;
    case "GET /api/overview":
      return OVERVIEW;
    case "GET /api/guild/meta":
      return META;
    case "GET /api/settings":
      return settingsResponse();
    case "PATCH /api/settings": {
      const patch = body as SettingsPatch;
      for (const required of ["LOG_CHANNEL_ID", "AUDITORY_CHANNEL_ID", "JAIL_ROLE_ID"] as const) {
        if (required in patch && patch[required] === null) {
          throw new ApiError(400, "invalid_input", `Dato no válido en ${required}: es obligatorio y no se puede vaciar`);
        }
      }
      state.settings = { ...state.settings, ...patch };
      state.updatedAt = new Date().toISOString();
      state.updatedBy = ADMIN_USER.id;
      return settingsResponse();
    }
    case "PUT /api/prefix": {
      const prefix = (body as { prefix: string }).prefix.trim();
      state.prefix = prefix;
      return { prefix };
    }
    case "PUT /api/welcome": {
      state.welcome = body as Welcome;
      return state.welcome;
    }
    case "GET /api/moderation/jails":
      return { items: jails } satisfies ItemsResponse<JailItem>;
    case "GET /api/moderation/tempbans":
      return { items: tempBans } satisfies ItemsResponse<TempBanItem>;
    case "GET /api/moderation/warns": {
      const userId = url.searchParams.get("userId");
      const items = userId ? warns.filter(warn => warn.userId === userId) : warns;
      return { items, nextCursor: null } satisfies Page<WarnItem>;
    }
    case "GET /api/activity":
      return paginate(activity, url.searchParams.get("cursor"), ACTIVITY_PAGE_SIZE);
    case "POST /auth/logout":
      return undefined;
    default:
      throw new ApiError(404, "not_found", "Ruta no disponible en el modo demo.");
  }
}

/**
 * Serves fixture responses for the dashboard API when VITE_MOCK=1.
 * Writes mutate in-memory state so forms behave realistically during a session.
 */
export async function mockRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  await delay();
  const url = new URL(path, "http://mock.local");
  return route(method, url, body) as T;
}
