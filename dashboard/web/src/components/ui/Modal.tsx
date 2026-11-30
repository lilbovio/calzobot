import { AnimatePresence, motion, type Variants } from "framer-motion";
import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { easeApple, springs } from "../../motion";
import { glassSurface } from "./GlassPanel";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  /** `sheet` slides up from the bottom on phones. */
  variant?: "dialog" | "sheet";
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const dialogMotion: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: 12 },
  show: { opacity: 1, scale: 1, y: 0, transition: springs.soft },
};

const sheetMotion: Variants = {
  hidden: { opacity: 0, y: 48 },
  show: { opacity: 1, y: 0, transition: springs.soft },
};

function focusables(root: HTMLElement | null): HTMLElement[] {
  return root ? Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)) : [];
}

/**
 * Glass dialog or bottom sheet rendered in a portal. Traps focus, closes on Escape
 * or overlay click, locks body scroll and restores focus on close.
 */
export function Modal(props: ModalProps) {
  return (
    <AnimatePresence>{props.open ? <ModalFrame key="modal" {...props} /> : null}</AnimatePresence>
  );
}

function ModalFrame({ onClose, title, description, children, footer, variant = "dialog" }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const panel = panelRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    /* Initial focus goes to the panel itself (title is announced), not to the close button. */
    panel?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = focusables(panel);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panel.contains(active))) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center p-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] sm:items-center sm:p-6">
      <motion.div
        aria-hidden
        onClick={() => onClose()}
        className="absolute inset-0 bg-black/35 backdrop-blur-sm"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.25, ease: easeApple }}
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        variants={variant === "sheet" ? sheetMotion : dialogMotion}
        initial="hidden"
        animate="show"
        exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.18 } }}
        className={cn(
          glassSurface,
          "relative flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-panel bg-glass-solid shadow-float outline-none sm:max-w-lg",
        )}
      >
        <div className="flex items-start justify-between gap-4 px-6 pb-2 pt-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-semibold tracking-tight text-fg">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-1 text-sm leading-relaxed text-fg-muted">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Cerrar"
            className="-m-2 flex size-11 shrink-0 items-center justify-center rounded-full text-fg-muted outline-none hover:bg-fg/6 hover:text-fg focus-visible:ring-[3px] focus-visible:ring-accent/40"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap justify-end gap-2 px-6 pb-6 pt-2">{footer}</div> : null}
      </motion.div>
    </div>,
    document.body,
  );
}
