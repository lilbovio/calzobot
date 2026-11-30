import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../../lib/api";
import type { Activity } from "../../lib/types";

export type ActivityStatus = "loading" | "ready" | "error";

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "No se pudo cargar la actividad.";
}

/**
 * Cursor-paginated activity feed. Loads the first page on mount; `loadMore`
 * appends the next one. Concurrent loads are ignored.
 */
export function useActivity() {
  const [items, setItems] = useState<Activity[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<ActivityStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const loadFirst = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setStatus("loading");
    setError(null);
    try {
      const page = await api.activity();
      setItems(page.items);
      setNextCursor(page.nextCursor);
      setStatus("ready");
    } catch (caught) {
      setError(messageOf(caught));
      setStatus("error");
    } finally {
      inFlight.current = false;
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (!nextCursor || inFlight.current) return;
    inFlight.current = true;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.activity(nextCursor);
      setItems(previous => {
        const known = new Set(previous.map(item => item.id));
        return [...previous, ...page.items.filter(item => !known.has(item.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (caught) {
      setMoreError(messageOf(caught));
    } finally {
      inFlight.current = false;
      setLoadingMore(false);
    }
  }, [nextCursor]);

  useEffect(() => {
    void loadFirst();
  }, [loadFirst]);

  return { items, nextCursor, status, error, loadingMore, moreError, retry: loadFirst, loadMore };
}
