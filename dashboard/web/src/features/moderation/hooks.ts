import { useCallback, useEffect, useState } from "react";

export interface Resource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

const FALLBACK_ERROR = "Algo salió mal. Inténtalo más tarde.";

/**
 * Loads a resource on mount and whenever `deps` change. Keeps the previous data
 * while reloading and ignores responses that arrive after a newer request started.
 * `fetcher` must be referentially stable (module-level or useCallback).
 */
export function useResource<T>(fetcher: () => Promise<T>, deps: readonly unknown[] = []): Resource<T> {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({
    data: null,
    error: null,
    loading: true,
  });

  useEffect(() => {
    let active = true;
    setState(previous => ({ ...previous, loading: true, error: null }));
    fetcher()
      .then(data => {
        if (active) setState({ data, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : FALLBACK_ERROR;
        setState(previous => ({ data: previous.data, error: message, loading: false }));
      });
    return () => {
      active = false;
    };
    // deps are supplied by the caller; tick forces a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher, tick, ...deps]);

  const reload = useCallback(() => setTick(value => value + 1), []);
  return { ...state, reload };
}

/**
 * Returns `value` once it has stopped changing for `delay` milliseconds.
 */
export function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/**
 * Reports a panel's loading flag to the page (for the refresh spinner). Clears it on unmount.
 */
export function useLoadingReport(loading: boolean, report: (loading: boolean) => void): void {
  useEffect(() => {
    report(loading);
    return () => report(false);
    // Only the flag matters; the callback is a fresh closure on every page render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);
}
