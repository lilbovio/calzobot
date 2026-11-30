import { Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { useSession } from "../app/SessionProvider";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { EmptyState } from "../components/ui/EmptyState";
import { PageHeader } from "../components/ui/PageHeader";
import { ReadOnlyNotice } from "../components/ui/ReadOnlyNotice";
import { Toggle } from "../components/ui/Toggle";
import { SelectField, TextField } from "../features/settings/fields";
import { channelPickerOptions } from "../features/settings/options";
import { SaveBar } from "../features/settings/SaveBar";
import { SettingsStatus } from "../features/settings/SettingsStatus";
import { saveWelcome, type SettingsSnapshot } from "../features/settings/store";
import { useSettings } from "../features/settings/useSettings";
import { useSettingsDraft } from "../features/settings/useSettingsDraft";
import { UnsavedChangesGuard } from "../features/settings/UnsavedChangesGuard";
import { WelcomePreview } from "../features/settings/WelcomePreview";
import type { Welcome as WelcomeConfig } from "../lib/types";

/** Same limit as PUT /api/welcome. */
const MESSAGE_MAX = 1500;
const DEFAULT_MESSAGE = "¡Bienvenid@ {usuario}! Lee las reglas y preséntate cuando quieras.";
const EMPTY: WelcomeDraft = { channelId: "", message: "", image: false };
const NEW_DRAFT: WelcomeDraft = { channelId: "", message: DEFAULT_MESSAGE, image: true };

interface WelcomeDraft {
  channelId: string;
  message: string;
  image: boolean;
}

function isValid(draft: WelcomeDraft): boolean {
  return draft.channelId !== "" && draft.message.trim().length > 0 && draft.message.length <= MESSAGE_MAX;
}

async function saveWelcomePage(draft: WelcomeDraft): Promise<void> {
  const body: WelcomeConfig = { channelId: draft.channelId, message: draft.message, image: draft.image };
  await saveWelcome(body);
}

/**
 * Bienvenida: welcome channel, message and image. Read-only for moderators.
 */
export default function WelcomePage() {
  const { canEdit } = useSession();
  const { status, snapshot, error, reload } = useSettings();
  const [configuring, setConfiguring] = useState(false);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Bienvenida" description="Mensaje y canal que se usan cuando alguien entra en la comunidad." />
      {canEdit ? null : <ReadOnlyNotice />}
      {!snapshot ? (
        <SettingsStatus status={status} error={error} onRetry={() => void reload()} />
      ) : snapshot.view.welcome || configuring ? (
        <WelcomeForm snapshot={snapshot} canEdit={canEdit} />
      ) : (
        <Card>
          <EmptyState
            icon={Sparkles}
            title="Todavía no hay bienvenida"
            description={
              canEdit
                ? "Los nuevos miembros no reciben ningún mensaje hasta que configures la bienvenida."
                : "Todavía no está configurada. Solo un administrador puede hacerlo."
            }
            action={
              canEdit ? (
                <Button variant="primary" icon={Sparkles} onClick={() => setConfiguring(true)}>
                  Configurar bienvenida
                </Button>
              ) : undefined
            }
          />
        </Card>
      )}
    </div>
  );
}

function WelcomeForm({ snapshot, canEdit }: { snapshot: SettingsSnapshot; canEdit: boolean }) {
  const saved = snapshot.view.welcome;
  const baseline = useMemo<WelcomeDraft>(
    () => (saved ? { channelId: saved.channelId, message: saved.message, image: saved.image } : EMPTY),
    [saved],
  );
  const channelOptions = useMemo(() => channelPickerOptions(snapshot.meta.channels, ["text", "announcement"]), [snapshot.meta.channels]);

  const { draft, setDraft, dirty, valid, saveState, barVisible, save, discard } = useSettingsDraft<WelcomeDraft>({
    baseline,
    initial: saved ? undefined : NEW_DRAFT,
    canEdit,
    isValid,
    onSave: saveWelcomePage,
  });

  const channelError = draft.channelId ? null : "Obligatorio: elige un canal para la bienvenida.";
  const messageError = draft.message.trim() ? null : "Obligatorio: escribe el mensaje de bienvenida.";
  const disabled = !canEdit;

  return (
    <>
      <div className="grid gap-6 md:grid-cols-2 md:items-start">
        <Card title="Mensaje" description="Lo que ve cada nuevo miembro al entrar.">
          <div className="flex flex-col gap-6">
            <SelectField
              id="welcome-channel"
              label="Canal de bienvenida"
              options={channelOptions}
              value={draft.channelId}
              onChange={value => setDraft({ channelId: value })}
              help="Donde el bot publica el mensaje."
              error={channelError}
              required
              disabled={disabled}
              placeholder="Elige un canal"
              emptyText="No hay canales de texto"
            />
            <TextField
              id="welcome-message"
              label="Mensaje"
              value={draft.message}
              onChange={value => setDraft({ message: value })}
              multiline
              rows={5}
              maxLength={MESSAGE_MAX}
              showCounter
              disabled={disabled}
              error={messageError}
              required
              help="Usa {usuario} para mencionar al nuevo miembro. El bot reemplaza solo la primera aparición."
            />
            <Toggle
              checked={draft.image}
              onChange={value => setDraft({ image: value })}
              label="Incluir imagen"
              description="Muestra la foto de perfil del nuevo miembro junto al mensaje."
              disabled={disabled}
            />
          </div>
        </Card>

        <div className="flex flex-col gap-3">
          <h2 className="px-1 text-lg font-semibold tracking-tight text-fg">Vista previa</h2>
          <WelcomePreview message={draft.message} image={draft.image} />
          <p className="px-1 text-sm text-fg-muted">Así se verá en Discord. El nombre y la fecha son de ejemplo.</p>
        </div>
      </div>

      <UnsavedChangesGuard when={canEdit && dirty} />
      <SaveBar
        visible={barVisible}
        dirty={dirty}
        valid={valid}
        saveState={saveState}
        onSave={() => void save()}
        onDiscard={discard}
      />
    </>
  );
}
