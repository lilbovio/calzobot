import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X, type LucideIcon } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { springs } from "../../motion";
import { glassSurface } from "./GlassPanel";

export type ToastTone = "success" | "error" | "info";

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Milliseconds before auto-dismiss. Defaults to 4500. */
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
  tone: ToastTone;
}

export interface ToastContextValue {
  toast: (input: ToastInput) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const toneIcon: Record<ToastTone, LucideIcon> = {
  success: CheckCircle2,
  error: AlertCircle,
  info: Info,
};

const toneClass: Record<ToastTone, string> = {
  success: "text-success",
  error: "text-danger",
  info: "text-accent",
};

const MAX_VISIBLE = 4;

/**
 * Hosts the toast stack: top-center on phones and top-right on larger screens, below the top bar, so it never
 * covers the bottom tab bar or the settings save bar. Timers are cleared on dismiss.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems(previous => previous.filter(item => item.id !== id));
  }, []);

  const toast = useCallback(
    (input: ToastInput) => {
      const id = nextId.current++;
      setItems(previous => [...previous.slice(-(MAX_VISIBLE - 1)), { ...input, id, tone: input.tone ?? "info" }]);
      timers.current.set(id, window.setTimeout(() => dismiss(id), input.duration ?? 4500));
      return id;
    },
    [dismiss],
  );

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ol
        aria-live="polite"
        aria-label="Notificaciones"
        className="pointer-events-none fixed inset-x-4 top-[calc(env(safe-area-inset-top,0px)+4.5rem)] z-[60] flex flex-col items-center gap-2.5 sm:inset-x-auto sm:right-6 sm:items-end"
      >
        <AnimatePresence initial={false}>
          {items.map(item => {
            const Icon = toneIcon[item.tone];
            return (
              <motion.li
                key={item.id}
                layout
                initial={{ opacity: 0, y: -14, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.2 } }}
                transition={springs.soft}
                className={cn(glassSurface, "pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-card bg-glass-solid p-4 shadow-float")}
              >
                <Icon className={cn("mt-0.5 size-5 shrink-0", toneClass[item.tone])} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold text-fg">{item.title}</p>
                  {item.description ? <p className="mt-0.5 text-sm text-fg-muted">{item.description}</p> : null}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label="Cerrar notificación"
                  className="-m-2.5 flex size-11 shrink-0 items-center justify-center rounded-full text-fg-muted outline-none hover:text-fg focus-visible:ring-[3px] focus-visible:ring-accent/40"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ol>
    </ToastContext.Provider>
  );
}

/**
 * Push a toast from any component under ToastProvider.
 */
export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider");
  return context;
}
