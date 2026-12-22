import { defaultRoom, type RoomLayout } from "./environmentAsset";
import { localInstrumentId, resolveWorldPoses } from "./simulationWorld";
import { placementOverlaps } from "./simulationWorkstation";

export type SceneVector = [number, number, number];

export interface SceneInstrument {
  id: string;
  asset: string;
  version: string;
  position: SceneVector;
  rotation: SceneVector;
  parent: string | null;
}

export interface SimulationEnvironment {
  scene_id?: string;
  revision: number;
  room?: string;
  name: string;
  description?: string;
  instruments: SceneInstrument[];
}

const BENCH_SLOT_SPACING_X = 0.65;
const BENCH_SLOT_SPACING_Z = 0.58;
const MIN_BENCH_SLOT_CLEARANCE = 0.48;
const FULL_TURN_RAD = Math.PI * 2;
const POSE_EPSILON = 1e-6;

export function isFiniteSceneVector(value: unknown): value is SceneVector {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
}

export function normalizeAngleRad(angleRad: number): number {
  if (!Number.isFinite(angleRad)) return 0;
  const normalized =
    ((angleRad % FULL_TURN_RAD) + FULL_TURN_RAD) % FULL_TURN_RAD;
  if (normalized === 0 || normalized >= FULL_TURN_RAD) return 0;
  return normalized;
}

function resolveTargetInstrumentId(
  scene: SimulationEnvironment,
  deviceId: string,
): string {
  if (scene.instruments.some((instrument) => instrument.id === deviceId)) {
    return deviceId;
  }
  return localInstrumentId(deviceId);
}

export function freeBenchPosition(
  instruments: SceneInstrument[],
  room: RoomLayout,
): SceneVector | null {
  const rootInstruments = instruments.filter(
    (instrument) => !instrument.parent,
  );
  let bestPosition: SceneVector | null = null;
  let bestClearance = -1;
  for (const bench of room.benches) {
    const columns = Math.max(
      1,
      Math.floor(bench.size[0] / BENCH_SLOT_SPACING_X),
    );
    const rows = Math.max(1, Math.floor(bench.size[1] / BENCH_SLOT_SPACING_Z));
    for (let slotIndex = 0; slotIndex < columns * rows; slotIndex += 1) {
      const candidate: SceneVector = [
        bench.center[0] +
          ((slotIndex % columns) - (columns - 1) / 2) * BENCH_SLOT_SPACING_X,
        bench.surfaceY,
        bench.center[2] +
          (Math.floor(slotIndex / columns) - (rows - 1) / 2) *
            BENCH_SLOT_SPACING_Z,
      ];
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (const instrument of rootInstruments) {
        const distance = Math.hypot(
          candidate[0] - instrument.position[0],
          candidate[2] - instrument.position[2],
        );
        if (distance < nearestDistance) nearestDistance = distance;
      }
      if (nearestDistance > bestClearance) {
        bestPosition = candidate;
        bestClearance = nearestDistance;
      }
    }
  }
  return bestClearance >= MIN_BENCH_SLOT_CLEARANCE ? bestPosition : null;
}

export function addSceneInstrument(
  asset: string,
  version: string,
  instruments: SceneInstrument[],
  room: RoomLayout = defaultRoom.layout,
  dropPosition?: SceneVector,
): SceneInstrument | null {
  if (
    dropPosition &&
    instruments.some(
      (item) => !item.parent && placementOverlaps(dropPosition, item.position),
    )
  ) {
    return null;
  }
  const position = dropPosition ?? freeBenchPosition(instruments, room);
  if (!position) return null;
  const baseId = asset.split("@")[0].split("/").pop() ?? "instrument";
  let unique = baseId;
  let suffix = 2;
  while (instruments.some((item) => item.id === unique)) {
    unique = `${baseId}-${suffix}`;
    suffix += 1;
  }
  return {
    id: unique,
    asset,
    version,
    position,
    rotation: [0, 0, 0],
    parent: null,
  };
}

