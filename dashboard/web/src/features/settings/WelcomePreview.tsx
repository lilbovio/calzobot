import { Fragment, type ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Placeholder the bot replaces with a mention (events/guildMemberAdd.js). */
const PLACEHOLDER = "{usuario}";

/**
 * Colors of the Discord dark theme, fixed on purpose: the preview imitates a Discord message.
 */
const DISCORD = {
  surface: "#313338",
  text: "#dbdee1",
  heading: "#f2f3f5",
  muted: "#949ba4",
  embed: "#2b2d31",
  embedBorder: "#57f287",
  mention: "#5865f2",
};

/**
 * Renders the text with placeholders the way the bot will show them. The bot replaces only the first
 * {usuario}, so the first becomes a mention and later ones stay literal and highlighted.
 */
function renderMessage(text: string): ReactNode[] {
  const parts = text.split(PLACEHOLDER);
  const nodes: ReactNode[] = [];
  parts.forEach((part, index) => {
    if (index > 0) {
      nodes.push(
        index === 1 ? (
          <span
            key={`mention-${index}`}
            className="rounded-[4px] px-0.5 font-medium"
            style={{ backgroundColor: "rgb(88 101 242 / 0.3)", color: "#c9cdfb" }}
          >
            @Nuevo miembro
          </span>
        ) : (
          <span
            key={`literal-${index}`}
            className="rounded-[4px] bg-amber-400/20 px-1 font-mono text-[13px] text-amber-300"
            title="El bot solo reemplaza la primera aparición"
          >
            {PLACEHOLDER}
          </span>
        ),
      );
    }
    nodes.push(<Fragment key={`text-${index}`}>{part}</Fragment>);
  });
  return nodes;
}

function clock(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export interface WelcomePreviewProps {
  message: string;
  image: boolean;
  className?: string;
}

/**
 * Live preview of the welcome embed. The bot sends the mention as plain content
 * and the text inside an embed titled "¡Bienvenido!", with the member's avatar as thumbnail when image is on.
 */
export function WelcomePreview({ message, image, className }: WelcomePreviewProps) {
  return (
    <section
      aria-label="Vista previa del mensaje de bienvenida"
      className={cn("overflow-hidden rounded-card p-5", className)}
      style={{ backgroundColor: DISCORD.surface, color: DISCORD.text }}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-indigo-600 text-base font-semibold text-white"
        >
          C
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-medium" style={{ color: DISCORD.heading }}>
              Calzobot
            </span>
            <span
              className="rounded-[4px] px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-white"
              style={{ backgroundColor: DISCORD.mention }}
            >
              APP
            </span>
            <time className="text-xs" style={{ color: DISCORD.muted }}>
              Hoy a las {clock()}
            </time>
          </div>
          <p className="mt-1 text-[15px]" style={{ color: DISCORD.text }}>
            <span className="rounded-[4px] px-0.5 font-medium" style={{ backgroundColor: "rgb(88 101 242 / 0.3)", color: "#c9cdfb" }}>
              @Nuevo miembro
            </span>
          </p>
          <div
            className="mt-2 flex gap-4 rounded-[4px] border-l-4 p-3"
            style={{ backgroundColor: DISCORD.embed, borderColor: DISCORD.embedBorder }}
          >
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold" style={{ color: DISCORD.heading }}>
                🎉 ¡Bienvenido!
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed" style={{ color: DISCORD.text }}>
                {message.trim() ? renderMessage(message) : <span style={{ color: DISCORD.muted }}>Escribe un mensaje para verlo aquí.</span>}
              </p>
            </div>
            {image ? (
              <span aria-hidden className="size-20 shrink-0 rounded-full bg-gradient-to-br from-slate-500 to-slate-700" title="Foto del nuevo miembro" />
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
