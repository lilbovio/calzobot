import { useMemo } from "react";
import { useSession } from "../app/SessionProvider";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { ReadOnlyNotice } from "../components/ui/ReadOnlyNotice";
import { RoleField, SelectField } from "../features/settings/fields";
import { channelPickerOptions, roleOptions, sameIds } from "../features/settings/options";
import { SaveBar } from "../features/settings/SaveBar";
import { SettingsStatus } from "../features/settings/SettingsStatus";
import { type SettingsSnapshot, saveSettingsPatch } from "../features/settings/store";
import { useSettings } from "../features/settings/useSettings";
import { useSettingsDraft } from "../features/settings/useSettingsDraft";
import { UnsavedChangesGuard } from "../features/settings/UnsavedChangesGuard";
import type { SettingsPatch, SettingsResponse } from "../lib/types";

/** Maximum number of moderator roles, as enforced by PATCH /api/settings. */
const MOD_ROLES_MAX = 25;

interface ChannelsDraft {
  LOG_CHANNEL_ID: string;
  AUDITORY_CHANNEL_ID: string;
  REPORT_CHANNEL_ID: string;
  JAIL_ROLE_ID: string;
  MOD_ROLES: string[];
}

interface ChannelsErrors {
  LOG_CHANNEL_ID: string | null;
  AUDITORY_CHANNEL_ID: string | null;
  JAIL_ROLE_ID: string | null;
}

function toDraft(view: SettingsResponse): ChannelsDraft {
  const { settings } = view;
  return {
    LOG_CHANNEL_ID: settings.LOG_CHANNEL_ID ?? "",
    AUDITORY_CHANNEL_ID: settings.AUDITORY_CHANNEL_ID ?? "",
    REPORT_CHANNEL_ID: settings.REPORT_CHANNEL_ID ?? "",
    JAIL_ROLE_ID: settings.JAIL_ROLE_ID ?? "",
    MOD_ROLES: [...settings.MOD_ROLES],
  };
}

/**
 * The bot can store these three as null (imported empty), but the server rejects null on save,
 * so the form requires a value before saving anything.
 */
function validate(draft: ChannelsDraft): ChannelsErrors {
  return {
    LOG_CHANNEL_ID: draft.LOG_CHANNEL_ID ? null : "Obligatorio: elige un canal de registros.",
    AUDITORY_CHANNEL_ID: draft.AUDITORY_CHANNEL_ID ? null : "Obligatorio: elige un canal de auditoría.",
    JAIL_ROLE_ID: draft.JAIL_ROLE_ID ? null : "Obligatorio: elige el rol de jail.",
  };
}

function isValid(draft: ChannelsDraft): boolean {
  const errors = validate(draft);
  return !errors.LOG_CHANNEL_ID && !errors.AUDITORY_CHANNEL_ID && !errors.JAIL_ROLE_ID && draft.MOD_ROLES.length <= MOD_ROLES_MAX;
}

/** Sends only the keys that changed, as one PATCH. Required keys are never sent empty (isValid blocks it). */
async function saveChannels(draft: ChannelsDraft, baseline: ChannelsDraft): Promise<void> {
  const patch: SettingsPatch = {};
  if (draft.LOG_CHANNEL_ID && draft.LOG_CHANNEL_ID !== baseline.LOG_CHANNEL_ID) patch.LOG_CHANNEL_ID = draft.LOG_CHANNEL_ID;
  if (draft.AUDITORY_CHANNEL_ID && draft.AUDITORY_CHANNEL_ID !== baseline.AUDITORY_CHANNEL_ID) patch.AUDITORY_CHANNEL_ID = draft.AUDITORY_CHANNEL_ID;
  if (draft.REPORT_CHANNEL_ID !== baseline.REPORT_CHANNEL_ID) patch.REPORT_CHANNEL_ID = draft.REPORT_CHANNEL_ID || null;
  if (draft.JAIL_ROLE_ID && draft.JAIL_ROLE_ID !== baseline.JAIL_ROLE_ID) patch.JAIL_ROLE_ID = draft.JAIL_ROLE_ID;
  if (!sameIds(draft.MOD_ROLES, baseline.MOD_ROLES)) patch.MOD_ROLES = draft.MOD_ROLES;
  if (Object.keys(patch).length > 0) await saveSettingsPatch(patch);
}

