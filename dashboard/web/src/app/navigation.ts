import { Hash, History, LayoutDashboard, ShieldCheck, SlidersHorizontal, Sparkles, Ticket, type LucideIcon } from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  /** Label for the narrow phone tab bar, when the full one does not fit. */
  shortLabel?: string;
  icon: LucideIcon;
  end?: boolean;
}

/**
 * Sidebar and tab bar entries, in display order.
 */
export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Resumen", icon: LayoutDashboard, end: true },
  { to: "/moderacion", label: "Moderación", icon: ShieldCheck },
  { to: "/canales", label: "Canales y roles", shortLabel: "Canales", icon: Hash },
  { to: "/tickets", label: "Tickets", icon: Ticket },
  { to: "/bienvenida", label: "Bienvenida", icon: Sparkles },
  { to: "/prefijo", label: "Prefijo y YouTube", shortLabel: "Prefijo", icon: SlidersHorizontal },
  { to: "/actividad", label: "Actividad", icon: History },
];
