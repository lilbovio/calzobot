import { AnimatePresence, motion } from "framer-motion";
import { LogOut, Monitor, Moon, Sun } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { Avatar } from "../components/ui/Avatar";
import { SegmentedControl, type SegmentedOption } from "../components/ui/SegmentedControl";
import { glassSurface } from "../components/ui/GlassPanel";
import { cn } from "../lib/cn";
import { useDismiss } from "../lib/useDismiss";
import { type ThemeMode, useTheme } from "../lib/theme";
import { springs } from "../motion";
import { useSession } from "./SessionProvider";

const THEME_OPTIONS: SegmentedOption<ThemeMode>[] = [
  { value: "system", label: "Sistema", icon: Monitor },
  { value: "light", label: "Claro", icon: Sun },
  { value: "dark", label: "Oscuro", icon: Moon },
];

/**
 * Avatar button that opens a glass menu with the account, theme toggle and sign out.
 */
export function UserMenu() {
  const { me, logout } = useSession();
  const { mode, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const close = useCallback(() => {
    setOpen(false);
    if (rootRef.current?.contains(document.activeElement)) buttonRef.current?.focus();
  }, []);
  useDismiss(rootRef, open, close);

  if (!me) return null;

  const displayName = me.user.globalName ?? me.user.username;
  const roleLabel = me.role === "admin" ? "Administrador" : "Moderador";

  /** After logout the session gate swaps the whole app for the login screen, unmounting this menu. */
  const handleSignOut = () => {
    setSigningOut(true);
    void logout();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Cuenta de ${displayName}`}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(value => !value)}
        className="-m-1.5 rounded-full p-1.5 outline-none transition-transform duration-200 ease-apple hover:scale-[1.04] focus-visible:ring-[3px] focus-visible:ring-accent/40"
      >
        <Avatar name={displayName} src={me.user.avatarUrl} size="sm" />
      </button>
      <AnimatePresence>
        {open ? (
          <motion.div
            key="menu"
            id={menuId}
            role="region"
            aria-label="Cuenta y apariencia"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97, transition: { duration: 0.14 } }}
            transition={springs.snappy}
            className={cn(glassSurface, "absolute right-0 top-full z-50 mt-3 w-[min(18rem,calc(100vw-2rem))] origin-top-right rounded-card bg-glass-solid p-3 shadow-float")}
          >
            <div className="flex items-center gap-3 px-2 py-2">
              <Avatar name={displayName} src={me.user.avatarUrl} size="md" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-fg">{displayName}</p>
                <p className="truncate text-sm text-fg-muted">
                  {roleLabel} · {me.guild.name}
                </p>
              </div>
            </div>
            <div className="my-3 h-px bg-hairline" />
            <p className="px-2 pb-2 text-xs font-medium uppercase tracking-wider text-fg-muted">Apariencia</p>
            <SegmentedControl label="Tema" options={THEME_OPTIONS} value={mode} onChange={setMode} fullWidth />
            <div className="my-3 h-px bg-hairline" />
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-control px-3 py-2.5 text-[15px] font-medium text-danger outline-none transition-colors hover:bg-danger/10 focus-visible:ring-[3px] focus-visible:ring-accent/40 disabled:opacity-50"
            >
              <LogOut className="size-4" aria-hidden />
              Cerrar sesión
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
