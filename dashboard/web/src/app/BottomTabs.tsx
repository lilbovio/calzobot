import { NavLink } from "react-router";
import { glassSurface } from "../components/ui/GlassPanel";
import { cn } from "../lib/cn";
import { NAV_ITEMS } from "./navigation";

/**
 * Phone navigation: a floating glass tab bar above the home indicator (safe-area inset) that scrolls
 * horizontally when crowded. The settings save bar and toasts sit above it (see --spacing-above-tabbar).
 */
export function BottomTabs() {
  return (
    <nav
      aria-label="Principal"
      className={cn(
        glassSurface,
        "fixed inset-x-3 bottom-tabbar z-30 flex gap-1 overflow-x-auto rounded-panel bg-glass-solid p-1.5 [scrollbar-width:none] md:hidden [&::-webkit-scrollbar]:hidden",
      )}
    >
      {NAV_ITEMS.map(item => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            cn(
              "flex min-h-14 min-w-[4.75rem] flex-1 flex-col items-center justify-center gap-1 rounded-control px-2 py-1.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/40",
              isActive ? "bg-accent/12 text-accent" : "text-fg-muted",
            )
          }
        >
          <item.icon className="size-5" aria-hidden />
          <span className="max-w-full truncate">{item.shortLabel ?? item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
