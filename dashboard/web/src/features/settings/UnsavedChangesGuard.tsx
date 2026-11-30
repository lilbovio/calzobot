import { useEffect } from "react";
import { useBlocker } from "react-router";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";

/**
 * Guards unsaved changes. In-app navigation to another page (links, tab bar, browser back/forward) is held by
 * useBlocker and confirmed in a glass dialog; reloads and tab closes use the browser's beforeunload prompt.
 * Query-only changes on the same page are not blocked.
 */
export function UnsavedChangesGuard({ when }: { when: boolean }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [when]);

  /** A blocked navigation whose condition no longer holds (changes saved or discarded) goes through. */
  useEffect(() => {
    if (blocker.state === "blocked" && !when) blocker.proceed();
  }, [blocker, when]);

  const stay = () => {
    if (blocker.state === "blocked") blocker.reset();
  };

  return (
    <Modal
      open={blocker.state === "blocked"}
      onClose={stay}
      title="¿Salir sin guardar?"
      description="Tienes cambios sin guardar en esta página. Si sales ahora, se perderán."
      footer={
        <>
          <Button variant="secondary" onClick={stay}>
            Seguir editando
          </Button>
          <Button variant="destructive" onClick={() => blocker.state === "blocked" && blocker.proceed()}>
            Salir sin guardar
          </Button>
        </>
      }
    />
  );
}