export function moveSceneInstrument(
  scene: SimulationEnvironment,
  deviceId: string,
  position: SceneVector,
  revision: number,
): SimulationEnvironment | null {
  if (scene.revision !== revision) return null;
  const targetId = resolveTargetInstrumentId(scene, deviceId);
  const item = scene.instruments.find(
    (instrument) => instrument.id === targetId,
  );
  if (
    !item ||
    (!item.parent &&
      position.every((value, axisIndex) => value === item.position[axisIndex]))
  ) {
    return null;
  }
  const rotation = item.parent
    ? resolveWorldPoses(
        new Map(
          scene.instruments.map((instrument) => [instrument.id, instrument]),
        ),
      )(targetId)?.rotation
    : item.rotation;
  if (!rotation) return null;
  return {
    ...scene,
    instruments: scene.instruments.map((instrument) =>
      instrument === item
        ? { ...instrument, position, rotation, parent: null }
        : instrument,
    ),
  };
}

export function rotateSceneInstrument(
  scene: SimulationEnvironment,
  deviceId: string,
  deltaRad: number,
): SimulationEnvironment | null {
  if (!Number.isFinite(deltaRad)) return null;
  const targetId = resolveTargetInstrumentId(scene, deviceId);
  const existing = scene.instruments.find(
    (instrument) => instrument.id === targetId,
  );
  if (!existing) return null;
  const nextYaw = normalizeAngleRad(existing.rotation[1] + deltaRad);
  const currentYaw = normalizeAngleRad(existing.rotation[1]);
  if (Math.abs(nextYaw - currentYaw) < POSE_EPSILON) {
    return null;
  }
  return {
    ...scene,
    instruments: scene.instruments.map((instrument) =>
      instrument === existing
        ? {
            ...instrument,
            rotation: [
              instrument.rotation[0],
              nextYaw,
              instrument.rotation[2],
            ] as SceneVector,
          }
        : instrument,
    ),
  };
}

export function setSceneInstrumentPose(
  scene: SimulationEnvironment,
  deviceId: string,
  position: SceneVector,
  rotation: SceneVector,
): SimulationEnvironment | null {
  if (!isFiniteSceneVector(position) || !isFiniteSceneVector(rotation)) {
    return null;
  }
  const targetId = resolveTargetInstrumentId(scene, deviceId);
  const existing = scene.instruments.find(
    (instrument) => instrument.id === targetId,
  );
  if (!existing) return null;
  const nextPosition: SceneVector = [position[0], position[1], position[2]];
  const nextRotation: SceneVector = [
    rotation[0],
    normalizeAngleRad(rotation[1]),
    rotation[2],
  ];
  if (
    !existing.parent &&
    nextPosition.every(
      (value, axisIndex) =>
        Math.abs(value - existing.position[axisIndex]) < POSE_EPSILON,
    ) &&
    nextRotation.every(
      (value, axisIndex) =>
        Math.abs(value - existing.rotation[axisIndex]) < POSE_EPSILON,
    )
  ) {
    return null;
  }
  return {
    ...scene,
    instruments: scene.instruments.map((instrument) =>
      instrument === existing
        ? {
            ...instrument,
            position: nextPosition,
            rotation: nextRotation,
            parent: null,
          }
        : instrument,
    ),
  };
}

export function editSceneInstrument(
  scene: SimulationEnvironment,
  deviceId: string,
  action: "rotate" | "remove",
): SimulationEnvironment {
  if (action === "rotate") {
    return rotateSceneInstrument(scene, deviceId, Math.PI / 2) ?? scene;
  }
  const targetId = resolveTargetInstrumentId(scene, deviceId);
  const parents = new Map(
    scene.instruments.map((instrument) => [instrument.id, instrument.parent]),
  );
  return {
    ...scene,
    instruments: scene.instruments.filter((item) => {
      let parent: string | null = item.id;
      while (parent) {
        if (parent === targetId) return false;
        parent = parents.get(parent) ?? null;
      }
      return true;
    }),
  };
}
