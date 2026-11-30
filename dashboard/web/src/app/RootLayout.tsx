import { AnimatePresence, motion } from "framer-motion";
import { ScrollRestoration, useLocation, useOutlet } from "react-router";
import { pageVariants } from "../motion";
import { AppShell } from "./AppShell";
import { SessionGate } from "./SessionGate";
import { SessionProvider } from "./SessionProvider";

/**
 * Root route element: session provider, auth gate, shell and the animated page outlet.
 */
export function RootLayout() {
  return (
    <SessionProvider>
      <SessionGate>
        <AppShell>
          <AnimatedOutlet />
        </AppShell>
      </SessionGate>
      <ScrollRestoration getKey={location => location.pathname} />
    </SessionProvider>
  );
}

/**
 * Cross-fades between pages. The outlet element is captured per render, so the exiting page keeps
 * its own content while it animates out.
 */
function AnimatedOutlet() {
  const location = useLocation();
  const outlet = useOutlet();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={location.pathname} variants={pageVariants} initial="initial" animate="animate" exit="exit">
        {outlet}
      </motion.div>
    </AnimatePresence>
  );
}
