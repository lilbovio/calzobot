import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "../../components/ui/Toast";

export type SaveState = "idle" | "saving" | "success";

export interface UseSettingsDraftOptions<T extends object> {
  /** Saved values, derived from the store. */
  baseline: T;
  /** Starting draft when it must differ from the baseline (new welcome). */
  initial?: T;
  canEdit: boolean;
  /** False blocks saving and disables the save button. */
  isValid: (draft: T) => boolean;
  /** Sends the changed values. Throws ApiError on failure, which keeps the draft. */
  onSave: (draft: T, baseline: T) => Promise<void>;
}

export interface SettingsDraft<T extends object> {
  draft: T;
  setDraft: (patch: Partial<T>) => void;
  dirty: boolean;
  valid: boolean;
  saveState: SaveState;
  /** The save bar is shown while there are unsaved changes or while the success feedback plays. */
  barVisible: boolean;
  save: () => Promise<void>;
  discard: () => void;
}

const SUCCESS_MS = 1600;

/**
 * Draft state for a settings page. The draft is compared with the saved baseline.
 * When the saved values change underneath (background refresh, another save) the
 * draft follows only if it had no unsaved edits.
 */
export function useSettingsDraft<T extends object>({
  baseline,
  initial,
  canEdit,
  isValid,
  onSave,
}: UseSettingsDraftOptions<T>): SettingsDraft<T> {
  const { toast } = useToast();
  const baselineKey = JSON.stringify(baseline);
  const [draft, setDraftState] = useState<T>(initial ?? baseline);
  const [saveState, setSaveState] = useState<SaveState>("idle");

  const draftRef = useRef(draft);
  const baselineRef = useRef(baseline);
  const validRef = useRef(isValid);
  const onSaveRef = useRef(onSave);
  const savingRef = useRef(false);
  const keyRef = useRef(baselineKey);
  draftRef.current = draft;
  baselineRef.current = baseline;
  validRef.current = isValid;
  onSaveRef.current = onSave;

  const dirty = JSON.stringify(draft) !== baselineKey;
  const valid = isValid(draft);

  useEffect(() => {
    const previousKey = keyRef.current;
    if (previousKey === baselineKey) return;
    keyRef.current = baselineKey;
    if (JSON.stringify(draftRef.current) === previousKey) setDraftState(baselineRef.current);
  }, [baselineKey]);

  useEffect(() => {
    if (saveState !== "success") return;
    const timer = window.setTimeout(() => setSaveState("idle"), SUCCESS_MS);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  const setDraft = useCallback((patch: Partial<T>) => {
    setDraftState(previous => ({ ...previous, ...patch }));
  }, []);

  const discard = useCallback(() => {
    setDraftState(baselineRef.current);
  }, []);

  const save = useCallback(async () => {
    const snapshot = draftRef.current;
    if (!canEdit || savingRef.current || !validRef.current(snapshot)) return;
    if (JSON.stringify(snapshot) === JSON.stringify(baselineRef.current)) return;
    savingRef.current = true;
    setSaveState("saving");
    try {
      await onSaveRef.current(snapshot, baselineRef.current);
      setSaveState("success");
      toast({ title: "Cambios guardados", tone: "success" });
    } catch (error) {
      setSaveState("idle");
      const description = error instanceof Error ? error.message : undefined;
      toast({ title: "No se pudieron guardar los cambios", description, tone: "error", duration: 6000 });
    } finally {
      savingRef.current = false;
    }
  }, [canEdit, toast]);

  return {
    draft,
    setDraft,
    dirty,
    valid,
    saveState,
    barVisible: canEdit && (dirty || saveState !== "idle"),
    save,
    discard,
  };
}
