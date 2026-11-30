import { motion } from "framer-motion";
import { NavLink } from "react-router";
import { glassSurface } from "../components/ui/GlassPanel";
import { cn } from "../lib/cn";
import { springs } from "../motion";
import { NAV_ITEMS } from "./navigation";

/**
 * Desktop navigation rail. The active item gets a shared layoutId pill that slides between routes.
 */
export function Sidebar() {
  return (
    <aside
      className={cn(glassSurface, "fixed inset-y-4 left-4 z-30 hidden w-60 flex-col rounded-panel bg-glass-strong p-4 md:flex")}
    >
      <div className="px-3 pb-6 pt-2">
        <p className="text-xl font-semibold tracking-[-0.02em] text-fg">Calzobot</p>
        <p className="text-sm text-fg-muted">Panel de administración</p>
      </div>
      <nav aria-label="Principal" className="flex flex-col gap-1">
        {NAV_ITEMS.map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                "relative flex items-center gap-3 rounded-control px-3 py-2.5 text-[15px] font-medium outline-none transition-colors duration-200 focus-visible:ring-[3px] focus-visible:ring-accent/40",
                isActive ? "text-fg" : "text-fg-muted hover:text-fg",
              )
            }
          >
            {({ isActive }) => (
              <>
                {isActive ? (
                  <motion.span
                    layoutId="sidebar-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-control bg-fg/6"
                    transition={springs.snappy}
                  />
                ) : null}
                <item.icon className="relative size-[18px] shrink-0" aria-hidden />
                <span className="relative truncate">{item.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}
