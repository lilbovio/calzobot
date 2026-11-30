import type { ReactNode } from "react";
import { BackgroundBlobs } from "./BackgroundBlobs";
import { BottomTabs } from "./BottomTabs";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

/**
 * Signed-in layout: glass sidebar on desktop, bottom tab bar on phones,
 * a sticky top bar and the routed content.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-dvh">
      <a
        href="#contenido"
        onClick={event => {
          event.preventDefault();
          document.getElementById("contenido")?.focus();
        }}
        className="sr-only z-50 rounded-full bg-glass-solid px-4 py-2 text-sm font-medium text-fg shadow-float focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Saltar al contenido
      </a>
      <BackgroundBlobs />
      <Sidebar />
      <BottomTabs />
      <div className="md:pl-[17rem]">
        <TopBar />
        <main id="contenido" tabIndex={-1} className="mx-auto w-full max-w-5xl px-4 pb-[calc(var(--spacing-above-tabbar)+2rem)] pt-4 outline-none sm:px-8 md:pb-16 md:pt-6">
          {children}
        </main>
      </div>
    </div>
  );
}
