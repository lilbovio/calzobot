import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../../lib/api";
import type { Overview } from "../../lib/types";

const REFRESH_MS = 30_000;

/**
 * Loads /api/overview and refreshes it every 30 s, but only while the tab is visible.
 * Returning to a visible tab refreshes immediately. A failed refresh keeps the last data.
 */
export function useOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const next = await api.overview();
      setData(next);
      setError(null);
      setLastUpdated(Date.now());
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "No se pudo cargar el resumen.");
    } finally {
      inFlight.current = false;
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const stop = () => window.clearInterval(timer);
    const start = () => {
      stop();
      timer = window.setInterval(() => void load(), REFRESH_MS);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void load();
        start();
      } else {
        stop();
      }
    };

    void load();
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [load]);

  return {
    data,
    error,
    refreshing,
    lastUpdated,
    loading: data === null && error === null,
    retry: load,
  };
}
