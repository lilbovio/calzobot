import { Copy } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { useToast } from "../../components/ui/Toast";
import type { UserLite } from "../../lib/types";
import { absoluteTime, relativeTime, useNow } from "../../lib/time";
import { countdownLabel, displayName, NO_REASON, timesJailedLabel } from "./format";
import type { ModerationDetail } from "./types";

export interface DetailSheetProps {
  open: boolean;
  detail: ModerationDetail | null;
  onClose: () => void;
}

interface Field {
  label: string;
  value: ReactNode;
  mono?: boolean;
}

const TITLES: Record<ModerationDetail["kind"], { title: string; description: string }> = {
  jail: { title: "Jail", description: "Jail activo." },
  ban: { title: "Baneo temporal", description: "Baneo con fecha de expiración." },
  warn: { title: "Advertencia", description: "Registro de advertencia." },
};

/**
 * Bottom sheet with every field of the selected moderation row.
 */
export function DetailSheet({ open, detail, onClose }: DetailSheetProps) {
  const now = useNow(1000, open);
  const { toast } = useToast();

  if (!detail) return null;

  const { title, description } = TITLES[detail.kind];
  const { user, userId, fields, subject } = describe(detail, now);

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(userId);
      toast({ tone: "success", title: "ID copiado", description: userId });
    } catch {
      toast({ tone: "error", title: "No se pudo copiar el ID", description: "Copia el ID manualmente." });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      variant="sheet"
      title={title}
      description={description}
      footer={
        <Button variant="secondary" icon={Copy} onClick={() => void copyId()}>
          Copiar ID
        </Button>
      }
    >
      <div className="flex items-center gap-4 pb-4">
        <Avatar name={subject} src={user?.avatarUrl} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold tracking-tight text-fg">{subject}</p>
          <p className="truncate font-mono text-sm text-fg-muted">{userId}</p>
        </div>
      </div>
      <dl className="flex flex-col divide-y divide-hairline border-t border-hairline">
        {fields.map(field => (
          <div key={field.label} className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[9rem_1fr] sm:gap-3">
            <dt className="text-sm text-fg-muted">{field.label}</dt>
            <dd className={`min-w-0 break-words whitespace-pre-wrap text-[15px] text-fg ${field.mono ? "font-mono text-sm" : ""}`}>
              {field.value}
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

function describe(detail: ModerationDetail, now: number): { user: UserLite | null; userId: string; subject: string; fields: Field[] } {
  if (detail.kind === "jail") {
    const { item } = detail;
    const end = new Date(item.liberacion).getTime();
    const subject = displayName(item.user, item.userId);
    return {
      user: item.user,
      userId: item.userId,
      subject,
      fields: [
        { label: "Usuario", value: subject },
        { label: "ID", value: item.userId, mono: true },
        { label: "Razón", value: item.razon ?? NO_REASON },
        { label: "Estado", value: countdownLabel(end, now, "jail") },
        { label: "Liberación", value: absoluteTime(item.liberacion) },
        { label: "Historial", value: timesJailedLabel(item.timesJailed) },
      ],
    };
  }

  if (detail.kind === "ban") {
    const { item } = detail;
    const end = new Date(item.expiresAt).getTime();
    const subject = displayName(item.user, item.userId);
    return {
      user: item.user,
      userId: item.userId,
      subject,
      fields: [
        { label: "Usuario", value: subject },
        { label: "ID", value: item.userId, mono: true },
        { label: "Razón", value: item.reason ?? NO_REASON },
        { label: "Estado", value: countdownLabel(end, now, "ban") },
        { label: "Expira", value: absoluteTime(item.expiresAt) },
        { label: "ID del moderador", value: item.moderatorId ?? "—", mono: true },
      ],
    };
  }

  const { item } = detail;
  const subject = displayName(item.user, item.userId);
  return {
    user: item.user,
    userId: item.userId,
    subject,
    fields: [
      { label: "Usuario", value: subject },
      { label: "ID", value: item.userId, mono: true },
      { label: "Razón", value: item.reason || NO_REASON },
      { label: "Moderador", value: displayName(item.moderator, item.moderatorId) },
      { label: "ID del moderador", value: item.moderatorId, mono: true },
      { label: "Fecha", value: `${absoluteTime(item.timestamp)} (${relativeTime(item.timestamp, now)})` },
      { label: "ID de la advertencia", value: item.id, mono: true },
    ],
  };
}
