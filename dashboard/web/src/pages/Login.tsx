import { motion } from "framer-motion";
import { LogIn } from "lucide-react";
import { useSearchParams } from "react-router";
import { BackgroundBlobs } from "../app/BackgroundBlobs";
import { ButtonLink } from "../components/ui/Button";
import { GlassPanel } from "../components/ui/GlassPanel";
import { LOGIN_URL } from "../lib/api";
import { staggerContainer, staggerItem } from "../motion";

/** Messages for the exact ?error= codes the OAuth callback sets (CONTRACT.md). */
const ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Cancelaste el inicio de sesión con Discord. Puedes intentarlo cuando quieras.",
  state: "El inicio de sesión caducó o no es válido. Vuelve a intentarlo.",
  oauth: "Discord no pudo completar el inicio de sesión. Inténtalo de nuevo.",
  unavailable: "El servicio no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.",
  server: "Algo salió mal en el servidor. Inténtalo de nuevo en unos minutos.",
};

const DEFAULT_ERROR = "No se pudo iniciar sesión. Inténtalo de nuevo.";

/**
 * Spanish message for an OAuth error code. Own keys only, so codes like "constructor" fall back to the default.
 */
function errorMessage(code: string): string {
  return Object.hasOwn(ERROR_MESSAGES, code) ? (ERROR_MESSAGES[code] as string) : DEFAULT_ERROR;
}

/**
 * Full-bleed sign-in screen. Also shown whenever the session is anonymous.
 * Reads the `error` query param set by the OAuth callback.
 */
export default function Login() {
  const [params] = useSearchParams();
  const errorCode = params.get("error");

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden px-5 py-16">
      <BackgroundBlobs />
      <motion.div variants={staggerContainer} initial="hidden" animate="show" className="flex w-full max-w-xl flex-col items-center text-center">
        <motion.p variants={staggerItem} className="text-sm font-medium uppercase tracking-[0.2em] text-fg-muted">
          Panel de administración
        </motion.p>
        <motion.h1 variants={staggerItem} className="mt-4 text-6xl font-semibold tracking-[-0.045em] text-fg sm:text-8xl">
          Calzobot
        </motion.h1>
        <motion.p variants={staggerItem} className="mt-5 max-w-md text-lg leading-relaxed text-fg-muted sm:text-xl">
          Configura el bot, modera tu comunidad y sigue su actividad desde un solo lugar.
        </motion.p>
        <motion.div variants={staggerItem} className="mt-12 w-full">
          <GlassPanel strong className="flex flex-col items-center gap-6 p-7 sm:p-9">
            {errorCode ? (
              <p role="alert" className="w-full rounded-control bg-danger/10 px-4 py-3 text-sm text-danger">
                {errorMessage(errorCode)}
              </p>
            ) : null}
            <p className="text-[15px] leading-relaxed text-fg-muted">
              Entra con tu cuenta de Discord. Solo los administradores y moderadores de la comunidad tienen acceso.
            </p>
            <ButtonLink href={LOGIN_URL} size="lg" icon={LogIn} className="w-full sm:w-auto">
              Continuar con Discord
            </ButtonLink>
          </GlassPanel>
        </motion.div>
      </motion.div>
    </main>
  );
}
