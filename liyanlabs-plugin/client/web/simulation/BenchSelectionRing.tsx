import { useEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import { Box3, Vector3, type Object3D, type Vector3Tuple } from "three";
import { computePhysicalBounds } from "./InstrumentPlacement";
import { CONTACT_SHADOW_EXCLUDED_USER_DATA } from "./studio";

const RING_GROUP_POSITION: Vector3Tuple = [0, 0.002, 0];
const FLAT_ROTATION: Vector3Tuple = [-Math.PI / 2, 0, 0];
const OBSTACLE_CLEARANCE_M = 0.035;

export interface FootprintRadiusOptions {
  padding?: number;
  min?: number;
  max?: number;
  fallback?: number;
}

export function computeFootprintRadius(
  bounds: Box3,
  options?: FootprintRadiusOptions,
): number {
  const padding = options?.padding ?? 0.035;
  const minRadius = options?.min ?? 0.16;
  const maxRadius = options?.max ?? 0.52;
  const fallback = options?.fallback ?? 0.24;
  if (bounds.isEmpty()) {
    return fallback;
  }
  const size = bounds.getSize(new Vector3());
  const horizontalRadius = Math.hypot(size.x * 0.5, size.z * 0.5) + padding;
  if (!Number.isFinite(horizontalRadius) || horizontalRadius <= 0.05) {
    return fallback;
  }
  return Math.max(minRadius, Math.min(maxRadius, horizontalRadius));
}

export function useInstrumentObstacleBounds(
  object: Object3D | null | undefined,
  position: Vector3Tuple,
  rotation: Vector3Tuple,
  onMeasured?: (bounds: Box3) => void,
): void {
  const scene = useThree((state) => state.scene);
  const measuredCallbackRef = useRef(onMeasured);
  measuredCallbackRef.current = onMeasured;
  const [posX, posY, posZ] = position;
  const [rotX, rotY, rotZ] = rotation;

  useEffect(() => {
    if (!object) return;
    const measured = computePhysicalBounds(object);
    if (measured.isEmpty()) return;
    measuredCallbackRef.current?.(measured);
    const worldBounds = measured.clone().expandByScalar(OBSTACLE_CLEARANCE_M);
    const obstacles: Set<Box3> = (scene.userData.instrumentBounds ??=
      new Set<Box3>());
    obstacles.add(worldBounds);
    return () => {
      obstacles.delete(worldBounds);
    };
  }, [object, scene, posX, posY, posZ, rotX, rotY, rotZ]);
}

export function BenchSelectionRing({ radius }: { radius: number }) {
  const innerRadius = Math.max(0.12, radius - 0.006);
  const outerRadius = Math.max(innerRadius + 0.003, radius + 0.003);
  const haloOuterRadius = outerRadius + 0.012;
  return (
    <group
      position={RING_GROUP_POSITION}
      userData={CONTACT_SHADOW_EXCLUDED_USER_DATA}
    >
      <mesh rotation={FLAT_ROTATION} renderOrder={2}>
        <ringGeometry args={[innerRadius, outerRadius, 72]} />
        <meshBasicMaterial
          color="#14b8a6"
          transparent
          opacity={0.9}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh rotation={FLAT_ROTATION} renderOrder={2}>
        <ringGeometry args={[outerRadius, haloOuterRadius, 72]} />
        <meshBasicMaterial
          color="#14b8a6"
          transparent
          opacity={0.22}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}
