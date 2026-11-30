import { useCallback, useEffect, useSyncExternalStore } from "react";
import { getSettingsState, loadSettings, subscribeSettings, type LoadStatus, type SettingsSnapshot } from "./store";

export interface UseSettingsResult {
  status: LoadStatus;
  snapshot: SettingsSnapshot | null;
  error: string | null;
  reload: () => Promise<void>;
}

/**
 * Settings and guild metadata from the shared store. Mounting a page loads
 * the data only when it is missing or stale.
 */
export function useSettings(): UseSettingsResult {
  const current = useSyncExternalStore(subscribeSettings, getSettingsState, getSettingsState);

  useEffect(() => {
    void loadSettings();
  }, []);

  const reload = useCallback(() => loadSettings({ force: true }), []);

  return { status: current.status, snapshot: current.snapshot, error: current.error, reload };
}
