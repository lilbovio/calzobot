import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, onSessionSignal, setCsrfToken } from "../lib/api";
import type { Me, Role } from "../lib/types";

export type SessionState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "error"; message: string }
  /** Signed in, but the account has no role in this guild. */
  | { status: "no-access"; me: Me }
  | { status: "ready"; me: Me };

export interface SessionValue {
  state: SessionState;
  /** Set for `ready` and `no-access` sessions. */
  me: Me | null;
  role: Role | null;
  /** Only administrators can change settings; moderators get read-only pages. */
  canEdit: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

function stateFor(me: Me): SessionState {
  return me.role ? { status: "ready", me } : { status: "no-access", me };
}

/**
 * Holds the signed-in user (from /api/me), their role and the CSRF token.
 * A 401 from any call resets to the login screen; 403 no_access shows the no-access screen;
 * 403 forbidden or csrf_invalid re-reads /api/me in the background (role changed or token rotated).
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: "loading" });
  const meRef = useRef<Me | null>(null);
  const generation = useRef(0);

  const apply = useCallback((next: SessionState) => {
    meRef.current = next.status === "ready" || next.status === "no-access" ? next.me : null;
    setCsrfToken(meRef.current?.csrfToken ?? null);
    setState(next);
  }, []);

  /** Loads /api/me. A silent refresh keeps the current screen when it fails for reasons other than 401. */
  const load = useCallback(
    async (silent: boolean) => {
      const current = ++generation.current;
      try {
        const me = await api.me();
        if (current === generation.current) apply(stateFor(me));
      } catch (error) {
        if (current !== generation.current) return;
        if (error instanceof ApiError && error.status === 401) apply({ status: "anonymous" });
        else if (!silent) apply({ status: "error", message: error instanceof Error ? error.message : "Error desconocido." });
      }
    },
    [apply],
  );

  const refresh = useCallback(() => load(false), [load]);

  useEffect(() => {
    onSessionSignal(signal => {
      if (signal === "unauthorized") {
        generation.current += 1;
        apply({ status: "anonymous" });
      } else if (signal === "no_access") {
        const me = meRef.current;
        generation.current += 1;
        apply(me ? { status: "no-access", me: { ...me, role: null } } : { status: "anonymous" });
      } else {
        void load(true);
      }
    });
    void load(false);
    return () => onSessionSignal(null);
  }, [apply, load]);

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    generation.current += 1;
    apply({ status: "anonymous" });
  }, [apply]);

  const value = useMemo<SessionValue>(() => {
    const me = state.status === "ready" || state.status === "no-access" ? state.me : null;
    return { state, me, role: me?.role ?? null, canEdit: me?.role === "admin", refresh, logout };
  }, [state, refresh, logout]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/**
 * Read the session. Must be used under SessionProvider.
 */
export function useSession(): SessionValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside SessionProvider");
  return context;
}
