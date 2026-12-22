import { useEffect, useRef } from "react";
import { useSurfaceActive } from "../../shared/core/viewActive";
import type { SimulationCameraView } from "./SimulationScene";

const QUARTER_TURN_RAD = Math.PI / 2;
const FINE_TURN_RAD = Math.PI / 12;

const CAMERA_SHORTCUT_VIEWS: Readonly<Record<string, SimulationCameraView>> = {
  "1": "overview",
  "2": "workbench",
  "3": "front",
  "4": "top",
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName;
  return (
    tagName === "INPUT" ||
    tagName === "TEXTAREA" ||
    tagName === "SELECT" ||
    target.isContentEditable ||
    Boolean(
      target.closest('[role="combobox"], [role="listbox"], [role="menu"]'),
    )
  );
}

export interface SimulationShortcutsHandlers {
  enabled?: boolean;
  hasPanel: boolean;
  hasSelection: boolean;
  canRemoveSelected: boolean;
  onClosePanel: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onRotateSelected: (deltaRad: number) => void;
  onRemoveSelected: () => void;
  onSelectCameraView: (view: SimulationCameraView) => void;
  onToggleGrid: () => void;
}

export function useSimulationShortcuts(
  handlers: SimulationShortcutsHandlers,
): void {
  const surfaceActive = useSurfaceActive();
  const enabled = handlers.enabled ?? true;
  const handlersRef = useRef(handlers);

  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    if (!surfaceActive || !enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const latest = handlersRef.current;
      if (latest.enabled === false) return;
      if (event.key === "Escape") {
        if (latest.hasPanel) {
          latest.onClosePanel();
        }
        return;
      }
      if (isEditableTarget(event.target)) return;
      const keyLower = event.key.toLowerCase();
      const primaryModifier = event.ctrlKey || event.metaKey;
      if (primaryModifier && !event.altKey) {
        if (keyLower === "z") {
          event.preventDefault();
          if (event.shiftKey) {
            latest.onRedo();
          } else {
            latest.onUndo();
          }
          return;
        }
        if (keyLower === "y") {
          event.preventDefault();
          latest.onRedo();
          return;
        }
      }
      if (primaryModifier || event.altKey) return;
      if (keyLower === "r" && latest.hasSelection) {
        event.preventDefault();
        latest.onRotateSelected(
          event.shiftKey ? FINE_TURN_RAD : QUARTER_TURN_RAD,
        );
        return;
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        latest.canRemoveSelected
      ) {
        event.preventDefault();
        latest.onRemoveSelected();
        return;
      }
      if (keyLower === "f" && latest.hasSelection) {
        event.preventDefault();
        latest.onSelectCameraView("focus");
        return;
      }
      if (keyLower === "g") {
        event.preventDefault();
        latest.onToggleGrid();
        return;
      }
      const presetView = CAMERA_SHORTCUT_VIEWS[event.key];
      if (presetView) {
        event.preventDefault();
        latest.onSelectCameraView(presetView);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [surfaceActive, enabled]);
}
