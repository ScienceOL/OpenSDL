import { assertWorkstationRenderable } from "../../shared/core/simulationWorkstation";
import type { SimulationDisplayEntity } from "../../shared/core/simulationSceneDisplay";
import type { SimulationEntitySource } from "../../shared/core/simulationSelection";
import { Box3, Matrix4, Vector3 } from "three";

import {
  resolveRoomCameraPreset,
  selectPrimaryBench,
  starterRoom,
  type RoomLayout,
} from "../../shared/core/environmentAsset";
import type { SimulationCameraView } from "../../shared/core/simulationSceneDisplay";
export type { SimulationCameraView } from "../../shared/core/simulationSceneDisplay";

const MULTI_BAY_ASPECT_THRESHOLD = 2;
const DEFAULT_CAMERA_FOV_DEG = 38;

export function cameraBoundsFor(
  _entities: readonly SimulationDisplayEntity[],
  layout: RoomLayout = starterRoom.layout,
): Box3 {
  const { bounds } = layout;
  return new Box3(new Vector3(...bounds.min), new Vector3(...bounds.max));
}
export function focusTargetFor(entity: SimulationDisplayEntity): Vector3 {
  return new Vector3(...entity.position).add(new Vector3(0, 0.3, 0));
}

function computeBenchSurfaceY(layout: RoomLayout): number {
  if (layout.benches.length === 0) {
    return (layout.bounds.min[1] + layout.bounds.max[1]) * 0.5;
  }
  return selectPrimaryBench(layout).surfaceY;
}

function buildEntityClusterBounds(
  entities: readonly SimulationDisplayEntity[],
): Box3 {
  const cluster = new Box3();
  for (const entity of entities) {
    const [posX, posY, posZ] = entity.position;
    cluster.expandByPoint(new Vector3(posX - 0.32, posY - 0.05, posZ - 0.32));
    cluster.expandByPoint(new Vector3(posX + 0.32, posY + 0.72, posZ + 0.32));
  }
  return cluster;
}

function computeWorkbenchBounds(
  entities: readonly SimulationDisplayEntity[],
  layout: RoomLayout,
): Box3 {
  if (layout.benches.length === 0) {
    return entities.length > 0
      ? buildEntityClusterBounds(entities)
      : cameraBoundsFor(entities, layout);
  }

  const primaryBench = selectPrimaryBench(layout);
  const halfWidth = primaryBench.size[0] * 0.5;
  const halfDepth = primaryBench.size[1] * 0.5;
  const benchMinX = primaryBench.center[0] - halfWidth;
  const benchMaxX = primaryBench.center[0] + halfWidth;
  const benchMinZ = primaryBench.center[2] - halfDepth;
  const benchMaxZ = primaryBench.center[2] + halfDepth;
  const surfaceY = primaryBench.surfaceY;

  if (
    primaryBench.size[0] >
    primaryBench.size[1] * MULTI_BAY_ASPECT_THRESHOLD
  ) {
    const bayThresholdX =
      primaryBench.center[0] - Math.min(0.2, halfWidth * 0.1);
    const activeBayEntities = entities.filter(
      (entity) => entity.position[0] >= bayThresholdX,
    );
    if (entities.length > 0 && activeBayEntities.length === 0) {
      return buildEntityClusterBounds(entities);
    }
    const depthMargin = Math.min(0.12, halfDepth * 0.15);
    const headClearance = Math.max(
      0.78,
      Math.min(1.05, primaryBench.size[1] * 0.72),
    );
    const workZone = new Box3(
      new Vector3(
        primaryBench.center[0],
        surfaceY - 0.08,
        benchMinZ - depthMargin,
      ),
      new Vector3(benchMaxX, surfaceY + headClearance, benchMaxZ + depthMargin),
    );
    for (const entity of activeBayEntities) {
      const [posX, posY, posZ] = entity.position;
      workZone.expandByPoint(
        new Vector3(
          Math.max(layout.bounds.min[0], posX - 0.28),
          Math.max(layout.bounds.min[1], posY),
          Math.max(layout.bounds.min[2], posZ - 0.28),
        ),
      );
      workZone.expandByPoint(
        new Vector3(
          Math.min(layout.bounds.max[0], posX + 0.28),
          Math.min(layout.bounds.max[1], posY + 0.65),
          Math.min(layout.bounds.max[2], posZ + 0.28),
        ),
      );
    }
    return workZone;
  }

  if (entities.length > 0) {
    return buildEntityClusterBounds(entities);
  }

  return new Box3(
    new Vector3(benchMinX, surfaceY - 0.05, benchMinZ),
    new Vector3(benchMaxX, surfaceY + 0.78, benchMaxZ),
  );
}

export interface PerspectiveDistanceFit {
  readonly distance: number;
  readonly right: Vector3;
  readonly up: Vector3;
  readonly tanX: number;
  readonly tanY: number;
}

