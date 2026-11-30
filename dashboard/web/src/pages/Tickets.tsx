import { useMemo } from "react";
import { useSession } from "../app/SessionProvider";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { ReadOnlyNotice } from "../components/ui/ReadOnlyNotice";
import { SelectField } from "../features/settings/fields";
import type { SettingsResponse } from "../lib/types";
import { categoryPickerOptions } from "../features/settings/options";
import { SaveBar } from "../features/settings/SaveBar";
import { SettingsStatus } from "../features/settings/SettingsStatus";
import { type SettingsSnapshot, saveSettingsPatch } from "../features/settings/store";
import { useSettings } from "../features/settings/useSettings";
import { useSettingsDraft } from "../features/settings/useSettingsDraft";
import { UnsavedChangesGuard } from "../features/settings/UnsavedChangesGuard";

interface TicketsDraft {
  TICKETS_CATEGORY_ID: string;
}

function toDraft(view: SettingsResponse): TicketsDraft {
  return { TICKETS_CATEGORY_ID: view.settings.TICKETS_CATEGORY_ID ?? "" };
}

async function saveTickets(draft: TicketsDraft, baseline: TicketsDraft): Promise<void> {
  if (draft.TICKETS_CATEGORY_ID === baseline.TICKETS_CATEGORY_ID) return;
  await saveSettingsPatch({ TICKETS_CATEGORY_ID: draft.TICKETS_CATEGORY_ID || null });
}

/**
 * Tickets: ticket category. Configuration is admin-only.
 */
export default function Tickets() {
  const { canEdit } = useSession();
  const { status, snapshot, error, reload } = useSettings();

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Tickets" description="Categoría donde se crean los canales de soporte." />
      {canEdit ? null : <ReadOnlyNotice />}
      {snapshot ? (
        <TicketsForm snapshot={snapshot} canEdit={canEdit} />
      ) : (
        <SettingsStatus status={status} error={error} onRetry={() => void reload()} />
      )}
    </div>
  );
}

function TicketsForm({ snapshot, canEdit }: { snapshot: SettingsSnapshot; canEdit: boolean }) {
  const baseline = useMemo(() => toDraft(snapshot.view), [snapshot.view]);
  const options = useMemo(() => categoryPickerOptions(snapshot.meta.channels), [snapshot.meta.channels]);
  const { draft, setDraft, dirty, valid, saveState, barVisible, save, discard } = useSettingsDraft<TicketsDraft>({
    baseline,
    canEdit,
    isValid: () => true,
    onSave: saveTickets,
  });

  return (
    <>
      <Card title="Categoría de tickets" description="Dónde el bot crea cada ticket de soporte.">
        <div className="flex flex-col gap-5">
          <p className="text-[15px] leading-relaxed text-fg-muted">
            Cuando un miembro abre un ticket desde el panel, el bot crea un canal privado dentro de esta categoría. Solo el
            staff y quien abrió el ticket pueden verlo. Si quitas la categoría, los tickets nuevos se crean fuera de cualquier
            categoría.
          </p>
          <SelectField
            id="tickets-category"
            label="Categoría de tickets"
            options={options}
            value={draft.TICKETS_CATEGORY_ID}
            onChange={value => setDraft({ TICKETS_CATEGORY_ID: value })}
            help="Opcional. Solo se pueden elegir categorías del servidor."
            clearable
            disabled={!canEdit}
            placeholder="Sin categoría"
            emptyText="No hay categorías en el servidor"
          />
        </div>
      </Card>

      <Card title="Panel de tickets" description="El panel no se configura aquí.">
        <p className="text-[15px] leading-relaxed text-fg-muted">
          El panel con el botón para abrir tickets se publica en Discord con el comando <code className="rounded-md bg-fg/8 px-1.5 py-0.5 font-mono text-sm text-fg">/set_tickets_config</code>.
          Ejecútalo en el canal donde quieras mostrar el panel. Ese comando también guarda la categoría elegida arriba.
        </p>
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
