import type { JailItem, TempBanItem, WarnItem } from "../../lib/types";

/**
 * Row selected for the detail sheet.
 */
export type ModerationDetail =
  | { kind: "jail"; item: JailItem }
  | { kind: "ban"; item: TempBanItem }
  | { kind: "warn"; item: WarnItem };

export type ModerationTab = "jails" | "bans" | "warns";

/**
 * Props shared by the three tab panels.
 */
export interface PanelProps {
  version: number;
  onLoadingChange: (loading: boolean) => void;
  onOpen: (detail: ModerationDetail) => void;
}