export function computeFittedPerspectiveDistance(
  bounds: Box3,
  target: Vector3,
  direction: Vector3,
  fovDeg: number,
  aspect: number,
  padding = 1.06,
  minDistance = 1,
): PerspectiveDistanceFit {
  const right = new Vector3()
    .crossVectors(new Vector3(0, 1, 0), direction)
    .normalize();
  const up = new Vector3().crossVectors(direction, right).normalize();
  const tanY = Math.tan((fovDeg * Math.PI) / 360);
  const tanX = tanY * Math.max(aspect, 0.1);
  let distance = minDistance;
  for (const coordX of [bounds.min.x, bounds.max.x])
    for (const coordY of [bounds.min.y, bounds.max.y])
      for (const coordZ of [bounds.min.z, bounds.max.z]) {
        const corner = new Vector3(coordX, coordY, coordZ).sub(target);
        distance = Math.max(
          distance,
          corner.dot(direction) +
            Math.max(
              Math.abs(corner.dot(right)) / tanX,
              Math.abs(corner.dot(up)) / tanY,
            ) *
              padding,
        );
      }
  return { distance, right, up, tanX, tanY };
}

export function cameraPoseFor(
  entities: readonly SimulationDisplayEntity[],
  selectedId: string | null,
  view: SimulationCameraView,
  aspect: number,
  layout: RoomLayout = starterRoom.layout,
  liveTwins: readonly SimulationDisplayEntity[] = [],
  selectedSource: SimulationEntitySource | null = null,
) {
  const allEntities =
    liveTwins.length > 0 ? [...entities, ...liveTwins] : entities;
  const selected =
    view === "focus" && selectedId !== null
      ? selectedSource === "live-twin"
        ? liveTwins.find((twin) => twin.id === selectedId)
        : selectedSource === "simulation"
          ? entities.find((entity) => entity.id === selectedId)
          : allEntities.find((entity) => entity.id === selectedId)
      : undefined;

  const roomPreset =
    selected || view === "focus"
      ? null
      : resolveRoomCameraPreset(layout, view, DEFAULT_CAMERA_FOV_DEG);
  if (roomPreset) {
    const target = new Vector3(...roomPreset.target);
    const position = new Vector3(...roomPreset.position);
    const distance = Math.max(0.1, position.distanceTo(target));
    const { fov } = roomPreset;
    const near = Math.max(0.01, distance / 1000);
    const far = distance * 8 + 50;
    const viewMatrix = new Matrix4()
      .lookAt(position, target, new Vector3(0, 1, 0))
      .setPosition(position)
      .invert();
    assertWorkstationRenderable([
      ...target.toArray(),
      ...position.toArray(),
      ...viewMatrix.elements,
      near,
      far,
      distance,
      fov,
    ]);
    return { target, position, near, far, distance, fov };
  }

  const worktopY =
    layout.benches.length > 0
      ? computeBenchSurfaceY(layout) + 0.3
      : cameraBoundsFor(allEntities, layout).getCenter(new Vector3()).y;

  let bounds: Box3;
  let target: Vector3;
  let direction: Vector3;

  if (selected) {
    target = focusTargetFor(selected);
    bounds = new Box3(
      new Vector3(...selected.position).add(new Vector3(-0.28, 0, -0.28)),
      new Vector3(...selected.position).add(new Vector3(0.28, 0.6, 0.28)),
    );
    direction = new Vector3(0.85, 0.5, 1.4).normalize();
  } else if (view === "workbench") {
    bounds = computeWorkbenchBounds(allEntities, layout);
    target = bounds.getCenter(new Vector3());
    direction = new Vector3(0.45, 0.56, 1.32).normalize();
  } else if (view === "front") {
    bounds = cameraBoundsFor(allEntities, layout);
    target = bounds.getCenter(new Vector3());
    target.y = worktopY;
    direction = new Vector3(0, 0.25, 1).normalize();
  } else if (view === "top") {
    bounds = cameraBoundsFor(allEntities, layout);
    target = bounds.getCenter(new Vector3());
    direction = new Vector3(0, 1, 0.001).normalize();
  } else {
    bounds = cameraBoundsFor(allEntities, layout);
    target = bounds.getCenter(new Vector3());
    target.y = worktopY;
    direction = new Vector3(0.92, 0.48, 1.38).normalize();
  }

  const { distance } = computeFittedPerspectiveDistance(
    bounds,
    target,
    direction,
    DEFAULT_CAMERA_FOV_DEG,
    aspect,
    1.06,
    1,
  );
  const position = target.clone().addScaledVector(direction, distance);
  const near = Math.max(0.01, distance / 1000);
  const far = distance * 8 + 50;
  const viewMatrix = new Matrix4()
    .lookAt(position, target, new Vector3(0, 1, 0))
    .setPosition(position)
    .invert();
  assertWorkstationRenderable([
    ...target.toArray(),
    ...position.toArray(),
    ...viewMatrix.elements,
    near,
    far,
    distance,
  ]);
  return { target, position, near, far, distance, fov: DEFAULT_CAMERA_FOV_DEG };
}

export function stirAngularSpeed(
  entity: SimulationDisplayEntity,
  available: boolean,
  reducedMotion: boolean,
): number {
  if (
    entity.kind !== "stirrer" ||
    !available ||
    !entity.online ||
    !entity.running ||
    reducedMotion ||
    entity.speed === null ||
    entity.speed <= 0
  )
    return 0;
  return Math.min(entity.speed, 1200) / 120;
}
