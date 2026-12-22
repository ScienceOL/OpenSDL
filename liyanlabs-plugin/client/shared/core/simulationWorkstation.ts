import { SIMULATION_SCENE_MAX_ENTITIES } from "./simulationSceneDisplay";
import type { SimulationEntityKind } from "./simulationWorld";
import laboratoryRecipe from "./laboratoryScene.json";

export type Ur5eJointAngles = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
];
export type WorkstationKind =
  | "loading"
  | "preparation"
  | "reaction"
  | "analysis";
export interface WorkstationIsland {
  id: string;
  kind: WorkstationKind;
  center: [number, number, number];
  size: [number, number];
  surfaceY: number;
}
type SpatialEntity = {
  parent?: string | null;
  id: string;
  kind: SimulationEntityKind;
  position: [number, number, number];
};

export const INSTRUMENT_SCALE = 0.32;
export const INSTRUMENT_SLOT_SIZE = 0.56;
export function placementOverlaps(a: readonly number[], b: readonly number[]) {
  return (
    a[1] === b[1] &&
    Math.abs(a[0] - b[0]) < INSTRUMENT_SLOT_SIZE &&
    Math.abs(a[2] - b[2]) < INSTRUMENT_SLOT_SIZE
  );
}
export const WORKSTATION_FLOOR_Y = laboratoryRecipe.architecture.floorY;
const MAIN_ISLANDS: readonly WorkstationIsland[] =
  laboratoryRecipe.architecture.islands.map((island) => ({
    ...island,
    kind: island.kind as WorkstationKind,
    center: [island.center[0], island.center[1], island.center[2]],
    size: [island.size[0], island.size[1]],
  }));
const stations: Record<WorkstationKind, WorkstationIsland> = {
  loading: MAIN_ISLANDS[0],
  preparation: MAIN_ISLANDS[1],
  reaction: MAIN_ISLANDS[2],
  analysis: MAIN_ISLANDS[3],
};

export function stationForKind(kind: SimulationEntityKind): WorkstationKind {
  switch (kind) {
    case "probe":
      return "analysis";
    case "stirrer":
      return "preparation";
    case "heater":
    case "valve":
      return "reaction";
    case "generic":
      return "loading";
  }
}

/** Six compact slots leave the rear utility/mount strip clear; overflow extends outward. */
export function generatedWorkstationAnchor(
  kind: SimulationEntityKind,
  ordinal: number,
): [number, number, number] {
  if (!Number.isSafeInteger(ordinal) || ordinal < 0)
    throw new Error("Invalid workstation ordinal");
  const {
    center: [x, , z],
  } = stations[stationForKind(kind)];
  if (ordinal < 6)
    return [
      x + ((ordinal % 3) - 1) * 0.75,
      0,
      z - 0.1 + Math.floor(ordinal / 3) * 0.65,
    ];
  const spill = ordinal - 6;
  return [
    x + Math.sign(x) * (2.4 + (spill % 8) * 0.8),
    0,
    z + Math.sign(z) * (1.6 + Math.floor(spill / 8) * 0.8),
  ];
}

const loading = stations.loading,
  preparation = stations.preparation,
  reaction = stations.reaction;
interface WorkstationArmMount {
  position: [number, number, number];
  yaw: number;
}
export const WORKSTATION_ARM_MOUNTS: readonly [
  WorkstationArmMount,
  WorkstationArmMount,
] = [
  {
    position: [
      preparation.center[0] - preparation.size[0] / 2 + 0.25,
      preparation.surfaceY,
      preparation.center[2] - preparation.size[1] / 2 + 0.3,
    ],
    yaw: Math.PI,
  },
  {
    position: [
      reaction.center[0] + reaction.size[0] / 2 - 0.25,
      reaction.surfaceY,
      reaction.center[2] - reaction.size[1] / 2 + 0.3,
    ],
    yaw: 0,
  },
];

// The central corridor and loading approach derive from the same island centers.
const approachZ = loading.center[2] - loading.size[1] / 2 - 0.7;
export const AGV_ROUTE: readonly (readonly [number, number])[] = [
  [loading.center[0], approachZ],
  [0, approachZ],
  [0, WORKSTATION_ARM_MOUNTS[0].position[2]],
  [0, 0],
  [0, WORKSTATION_ARM_MOUNTS[1].position[2]],
  [0, 0],
  [0, WORKSTATION_ARM_MOUNTS[0].position[2]],
  [0, approachZ],
  [loading.center[0], approachZ],
];
export const AGV_FOOTPRINT_RADIUS = 0.36;
export const WORKSTATION_DOCK: [number, number, number] = [
  loading.center[0],
  WORKSTATION_FLOOR_Y,
  approachZ - 0.5,
];

class WorkstationLayoutError extends Error {}

