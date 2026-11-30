import { LogOut, ShieldOff } from "lucide-react";
import { useState } from "react";
import { BackgroundBlobs } from "../app/BackgroundBlobs";
import { useSession } from "../app/SessionProvider";
import { Avatar } from "../components/ui/Avatar";
import { Button } from "../components/ui/Button";
import { GlassPanel } from "../components/ui/GlassPanel";

/**
 * Shown when the signed-in Discord account has no role in this guild (role null).
 * Offers sign-out, which returns to the login screen.
 */
export default function NoAccess() {
  const { me, logout } = useSession();
  const [busy, setBusy] = useState(false);

  const handleLogout = async () => {
    setBusy(true);
    try {
      await logout();
    } finally {
      setBusy(false);
    }
  };

  const displayName = me ? (me.user.globalName ?? me.user.username) : null;

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden px-5 py-16">
      <BackgroundBlobs />
      <GlassPanel strong className="flex w-full max-w-md flex-col items-center gap-6 p-8 text-center sm:p-10">
        {me && displayName ? (
          <div className="flex flex-col items-center gap-3">
            <Avatar name={displayName} src={me.user.avatarUrl} size="lg" />
            <p className="max-w-full truncate text-sm font-medium text-fg-muted">
              Sesión iniciada como <span className="text-fg">{displayName}</span>
            </p>
          </div>
        ) : (
          <span className="flex size-16 items-center justify-center rounded-full bg-danger/10 text-danger">
            <ShieldOff className="size-8" aria-hidden />
          </span>
        )}
        <div>
          <h1 className="text-3xl font-semibold tracking-[-0.03em] text-fg">Sin acceso</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-fg-muted">
            Tu cuenta de Discord no tiene permisos para este panel. Si crees que es un error, habla con un administrador de la comunidad.
          </p>
        </div>
        <Button variant="secondary" icon={LogOut} loading={busy} onClick={() => void handleLogout()}>
          Cerrar sesión
        </Button>
      </GlassPanel>
    </main>
  );
}
