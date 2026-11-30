import { Folder } from "lucide-react";
import { ChannelMark, roleOptions } from "../../components/discord/DiscordOptions";
import type { ListboxOption } from "../../components/ui/useListbox";
import type { ChannelType, GuildChannel } from "../../lib/types";

export { roleOptions };

/** Group name for channels outside any category, listed first as in Discord. */
const NO_CATEGORY = "Sin categoría";

/**
 * Message channels grouped by category (group headers in the picker), in Discord's order: channels without a
 * category first, then each category by position, channels by position inside it.
 */
export function channelPickerOptions(channels: GuildChannel[], types: ChannelType[]): ListboxOption[] {
  const categories = new Map(channels.filter(channel => channel.type === "category").map(channel => [channel.id, channel]));
  const parentOf = (channel: GuildChannel) => (channel.parentId ? categories.get(channel.parentId) : undefined);
  const categoryOrder = (channel: GuildChannel): number => parentOf(channel)?.position ?? -1;

  return channels
    .filter(channel => types.includes(channel.type))
    .sort((a, b) => categoryOrder(a) - categoryOrder(b) || (a.parentId ?? "").localeCompare(b.parentId ?? "") || a.position - b.position)
    .map(channel => ({
      value: channel.id,
      label: channel.name,
      group: parentOf(channel)?.name ?? NO_CATEGORY,
      leading: <ChannelMark type={channel.type} />,
    }));
}

/** Category channels for the tickets picker, ordered by position. */
export function categoryPickerOptions(channels: GuildChannel[]): ListboxOption[] {
  return channels
    .filter(channel => channel.type === "category")
    .sort((a, b) => a.position - b.position)
    .map(channel => ({
      value: channel.id,
      label: channel.name,
      leading: <Folder className="size-4 shrink-0 text-fg-muted" aria-hidden />,
    }));
}

/** Same IDs in the same order. */
export function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
