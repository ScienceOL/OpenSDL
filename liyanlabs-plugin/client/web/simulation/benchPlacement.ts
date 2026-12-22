import { Plane, Raycaster, Vector2, Vector3, type Camera } from "three";
import { INSTRUMENT_SLOT_SIZE } from "../../shared/core/simulationWorkstation";
import type { SceneVector } from "../../shared/hooks/useSimulationEnvironment";

import type { RoomLayout } from "../../shared/core/environmentAsset";

export class BenchPointer {
  readonly ray = new Raycaster();
  private readonly plane = new Plane(new Vector3(0, 1, 0), 0);
  private readonly mouse = new Vector2();
  private readonly point = new Vector3();
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
  ) {}
  project(event: Pick<PointerEvent, "clientX" | "clientY">) {
    const rect = this.canvas.getBoundingClientRect();
    this.mouse.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    );
    this.ray.setFromCamera(this.mouse, this.camera);
  }
  atHeight(y: number) {
    this.plane.constant = -y;
    return this.ray.ray.intersectPlane(this.plane, this.point);
  }
  placement(
    event: Pick<PointerEvent, "clientX" | "clientY">,
    room: RoomLayout,
    peers: SceneVector[],
    offset?: Vector3,
  ): SceneVector | null {
    this.project(event);
    const dx = offset?.x ?? 0,
      dz = offset?.z ?? 0;
    let nearest = Infinity;
    let hit: SceneVector | null = null;
    for (const bench of room.benches) {
      const point = this.atHeight(bench.surfaceY);
      if (!point) continue;
      const distance = this.ray.ray.origin.distanceToSquared(point);
      if (distance >= nearest) continue;
      const position = placeOnBench(bench, point.x + dx, point.z + dz, peers);
      if (position) {
        nearest = distance;
        hit = position;
      }
    }
    if (hit) return hit;
    const floor = this.atHeight(room.floorY);
    if (!floor) return null;
    const x = floor.x + dx,
      z = floor.z + dz;
    const { min, max } = room.bounds;
    if (
      x < min[0] ||
      x > max[0] ||
      z < min[2] ||
      z > max[2] ||
      benchPlacement(room, x, z, [])
    )
      return null;
    return [
      snapAxis(x, min[0], max[0], peers, 0),
      room.floorY,
      snapAxis(z, min[2], max[2], peers, 2),
    ];
  }
}
const tolerance = 0.1;
function snapAxis(
  value: number,
  left: number,
  right: number,
  peers: SceneVector[],
  axis: 0 | 2,
) {
  const min = left + INSTRUMENT_SLOT_SIZE / 2,
    max = right - INSTRUMENT_SLOT_SIZE / 2;
  const clamped = Math.max(min, Math.min(max, value));
  let result = clamped,
    distance = tolerance;
  for (const guide of [
    min,
    (left + right) / 2,
    max,
    ...peers.map((p) => p[axis]),
  ]) {
    const delta = Math.abs(guide - clamped);
    if (guide >= min && guide <= max && delta < distance) {
      result = guide;
      distance = delta;
    }
  }
  return result;
}
export function benchPlacement(
  room: RoomLayout,
  x: number,
  z: number,
  peers: SceneVector[],
) {
  for (const bench of room.benches) {
    const point = placeOnBench(bench, x, z, peers);
    if (point) return point;
  }
  return null;
}

function placeOnBench(
  bench: RoomLayout["benches"][number],
  x: number,
  z: number,
  peers: SceneVector[],
): SceneVector | null {
  const [cx, , cz] = bench.center;
  if (
    Math.abs(x - cx) > bench.size[0] / 2 + tolerance ||
    Math.abs(z - cz) > bench.size[1] / 2 + tolerance
  )
    return null;
  return [
    snapAxis(x, cx - bench.size[0] / 2, cx + bench.size[0] / 2, peers, 0),
    bench.surfaceY,
    snapAxis(z, cz - bench.size[1] / 2, cz + bench.size[1] / 2, peers, 2),
  ];
}