export function assertWorkstationRenderable(values: readonly number[]): void {
  if (!values.every((value) => Number.isFinite(Math.fround(value))))
    throw new WorkstationLayoutError(
      "Laboratory scene exceeds renderable coordinates",
    );
}

/** One surface per unsupported anchor, never a slab spanning unrelated workcells. */
export type LaboratoryRoom = "general" | "analysis";

export function benchesFor(room: LaboratoryRoom) {
  return room === "analysis" ? MAIN_ISLANDS.slice(2) : MAIN_ISLANDS;
}

export function workstationLayoutFor(
  entities: readonly SpatialEntity[],
  room: LaboratoryRoom = "general",
) {
  if (entities.length > SIMULATION_SCENE_MAX_ENTITIES)
    throw new WorkstationLayoutError("Laboratory scene exceeds 64 instruments");
  const islands = benchesFor(room).map(
    (island): WorkstationIsland => ({
      ...island,
      center: [...island.center],
      size: [...island.size],
    }),
  );
  for (const entity of entities) {
    const [x, y, z] = entity.position;
    assertWorkstationRenderable(entity.position);
    if (entity.parent || y === WORKSTATION_FLOOR_Y) continue;
    const supported = islands.some(
      (island) =>
        island.surfaceY === y &&
        Math.abs(x - island.center[0]) + INSTRUMENT_SLOT_SIZE / 2 <=
          island.size[0] / 2 &&
        Math.abs(z - island.center[2]) + INSTRUMENT_SLOT_SIZE / 2 <=
          island.size[1] / 2,
    );
    if (!supported)
      islands.push({
        id: `auxiliary:${entity.id}`,
        kind: stationForKind(entity.kind),
        center: [x, y, z],
        size: [0.7, 0.7],
        surfaceY: y,
      });
  }
  const floorY = Math.min(
    WORKSTATION_FLOOR_Y,
    ...islands.map((island) => island.surfaceY - 0.94),
  );
  const envelope = laboratoryRecipe.architecture.bounds;
  const min: [number, number, number] = [
    envelope.min[0],
    floorY + envelope.min[1] - WORKSTATION_FLOOR_Y,
    envelope.min[2],
  ];
  const max: [number, number, number] = [
    envelope.max[0],
    envelope.max[1],
    envelope.max[2],
  ];
  for (const island of islands) {
    min[0] = Math.min(min[0], island.center[0] - island.size[0] / 2 - 1);
    min[2] = Math.min(min[2], island.center[2] - island.size[1] / 2 - 1);
    max[0] = Math.max(max[0], island.center[0] + island.size[0] / 2 + 1);
    max[1] = Math.max(max[1], island.surfaceY + 1.4);
    max[2] = Math.max(max[2], island.center[2] + island.size[1] / 2 + 1);
  }
  // Includes room, charger, AGV, and a conservative 1.4 m arm sweep about each mount.
  for (const { position } of WORKSTATION_ARM_MOUNTS)
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], position[axis] - 1.4);
      max[axis] = Math.max(max[axis], position[axis] + 1.4);
    }
  assertWorkstationRenderable([
    ...min,
    ...max,
    ...max.map((value, i) => value - min[i]),
    ...max.map((value, i) => (value + min[i]) / 2),
    floorY,
  ]);
  return { islands, floorY, bounds: { min, max } };
}

/** Fixed-route playback requires the planned floor and clearance for the complete vehicle. */
export function workstationPreviewEligible(
  entities: readonly SpatialEntity[],
): boolean {
  let layout: ReturnType<typeof workstationLayoutFor>;
  try {
    layout = workstationLayoutFor(entities);
  } catch (error) {
    // Eligibility controls playback only. The scene's recovery boundary must still
    // receive the canonical validation failure when it renders the same entities.
    if (error instanceof WorkstationLayoutError) return false;
    throw error;
  }
  const { islands, floorY } = layout;
  if (floorY !== WORKSTATION_FLOOR_Y) return false;
  return islands.every((island) =>
    AGV_ROUTE.slice(1).every((to, i) => {
      const from = AGV_ROUTE[i];
      // All authored route segments are axis aligned. Distance from the segment rectangle
      // to the support rectangle is exact, including the circular vehicle's corners.
      const dx = Math.max(
        0,
        Math.min(from[0], to[0]) - (island.center[0] + island.size[0] / 2),
        island.center[0] - island.size[0] / 2 - Math.max(from[0], to[0]),
      );
      const dz = Math.max(
        0,
        Math.min(from[1], to[1]) - (island.center[2] + island.size[1] / 2),
        island.center[2] - island.size[1] / 2 - Math.max(from[1], to[1]),
      );
      return Math.hypot(dx, dz) > AGV_FOOTPRINT_RADIUS;
    }),
  );
}
