import { useCallback, useEffect, useRef, useState } from "react";
import type { GestureResponderEvent, View } from "react-native";
import type { CatalogPointer } from "../shared/core/simulationSceneBridge";
import type { SceneVector } from "../shared/hooks/useSimulationEnvironment";
import type { HubAssetVersion } from "../shared/types/hub";

export function useCatalogDrag(
  owner: string,
  enabled: boolean,
  revision?: number,
) {
  const viewport = useRef<View>(null);
  const rect = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const send = useRef<((point: CatalogPointer) => boolean) | null>(null);
  const sequence = useRef(0);
  const current = useRef<{
    id: number;
    finger: string;
    released: boolean;
    drop: (position: SceneVector) => void;
  } | null>(null);
  const [held, setHeld] = useState(false);
  const cancel = useCallback(() => {
    if (current.current)
      send.current?.({ phase: "cancel", drag: current.current.id, x: 0, y: 0 });
    current.current = null;
    setHeld(false);
  }, []);
  useEffect(() => cancel, [owner, enabled, revision, cancel]);
  function measure() {
    cancel();
    rect.current = null;
    viewport.current?.measure((_x, _y, width, height, x, y) => {
      if (width > 0 && height > 0) rect.current = { x, y, width, height };
    });
  }
  function point(x: number, y: number) {
    const bounds = rect.current!;
    return {
      x: (x - bounds.x) / bounds.width,
      y: (y - bounds.y) / bounds.height,
    };
  }
  function begin(
    asset: HubAssetVersion,
    event: GestureResponderEvent,
    drop: (position: SceneVector) => void,
  ) {
    const touch = event.nativeEvent;
    if (!enabled || !rect.current || touch.touches.length !== 1) return;
    cancel();
    const id = ++sequence.current;
    if (
      !send.current?.({
        drag: id,
        phase: "start",
        ...point(touch.pageX, touch.pageY),
        asset: {
          manifest: asset.manifest_digest,
          url: asset.preview.url,
          digest: asset.preview.digest,
        },
      })
    )
      return;
    current.current = { id, finger: touch.identifier, released: false, drop };
    setHeld(true);
  }
  function update(event: GestureResponderEvent, phase: "move" | "end") {
    const drag = current.current;
    if (!drag || drag.released) return;
    const { touches, changedTouches } = event.nativeEvent;
    if (touches.length > 1) {
      cancel();
      return;
    }
    const finger = changedTouches.find(
      (touch) => touch.identifier === drag.finger,
    );
    if (!finger || !rect.current) return;
    if (phase === "end") {
      drag.released = true;
      setHeld(false);
    }
    if (
      !send.current?.({
        drag: drag.id,
        phase,
        ...point(finger.pageX, finger.pageY),
      })
    )
      cancel();
  }
  function finish(id: number, position: SceneVector | null) {
    const drag = current.current;
    if (!drag || drag.id !== id || !drag.released) return;
    current.current = null;
    if (position) drag.drop(position);
  }
  return { viewport, measure, send, held, begin, update, cancel, finish };
}