/**
 * Canales y roles: channel and role settings. Read-only for moderators.
 */
export default function Channels() {
  const { canEdit } = useSession();
  const { status, snapshot, error, reload } = useSettings();

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Canales y roles" description="Canales de registros, roles de moderación y rol de jail." />
      {canEdit ? null : <ReadOnlyNotice />}
      {snapshot ? (
        <ChannelsForm snapshot={snapshot} canEdit={canEdit} />
      ) : (
        <SettingsStatus status={status} error={error} onRetry={() => void reload()} />
      )}
    </div>
  );
}

function ChannelsForm({ snapshot, canEdit }: { snapshot: SettingsSnapshot; canEdit: boolean }) {
  const { me } = useSession();
  const baseline = useMemo(() => toDraft(snapshot.view), [snapshot.view]);
  const channelOptions = useMemo(() => channelPickerOptions(snapshot.meta.channels, ["text", "announcement"]), [snapshot.meta.channels]);
  const roleChoices = useMemo(() => roleOptions(snapshot.meta.roles, me?.guild.id ?? ""), [snapshot.meta.roles, me?.guild.id]);

  const { draft, setDraft, dirty, valid, saveState, barVisible, save, discard } = useSettingsDraft<ChannelsDraft>({
    baseline,
    canEdit,
    isValid,
    onSave: saveChannels,
  });

  const errors = validate(draft);
  const disabled = !canEdit;

  return (
    <>
      <Card title="Registros y auditoría" description="Dónde el bot publica lo que pasa en el servidor.">
        <div className="flex flex-col gap-6">
          <SelectField
            id="log-channel"
            label="Canal de registros"
            options={channelOptions}
            value={draft.LOG_CHANNEL_ID}
            onChange={value => setDraft({ LOG_CHANNEL_ID: value })}
            help="Donde el bot publica los registros de moderación y los cambios de configuración."
            error={errors.LOG_CHANNEL_ID}
            required
            disabled={disabled}
            placeholder="Elige un canal"
            emptyText="No hay canales de texto"
          />
          <SelectField
            id="auditory-channel"
            label="Canal de auditoría"
            options={channelOptions}
            value={draft.AUDITORY_CHANNEL_ID}
            onChange={value => setDraft({ AUDITORY_CHANNEL_ID: value })}
            help="Recibe la auditoría de canales y de los mensajes borrados y editados."
            error={errors.AUDITORY_CHANNEL_ID}
            required
            disabled={disabled}
            placeholder="Elige un canal"
            emptyText="No hay canales de texto"
          />
          <SelectField
            id="report-channel"
            label="Canal de reportes"
            options={channelOptions}
            value={draft.REPORT_CHANNEL_ID}
            onChange={value => setDraft({ REPORT_CHANNEL_ID: value })}
            help="Opcional. Recibe los reportes que envían los miembros con /report."
            clearable
            disabled={disabled}
            placeholder="Sin canal"
            emptyText="No hay canales de texto"
          />
        </div>
      </Card>

      <Card title="Roles" description="Quién puede moderar y qué rol se asigna en un jail.">
        <div className="flex flex-col gap-6">
          <SelectField
            id="jail-role"
            label="Rol de jail"
            options={roleChoices}
            value={draft.JAIL_ROLE_ID}
            onChange={value => setDraft({ JAIL_ROLE_ID: value })}
            help="Se asigna a los miembros que reciben un jail."
            error={errors.JAIL_ROLE_ID}
            required
            disabled={disabled}
            placeholder="Elige un rol"
            emptyText="No hay roles disponibles"
          />
          <RoleField
            id="mod-roles"
            label="Roles de moderación"
            options={roleChoices}
            value={draft.MOD_ROLES}
            onChange={value => setDraft({ MOD_ROLES: value })}
            help="Quienes tengan alguno de estos roles cuentan como staff en el bot. Máximo 25."
            max={MOD_ROLES_MAX}
            disabled={disabled}
            emptyText="No hay roles disponibles"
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
