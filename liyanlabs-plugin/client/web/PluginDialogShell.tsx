import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

export interface PluginDialogShellProps {
  readonly open: boolean;
  readonly role?: "dialog" | "alertdialog";
  readonly labelledBy: string;
  readonly describedBy?: string;
  readonly busy?: boolean;
  readonly onDismiss: () => void;
  readonly positioning?: "fixed" | "absolute";
  readonly backdropTestId?: string;
  readonly surfaceSlot?: string;
  readonly maxWidthClassName?: string;
  readonly surfaceClassName?: string;
  readonly children: ReactNode;
}

export function PluginDialogShell({
  open,
  role = "dialog",
  labelledBy,
  describedBy,
  busy = false,
  onDismiss,
  positioning = "fixed",
  backdropTestId,
  surfaceSlot,
  maxWidthClassName = "osdl:max-w-md",
  surfaceClassName = "osdl:overflow-hidden osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:text-foreground osdl:shadow-lg",
  children,
}: PluginDialogShellProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const surface = dialogRef.current;
    const activeElement = document.activeElement;
    if (
      activeElement instanceof HTMLElement &&
      (!surface || !surface.contains(activeElement))
    ) {
      previousFocusRef.current = activeElement;
    } else {
      previousFocusRef.current = null;
    }
    if (surface && (!activeElement || !surface.contains(activeElement))) {
      surface.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    return () => {
      const previousFocus = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || busy) {
        return;
      }
      const surface = dialogRef.current;
      const target = event.target;
      const targetInsideDialog =
        surface !== null && target instanceof Node && surface.contains(target);
      const targetOnDocument =
        target === document ||
        target === document.body ||
        target === document.documentElement;
      if (!targetInsideDialog && !targetOnDocument) {
        return;
      }
      event.preventDefault();
      onDismiss();
    };
    document.addEventListener("keydown", handleKeyDown, false);
    return () => document.removeEventListener("keydown", handleKeyDown, false);
  }, [open, busy, onDismiss]);

  const backdropClass =
    positioning === "absolute"
      ? "osdl:pointer-events-auto osdl:absolute osdl:inset-0 osdl:z-40 osdl:flex osdl:items-center osdl:justify-center osdl:bg-background/65 osdl:p-4 osdl:backdrop-blur-[2px]"
      : "osdl:fixed osdl:inset-0 osdl:z-50 osdl:flex osdl:items-center osdl:justify-center osdl:bg-background/75 osdl:p-4 osdl:backdrop-blur-[2px]";

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="plugin-dialog-backdrop"
          data-testid={backdropTestId}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.14 }}
          onClick={() => {
            if (!busy) onDismiss();
          }}
          className={backdropClass}
        >
          <motion.div
            key="plugin-dialog-surface"
            ref={dialogRef}
            tabIndex={-1}
            role={role}
            aria-modal="true"
            aria-labelledby={labelledBy}
            aria-describedby={describedBy}
            data-slot={surfaceSlot}
            initial={
              reducedMotion
                ? { opacity: 1 }
                : { opacity: 0, y: 6, scale: 0.985 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 4, scale: 0.985 }
            }
            transition={{ duration: reducedMotion ? 0 : 0.15, ease: "easeOut" }}
            onClick={(event) => event.stopPropagation()}
            className={`osdl:w-full osdl:outline-none ${maxWidthClassName} ${surfaceClassName}`}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
