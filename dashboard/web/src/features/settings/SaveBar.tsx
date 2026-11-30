import { AnimatePresence, motion } from "framer-motion";
import { Undo2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { glassSurface } from "../../components/ui/GlassPanel";
import { cn } from "../../lib/cn";
import { springs } from "../../motion";
import type { SaveState } from "./useSettingsDraft";

export interface SaveBarProps {
  visible: boolean;
  dirty: boolean;
  valid: boolean;
  saveState: SaveState;
  onSave: () => void;
  onDiscard: () => void;
}

/**
 * Floating glass bar that slides up while there are unsaved changes. On phones it sits above the bottom tab
 * bar (safe-area aware, --spacing-above-tabbar); on desktop it spans the content column. A spacer keeps the
 * last field scrollable above it.
 */
export function SaveBar({ visible, dirty, valid, saveState, onSave, onDiscard }: SaveBarProps) {
  const saving = saveState === "saving";
  const status = !dirty
    ? "Cambios guardados"
    : valid
      ? "Tienes cambios sin guardar"
      : "Revisa los campos marcados";

  return (
    <>
    {visible ? <div aria-hidden className="h-16 md:h-12" /> : null}
    <AnimatePresence>
      {visible ? (
        <motion.div
          key="save-bar"
          role="region"
          aria-label="Cambios pendientes"
          initial={{ opacity: 0, y: 120 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 120, transition: { duration: 0.2 } }}
          transition={springs.soft}
          className={cn(
            glassSurface,
            "fixed inset-x-3 bottom-above-tabbar z-40 flex items-center justify-between gap-2 rounded-panel bg-glass-solid p-2 pl-4 shadow-float sm:gap-3 sm:pl-5 md:bottom-6 md:left-[18rem] md:right-8",
          )}
        >
          <p className="min-w-0 truncate text-sm font-medium text-fg" aria-live="polite">
            {status}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" icon={Undo2} onClick={onDiscard} disabled={!dirty || saving} aria-label="Descartar cambios">
              <span className="hidden sm:inline">Descartar</span>
            </Button>
            <Button
              variant="save"
              size="sm"
              success={saveState === "success"}
              loading={saving}
              disabled={saveState !== "success" && (!dirty || !valid)}
              onClick={onSave}
            >
              Guardar
            </Button>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
    </>
  );
}
