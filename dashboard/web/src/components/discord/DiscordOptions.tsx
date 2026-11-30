import { Megaphone, MessagesSquare, Volume2 } from "lucide-react";
import { cn } from "../../lib/cn";
import type { ChannelType, GuildRole } from "../../lib/types";
import type { ListboxOption } from "../ui/useListbox";

/**
 * Channel glyph: '#' for text, icons for voice, announcements and forums.
 */
export function ChannelMark({ type }: { type: ChannelType }) {
  if (type === "announcement") return <Megaphone className="size-4 shrink-0 text-fg-muted" aria-hidden />;
  if (type === "voice") return <Volume2 className="size-4 shrink-0 text-fg-muted" aria-hidden />;
  if (type === "forum") return <MessagesSquare className="size-4 shrink-0 text-fg-muted" aria-hidden />;
  return (
    <span aria-hidden className="w-4 shrink-0 text-center font-semibold text-fg-muted">
      #
    </span>
  );
}

/**
 * Role color dot. Discord uses 0 for "no color", rendered as a neutral dot.
 */
export function RoleDot({ color }: { color: number }) {
  const style = color ? { backgroundColor: `#${color.toString(16).padStart(6, "0")}` } : undefined;
  return <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", !color && "bg-fg-muted/50")} style={style} />;
}

/**
 * Turns guild roles into picker options. Skips managed (bot/integration) roles and @everyone.
 */
export function roleOptions(roles: GuildRole[], guildId: string): ListboxOption[] {
  return roles
    .filter(role => !role.managed && role.id !== guildId)
    .sort((a, b) => b.position - a.position)
    .map(role => ({
      value: role.id,
      label: role.name,
      leading: <RoleDot color={role.color} />,
    }));
}
