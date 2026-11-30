import { ApiError } from "./errors";
import type {
  Activity,
  GuildMeta,
  ItemsResponse,
  JailItem,
  Me,
  Overview,
  Page,
  PrefixResponse,
  SettingsPatch,
  SettingsResponse,
  TempBanItem,
  Welcome,
  WarnItem,
} from "./types";

export { ApiError } from "./errors";

/**
 * Discord OAuth entry point. A full navigation, not a client route.
 */
export const LOGIN_URL = "/auth/login";

type Method = "GET" | "PUT" | "PATCH" | "POST";

/**
 * What the session layer must do after an API answer:
 * `unauthorized` (401) resets to the login screen, `no_access` (403 no_access) shows the no-access screen,
 * `stale` (403 forbidden or csrf_invalid) re-reads /api/me so the role and CSRF token are current.
 */
export type SessionSignal = "unauthorized" | "no_access" | "stale";

let csrfToken: string | null = null;
let sessionHandler: ((signal: SessionSignal) => void) | null = null;

const FALLBACK_MESSAGES: Record<number, string> = {
  400: "Revisa los datos e inténtalo de nuevo.",
  401: "Tu sesión ha caducado. Vuelve a iniciar sesión.",
  403: "No tienes permiso para hacer esto.",
  404: "No se encontró lo que buscabas.",
  409: "Hay un cambio reciente en conflicto. Recarga e inténtalo de nuevo.",
  413: "Los datos son demasiado grandes.",
  429: "Demasiadas acciones seguidas. Espera un momento e inténtalo de nuevo.",
  502: "El servidor no responde. Inténtalo de nuevo en unos segundos.",
  503: "El servicio no está disponible ahora mismo. Inténtalo de nuevo en unos segundos.",
  504: "El servidor tardó demasiado en responder. Inténtalo de nuevo.",
};

const DEFAULT_MESSAGE = "Algo salió mal. Inténtalo más tarde.";
const NETWORK_MESSAGE = "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";

/**
 * Stores the CSRF token sent as X-CSRF-Token on every write.
 */
export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

/**
 * Registers the callback that receives session signals (401, 403 no_access, stale role or CSRF token).
 */
export function onSessionSignal(handler: ((signal: SessionSignal) => void) | null): void {
  sessionHandler = handler;
}

function readError(data: unknown): { code: string; message: string | null } {
  if (data && typeof data === "object" && "error" in data) {
    const error = (data as { error?: { code?: unknown; message?: unknown } }).error;
    if (error && typeof error.code === "string") {
      return { code: error.code, message: typeof error.message === "string" ? error.message : null };
    }
  }
  return { code: "unknown", message: null };
}

/**
 * Low-level JSON request. Sends credentials, adds the CSRF header on writes,
 * and turns error bodies into ApiError.
 */
export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  /* Statically false in a normal build, so Rollup drops the branch and the mock chunk entirely. */
  if (import.meta.env.VITE_MOCK === "1") {
    const { mockRequest } = await import("./mock");
    return mockRequest<T>(method, path, body);
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: "include",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network", NETWORK_MESSAGE);
  }

  if (response.status === 204) return undefined as unknown as T;

  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { code, message } = readError(data);
    if (response.status === 401) sessionHandler?.("unauthorized");
    else if (response.status === 403 && code === "no_access") sessionHandler?.("no_access");
    else if (response.status === 403 && (code === "forbidden" || code === "csrf_invalid")) sessionHandler?.("stale");
    /* Server messages are Spanish and safe to show (CONTRACT.md); a proxy error page has none. */
    throw new ApiError(response.status, code, message ?? FALLBACK_MESSAGES[response.status] ?? DEFAULT_MESSAGE);
  }
  return data as T;
}

function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

/**
 * Typed client for every endpoint in dashboard/CONTRACT.md.
 */
export const api = {
  me: () => request<Me>("GET", "/api/me"),
  logout: () => request<void>("POST", "/auth/logout"),

  overview: () => request<Overview>("GET", "/api/overview"),
  guildMeta: () => request<GuildMeta>("GET", "/api/guild/meta"),

  settings: () => request<SettingsResponse>("GET", "/api/settings"),
  updateSettings: (patch: SettingsPatch) => request<SettingsResponse>("PATCH", "/api/settings", patch),
  setPrefix: (prefix: string) => request<PrefixResponse>("PUT", "/api/prefix", { prefix }),
  setWelcome: (welcome: Welcome) => request<Welcome>("PUT", "/api/welcome", welcome),

  jails: () => request<ItemsResponse<JailItem>>("GET", "/api/moderation/jails"),
  tempBans: () => request<ItemsResponse<TempBanItem>>("GET", "/api/moderation/tempbans"),
  warns: (params: { userId?: string; cursor?: string } = {}) =>
    request<Page<WarnItem>>("GET", `/api/moderation/warns${query(params)}`),

  activity: (cursor?: string) => request<Page<Activity>>("GET", `/api/activity${query({ cursor })}`),
};
