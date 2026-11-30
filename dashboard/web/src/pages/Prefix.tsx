import { useMemo } from "react";
import { useSession } from "../app/SessionProvider";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { ReadOnlyNotice } from "../components/ui/ReadOnlyNotice";
import { SelectField, TextField } from "../features/settings/fields";
import { channelPickerOptions } from "../features/settings/options";
import { SaveBar } from "../features/settings/SaveBar";
import { SettingsStatus } from "../features/settings/SettingsStatus";
import { savePrefix, saveSettingsPatch, type SettingsSnapshot } from "../features/settings/store";
import { useSettings } from "../features/settings/useSettings";
import { useSettingsDraft } from "../features/settings/useSettingsDraft";
import { UnsavedChangesGuard } from "../features/settings/UnsavedChangesGuard";
import type { SettingsPatch, SettingsResponse } from "../lib/types";

/** Same rules as PUT /api/prefix (dashboard/server/routes/settings.js). The server has the final say. */
const PREFIX_MAX = 5;
const PREFIX_ALLOWED = /^[\p{L}\p{N}_~$!.:^@%&+\-=[\]{}|;'",<>/?`¡¿]+$/u;
const YOUTUBE_ID = /^UC[\w-]{22}$/;

interface PrefixDraft {
  prefix: string;
  youtubeChannelId: string;
  videosChannel: string;
}

function prefixError(value: string): string | null {
  if (!value) return "Escribe un prefijo de 1 a 5 caracteres.";
  if (value.length > PREFIX_MAX) return `Puede tener hasta ${PREFIX_MAX} caracteres.`;
  if (/\s/.test(value)) return "No puede contener espacios.";
  if (/^<[@#!]/.test(value)) return "No puede empezar con una mención.";
  if (!PREFIX_ALLOWED.test(value)) return "Usa solo letras, números o símbolos comunes.";
  return null;
}

function toDraft(view: SettingsResponse): PrefixDraft {
  return {
    prefix: view.prefix ?? "",
    youtubeChannelId: view.settings.youtubeChannelId ?? "",
    videosChannel: view.settings.videosChannel ?? "",
  };
}

/**
 * Prefijo y YouTube: command prefix and YouTube channel. Read-only for moderators.
 */
export default function Prefix() {
  const { canEdit } = useSession();
  const { status, snapshot, error, reload } = useSettings();

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Prefijo y YouTube" description="Prefijo de comandos y canal de YouTube para avisos de video." />
      {canEdit ? null : <ReadOnlyNotice />}
      {snapshot ? (
        <PrefixForm snapshot={snapshot} canEdit={canEdit} />
      ) : (
        <SettingsStatus status={status} error={error} onRetry={() => void reload()} />
      )}
    </div>
  );
}

function PrefixForm({ snapshot, canEdit }: { snapshot: SettingsSnapshot; canEdit: boolean }) {
  const baseline = useMemo(() => toDraft(snapshot.view), [snapshot.view]);
  const defaultPrefix = snapshot.view.defaultPrefix;
  const channelOptions = useMemo(() => channelPickerOptions(snapshot.meta.channels, ["text", "announcement"]), [snapshot.meta.channels]);

  const validate = (draft: PrefixDraft) => ({
    prefix: draft.prefix === baseline.prefix ? null : prefixError(draft.prefix),
    youtube:
      draft.youtubeChannelId === baseline.youtubeChannelId || !draft.youtubeChannelId || YOUTUBE_ID.test(draft.youtubeChannelId)
        ? null
        : "Debe tener el formato UC seguido de 22 caracteres (letras, números, _ o -).",
  });

  const { draft, setDraft, dirty, valid, saveState, barVisible, save, discard } = useSettingsDraft<PrefixDraft>({
    baseline,
    canEdit,
    isValid: draft => {
      const errors = validate(draft);
      return !errors.prefix && !errors.youtube;
    },
    onSave: savePrefixPage,
  });

  const errors = validate(draft);
  const example = `${draft.prefix || defaultPrefix}help`;

  return (
    <>
      <Card title="Prefijo de comandos" description="Lo escribes antes del nombre de un comando de texto.">
        <div className="flex flex-col gap-5">
          <TextField
            id="prefix-input"
            label="Prefijo"
            value={draft.prefix}
            onChange={value => setDraft({ prefix: value })}
            placeholder={defaultPrefix}
            maxLength={PREFIX_MAX}
            showCounter
            disabled={!canEdit}
            error={errors.prefix}
            autoComplete="off"
            help={`De 1 a 5 caracteres, sin espacios. Ejemplo: ${example}${baseline.prefix ? "" : " (usando el prefijo por defecto)"}`}
          />
        </div>
      </Card>

      <Card title="YouTube" description="Avisos de videos nuevos del canal de YouTube.">
        <div className="flex flex-col gap-6">
          <TextField
            id="youtube-channel-id"
            label="ID del canal de YouTube"
            value={draft.youtubeChannelId}
            onChange={value => setDraft({ youtubeChannelId: value.trim() })}
            placeholder="UC..."
            disabled={!canEdit}
            error={errors.youtube}
            autoComplete="off"
            help="Empieza por UC. Déjalo vacío para desactivar los avisos."
          />
          <SelectField
            id="videos-channel"
            label="Canal de anuncios"
            options={channelOptions}
            value={draft.videosChannel}
            onChange={value => setDraft({ videosChannel: value })}
            help="Opcional. Donde el bot publica los videos nuevos."
            clearable
            disabled={!canEdit}
            placeholder="Sin canal"
            emptyText="No hay canales de texto"
          />
        </div>
      </Card>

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

/** Sends the prefix (PUT /api/prefix) and the YouTube keys (PATCH /api/settings) when they changed. */
async function savePrefixPage(draft: PrefixDraft, baseline: PrefixDraft): Promise<void> {
  if (draft.prefix !== baseline.prefix) await savePrefix(draft.prefix);
  const patch: SettingsPatch = {};
  if (draft.youtubeChannelId !== baseline.youtubeChannelId) patch.youtubeChannelId = draft.youtubeChannelId || null;
  if (draft.videosChannel !== baseline.videosChannel) patch.videosChannel = draft.videosChannel || null;
  if (Object.keys(patch).length > 0) await saveSettingsPatch(patch);
}
