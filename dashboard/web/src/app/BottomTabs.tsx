import { motion } from "framer-motion";
import { MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { NavLink, useLocation } from "react-router";
import { glassSurface } from "../components/ui/GlassPanel";
import { Modal } from "../components/ui/Modal";
import { cn } from "../lib/cn";
import { springs } from "../motion";
import { MORE_ITEMS, PRIMARY_ITEMS } from "./navigation";

/** Shared tab sizing: 44px+ targets, labels kept on one line at 360px wide. */
const tabClasses =
  "relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-control px-0.5 py-1.5 text-[10px] font-medium leading-none tracking-tight whitespace-nowrap outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/40";

/** Sliding pill behind the active tab; layoutId makes it glide between tabs. */
function TabIndicator() {
  return <motion.span layoutId="tabbar-pill" aria-hidden className="absolute inset-0 rounded-control bg-accent/12" transition={springs.snappy} />;
}

/**
 * Phone navigation: a floating glass tab bar above the home indicator (safe-area inset). Four primary routes
 * plus a "Más" tab that opens a bottom sheet with the remaining routes. The settings save bar and toasts sit
 * above it (see --spacing-above-tabbar).
 */
export function BottomTabs() {
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = MORE_ITEMS.some(item => pathname === item.to || pathname.startsWith(`${item.to}/`));

  return (
    <>
      <nav
        aria-label="Principal"
        className={cn(glassSurface, "fixed inset-x-3 bottom-tabbar z-30 flex gap-0.5 rounded-panel bg-glass-solid p-1 md:hidden")}
      >
        {PRIMARY_ITEMS.map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => cn(tabClasses, isActive ? "text-accent" : "text-fg-muted")}
          >
            {({ isActive }) => (
              <>
                {isActive ? <TabIndicator /> : null}
                <item.icon className="relative size-5 shrink-0" aria-hidden />
                <span className="relative">{item.shortLabel ?? item.label}</span>
              </>
            )}
          </NavLink>
        ))}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className={cn(tabClasses, moreActive ? "text-accent" : "text-fg-muted")}
        >
          {moreActive ? <TabIndicator /> : null}
          <MoreHorizontal className="relative size-5 shrink-0" aria-hidden />
          <span className="relative">Más</span>
        </button>
      </nav>
      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="Más secciones" variant="sheet">
        <ul className="flex flex-col gap-1 pb-2">
          {MORE_ITEMS.map(item => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.end}
                onClick={() => setMoreOpen(false)}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-14 items-center gap-3.5 rounded-control px-4 py-3 text-[17px] font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/40",
                    isActive ? "bg-accent/12 text-accent" : "text-fg hover:bg-fg/6",
                  )
                }
              >
                <item.icon className="size-5 shrink-0 text-fg-muted" aria-hidden />
                <span className="min-w-0 truncate">{item.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
