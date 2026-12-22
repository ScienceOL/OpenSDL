import { useEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import { Group, MeshBasicMaterial } from "three";
import type { TouchPlacement } from "./touchPlacement";
import type { HubAssetVersion } from "../../shared/types/hub";
import type { SceneVector } from "../../shared/hooks/useSimulationEnvironment";
import type { RoomLayout } from "../../shared/core/environmentAsset";
import { BenchPointer } from "./benchPlacement";
import { placementOverlaps } from "../../shared/core/simulationWorkstation";
import { useSimulationAsset } from "./useSimulationAsset";

export type CatalogGesture = { asset: HubAssetVersion } & (
  | {
      kind: "drag";
      pointer: number;
      finish: (position: SceneVector | null) => void;
    }
  | { kind: "placed"; position: SceneVector }
);
export function HubPlacementPreview({
  gesture,
  room,
  peers,
}: {
  gesture: CatalogGesture | TouchPlacement;
  room: RoomLayout;
  peers: SceneVector[];
}) {
  const source =
    gesture.kind === "touch"
      ? gesture.point.asset
      : {
          manifest: gesture.asset.manifest_digest,
          ...gesture.asset.preview,
        };
  const resource = useSimulationAsset(
    source.manifest,
    source.digest,
    source.url,
  );
  const { gl, camera, invalidate } = useThree();
  const group = useRef<Group>(null);
  const marker = useRef<MeshBasicMaterial>(null);
  const anchors = useRef(peers);
  anchors.current = peers;
  useEffect(() => {
    if (gesture.kind === "placed") return;
    const pointer = new BenchPointer(gl.domElement, camera);
    function locate(e: Pick<PointerEvent, "clientX" | "clientY">) {
      const canvas = gl.domElement;
      if (document.elementFromPoint(e.clientX, e.clientY) !== canvas)
        return null;
      return pointer.placement(e, room, anchors.current);
    }
    function display(e: Pick<PointerEvent, "clientX" | "clientY">) {
      const pos = locate(e);
      const overlap =
        pos && anchors.current.some((peer) => placementOverlaps(pos, peer));
      if (!group.current) return null;
      invalidate();
      group.current.visible = !!pos;
      if (pos) group.current.position.set(...pos);
      marker.current?.color.set(overlap ? "#c73628" : "#31aeac");
      return overlap ? null : pos;
    }
    if (gesture.kind === "touch") {
      return gesture.watch((point) => {
        const pos = display({
          clientX: point.x * window.innerWidth,
          clientY: point.y * window.innerHeight,
        });
        if (point.phase === "end" || point.phase === "cancel")
          gesture.finish(point.phase === "end" ? pos : null);
      });
    }
    const { pointer: pointerId, finish } = gesture;
    function move(e: PointerEvent) {
      if (e.pointerId === pointerId) display(e);
    }
    function end(e: PointerEvent) {
      if (e.pointerId === pointerId)
        finish(e.type === "pointerup" ? locate(e) : null);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [gesture, room, gl, camera, invalidate]);
  return (
    <group
      ref={group}
      position={gesture.kind === "placed" ? gesture.position : undefined}
      visible={gesture.kind === "placed"}
    >
      {resource.instance && (
        <primitive object={resource.instance.model} dispose={null} />
      )}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
        <ringGeometry args={[0.26, 0.28, 48]} />
        <meshBasicMaterial ref={marker} color="#31aeac" />
      </mesh>
    </group>
  );
}
