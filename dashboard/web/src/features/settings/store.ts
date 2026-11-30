import { api } from "../../lib/api";
import type { GuildMeta, SettingsPatch, SettingsResponse, Welcome } from "../../lib/types";

/** GET /api/settings and GET /api/guild/meta, loaded together for the settings pages. */
export interface SettingsSnapshot {
  view: SettingsResponse;
  meta: GuildMeta;
  fetchedAt: number;
}

/** Data younger than this is served from memory without refetching. */
const STALE_MS = 60_000;

export type LoadStatus = "idle" | "loading" | "ready" | "error";

export interface SettingsStoreState {
  status: LoadStatus;
  snapshot: SettingsSnapshot | null;
  error: string | null;
}

let state: SettingsStoreState = { status: "idle", snapshot: null, error: null };
let inflight: Promise<void> | null = null;
/** Bumped by every successful write, so a GET that started earlier cannot overwrite newer saved data. */
let writeVersion = 0;
const listeners = new Set<() => void>();

function emit(next: Partial<SettingsStoreState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

/** Current store state. Stable between emits, so it works with useSyncExternalStore. */
export function getSettingsState(): SettingsStoreState {
  return state;
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function currentView(): SettingsResponse {
  if (!state.snapshot) throw new Error("Settings not loaded");
  return state.snapshot.view;
}

function replaceView(view: SettingsResponse): void {
  writeVersion += 1;
  if (!state.snapshot) return;
  emit({ snapshot: { ...state.snapshot, view } });
}

/**
 * Loads GET /api/settings and GET /api/guild/meta in parallel. Concurrent calls share one request,
 * and fresh data is not refetched. Stale data stays visible while the refresh runs.
 */
export function loadSettings({ force = false }: { force?: boolean } = {}): Promise<void> {
  if (inflight) return inflight;
  if (!force && state.snapshot && Date.now() - state.snapshot.fetchedAt < STALE_MS) return Promise.resolve();

  emit({ status: state.snapshot ? "ready" : "loading", error: null });
  const startedAt = writeVersion;
  inflight = Promise.all([api.settings(), api.guildMeta()])
    .then(([settings, meta]) => {
      if (startedAt !== writeVersion && state.snapshot) {
        emit({ status: "ready", snapshot: { ...state.snapshot, meta } });
        return;
      }
      emit({
        status: "ready",
        error: null,
        snapshot: { view: settings, meta, fetchedAt: Date.now() },
      });
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "No se pudo cargar la configuración.";
      /* A failed background refresh keeps the data on screen; only a first load shows the error. */
      emit(state.snapshot ? { status: "ready" } : { status: "error", error: message });
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** PATCH /api/settings. Throws ApiError on failure, leaving the stored data untouched. */
export async function saveSettingsPatch(patch: SettingsPatch): Promise<void> {
  const response = await api.updateSettings(patch);
  replaceView(response);
}

/** PUT /api/prefix. Throws ApiError on failure. */
export async function savePrefix(prefix: string): Promise<void> {
  const response = await api.setPrefix(prefix);
  replaceView({ ...currentView(), prefix: response.prefix });
}

/** PUT /api/welcome. Throws ApiError on failure. */
export async function saveWelcome(welcome: Welcome): Promise<void> {
  const response = await api.setWelcome(welcome);
  replaceView({ ...currentView(), welcome: response });
}
