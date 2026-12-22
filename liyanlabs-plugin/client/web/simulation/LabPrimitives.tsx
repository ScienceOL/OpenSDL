import { extend, type ThreeElement } from "@react-three/fiber";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

import type { Vector3Tuple } from "three";

extend({ RoundedBoxGeometry });
declare module "@react-three/fiber" {
  interface ThreeElements {
    roundedBoxGeometry: ThreeElement<typeof RoundedBoxGeometry>;
  }
}

export function Solid({
  position = [0, 0, 0],
  size,
  color = "#e8e7dc",
  metal = 0,
  roughness = 0.45,
  radius = 0.035,
}: {
  position?: Vector3Tuple;
  size: Vector3Tuple;
  color?: string;
  metal?: number;
  roughness?: number;
  radius?: number;
}) {
  return (
    <mesh position={position} castShadow receiveShadow>
      <roundedBoxGeometry
        args={[...size, 2, Math.min(radius, ...size.map((value) => value / 3))]}
      />
      <meshStandardMaterial
        color={color}
        metalness={metal}
        roughness={roughness}
      />
    </mesh>
  );
}
export function Cylinder({
  position = [0, 0, 0],
  radius,
  height,
  color = "#b4c4c0",
  metal = 0.7,
  rotation,
}: {
  position?: Vector3Tuple;
  radius: number;
  height: number;
  color?: string;
  metal?: number;
  rotation?: Vector3Tuple;
}) {
  return (
    <mesh position={position} rotation={rotation} castShadow receiveShadow>
      <cylinderGeometry args={[radius, radius, height, 32]} />
      <meshStandardMaterial color={color} metalness={metal} roughness={0.28} />
    </mesh>
  );
}
export function Ring({
  position = [0, 0, 0],
  radius,
  tube = 0.012,
  color = "#d5e7e0",
  rotation = [Math.PI / 2, 0, 0],
}: {
  position?: Vector3Tuple;
  radius: number;
  tube?: number;
  color?: string;
  rotation?: Vector3Tuple;
}) {
  return (
    <mesh position={position} rotation={rotation}>
      <torusGeometry args={[radius, tube, 8, 48]} />
      <meshStandardMaterial color={color} metalness={0.3} roughness={0.22} />
    </mesh>
  );
}
