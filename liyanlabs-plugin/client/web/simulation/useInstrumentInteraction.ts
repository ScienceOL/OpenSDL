import { useCallback, useEffect, useRef } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  InstrumentBinding,
  InstrumentNode,
  ModelAction,
  ModelState,
  ModelValues,
} from "@opensdl/instrument-model";

type Pointer = ThreeEvent<PointerEvent>;
/** A dial gesture owns the pointer; one release produces one canonical device command. */
export function useInstrumentInteraction(
  binding: InstrumentBinding | null | undefined,
  state: ModelState | null,
  onAction?: (action: ModelAction) => void,
) {
  const controls = useThree((s) => s.controls);
  const canvas = useThree((s) => s.gl.domElement);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    object: InstrumentNode;
    values: ModelValues;
    orbit: OrbitControls | null;
    release: () => void;
  } | null>(null);
  const suppressClick = useRef(false);
  const cancel = useCallback(() => {
    const active = drag.current;
    drag.current = null;
    if (active?.orbit) active.orbit.enabled = true;
    active?.release();
  }, []);
  const enabled = Boolean(onAction);
  useEffect(() => {
    if (!enabled) {
      cancel();
      suppressClick.current = false;
    }
  }, [enabled, cancel]);
  useEffect(() => {
    // Fiber 9.5 handles these native events internally without forwarding them
    // to object handlers. Lost capture may precede pointerup, so defer cleanup.
    let pending: number | undefined;
    const pointerCancelled = (event: PointerEvent) => {
      if (drag.current?.id === event.pointerId) {
        cancel();
        suppressClick.current = false;
      }
    };
    const captureLost = (event: PointerEvent) => {
      const active = drag.current;
      if (!active || active.id !== event.pointerId) return;
      if (pending !== undefined) cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        pending = undefined;
        if (drag.current === active) {
          cancel();
          suppressClick.current = false;
        }
      });
    };
    canvas.addEventListener("pointercancel", pointerCancelled);
    canvas.addEventListener("lostpointercapture", captureLost);
    return () => {
      canvas.removeEventListener("pointercancel", pointerCancelled);
      canvas.removeEventListener("lostpointercapture", captureLost);
      if (pending !== undefined) cancelAnimationFrame(pending);
      cancel();
      suppressClick.current = false;
    };
  }, [controls, binding, canvas, cancel]);
  return {
    onPointerDown(event: Pointer) {
      if (
        event.button !== 0 ||
        drag.current ||
        !binding ||
        !state ||
        !onAction ||
        binding.control(event.object)?.kind !== "dial"
      )
        return;
      event.stopPropagation();
      // Fiber wraps EventTarget with this capture API; its published event type
      // still exposes the native EventTarget shape (events implementation 9.5).
      const target = event.target as EventTarget &
        Pick<
          Element,
          "hasPointerCapture" | "releasePointerCapture" | "setPointerCapture"
        >;
      const pointerId = event.pointerId;
      suppressClick.current = true;
      const orbit = controls instanceof OrbitControls ? controls : null;
      if (orbit) orbit.enabled = false;
      drag.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        object: event.object,
        values: state.values,
        orbit,
        release: () => {
          // Native cancellation can release the DOM capture before Fiber clears
          // its map. Do not call the native release with an inactive pointer.
          if (
            canvas.hasPointerCapture(pointerId) &&
            target.hasPointerCapture(pointerId)
          )
            target.releasePointerCapture(pointerId);
        },
      };
      target.setPointerCapture(pointerId);
    },
    onPointerUp(event: Pointer) {
      const start = drag.current;
      if (!start || start.id !== event.pointerId) return;
      event.stopPropagation();
      cancel();
      const distance = event.clientX - start.x - (event.clientY - start.y);
      const steps =
        Math.abs(distance) < 6
          ? event.shiftKey
            ? -1
            : 1
          : Math.round(distance / 12);
      const command = binding?.action(start.object, start.values, steps);
      if (command && onAction) onAction(command);
    },
    onClick(event: ThreeEvent<MouseEvent>) {
      if (suppressClick.current) {
        suppressClick.current = false;
        event.stopPropagation();
        return;
      }
      if (!binding || !state || !onAction) return;
      const command = binding.action(
        event.object,
        state.values,
        event.shiftKey ? -1 : 1,
      );
      if (command) {
        event.stopPropagation();
        onAction(command);
      }
    },
  };
}
