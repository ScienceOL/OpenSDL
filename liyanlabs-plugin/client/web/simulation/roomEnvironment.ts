import {
  DataTexture,
  EquirectangularReflectionMapping,
  HalfFloatType,
  PMREMGenerator,
  RGBAFormat,
  Vector3,
  type Object3D,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";
import type {
  CutawayGroup,
  RoomLayout,
} from "../../shared/core/environmentAsset";

export const CUTAWAY_DOT_THRESHOLD = 0.15;

export interface ResolvedCutawayGroup {
  readonly nodeName: string;
  readonly objects: readonly Object3D[];
  readonly normal: Vector3;
}

export function bakeExrEnvironment(
  gl: WebGLRenderer,
  bytes: ArrayBuffer,
): WebGLRenderTarget {
  const parsed = new EXRLoader().parse(bytes);
  const sourceTexture = new DataTexture(
    parsed.data,
    parsed.width,
    parsed.height,
    parsed.format ?? RGBAFormat,
    parsed.type ?? HalfFloatType,
  );
  sourceTexture.mapping = EquirectangularReflectionMapping;
  sourceTexture.needsUpdate = true;
  const generator = new PMREMGenerator(gl);
  try {
    generator.compileEquirectangularShader();
    return generator.fromEquirectangular(sourceTexture);
  } finally {
    sourceTexture.dispose();
    generator.dispose();
  }
}

export function computeRoomCenter(layout: RoomLayout): Vector3 {
  return new Vector3(
    (layout.bounds.min[0] + layout.bounds.max[0]) * 0.5,
    (layout.bounds.min[1] + layout.bounds.max[1]) * 0.5,
    (layout.bounds.min[2] + layout.bounds.max[2]) * 0.5,
  );
}

export function resolveRoomCutawayGroups(
  root: Object3D,
  cutawayGroups?: readonly CutawayGroup[],
): ResolvedCutawayGroup[] {
  if (!cutawayGroups || cutawayGroups.length === 0) {
    return [];
  }
  const objectsByName = new Map<string, Object3D[]>();
  root.traverse((object) => {
    if (!object.name) {
      return;
    }
    const existing = objectsByName.get(object.name);
    if (existing) {
      existing.push(object);
    } else {
      objectsByName.set(object.name, [object]);
    }
  });
  const resolved: ResolvedCutawayGroup[] = [];
  for (const group of cutawayGroups) {
    const matched = objectsByName.get(group.node);
    if (!matched || matched.length === 0) {
      continue;
    }
    const normal = new Vector3(
      group.normal[0],
      group.normal[1],
      group.normal[2],
    );
    if (
      ![normal.x, normal.y, normal.z].every(Number.isFinite) ||
      normal.lengthSq() < 1e-8
    ) {
      continue;
    }
    normal.normalize();
    resolved.push({
      nodeName: group.node,
      objects: matched,
      normal,
    });
  }
  return resolved;
}

export function applyRoomCutaway(
  groups: readonly ResolvedCutawayGroup[],
  cameraPosition: Vector3,
  roomCenter: Vector3,
  scratchViewDir = new Vector3(),
): boolean {
  if (groups.length === 0) {
    return false;
  }
  scratchViewDir.subVectors(cameraPosition, roomCenter);
  if (scratchViewDir.lengthSq() < 1e-8) {
    return false;
  }
  scratchViewDir.normalize();
  let changed = false;
  for (const group of groups) {
    const shouldHide = scratchViewDir.dot(group.normal) > CUTAWAY_DOT_THRESHOLD;
    const nextVisible = !shouldHide;
    for (const object of group.objects) {
      if (object.visible !== nextVisible) {
        object.visible = nextVisible;
        changed = true;
      }
    }
  }
  return changed;
}

export function restoreRoomCutaway(
  groups: readonly ResolvedCutawayGroup[],
): void {
  for (const group of groups) {
    for (const object of group.objects) {
      object.visible = true;
    }
  }
}
