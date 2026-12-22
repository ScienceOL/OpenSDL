import studio516 from "../../assets/laboratory/studio-516/room.json";
import starter from "../../assets/laboratory/starter/room.json";
import type { HubAssetVersion } from "../types/hub";
type Point = [number, number, number];
export type RoomTopology = "cutaway" | "enclosed";
export type RoomLightingMode = "studio" | "baked-ibl" | "scene-lights";
export interface CutawayGroup {
  node: string;
  normal: Point;
}
export interface RoomCameraPreset {
  position: Point;
  target: Point;
  fov?: number;
}
export interface ResolvedRoomCameraPreset {
  readonly position: Point;
  readonly target: Point;
  readonly fov: number;
}
export interface BenchDescriptor {
  id: string;
  center: Point;
  size: [number, number];
  surfaceY: number;
}
export interface RoomLayout {
  benches: BenchDescriptor[];
  floorY: number;
  bounds: { min: Point; max: Point };
  exposureStops: number;
  environmentBufferView: number;
  topology?: RoomTopology;
  lightingMode?: RoomLightingMode;
  cutawayGroups?: readonly CutawayGroup[];
  cameraPresets?: Readonly<Record<string, RoomCameraPreset>>;
}
export interface ResolvedEnvironment {
  ref: string;
  digest: string;
  manifestDigest?: string;
  url?: string;
  layout: RoomLayout;
}
export const studio516Room = {
  ...studio516,
  layout: studio516.layout as RoomLayout,
} satisfies ResolvedEnvironment;
export const starterRoom = {
  ...starter,
  layout: starter.layout as RoomLayout,
  url: "laboratory/starter/room.glb",
} satisfies ResolvedEnvironment;
export const defaultRoom: ResolvedEnvironment = studio516Room;
export const builtinRooms: readonly ResolvedEnvironment[] = [
  studio516Room,
  starterRoom,
];

function isFinitePoint(value: unknown): value is Point {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
}

export function resolveRoomCameraPreset(
  layout: RoomLayout,
  presetName: string,
  fallbackFov: number,
): ResolvedRoomCameraPreset | null {
  const candidate = layout.cameraPresets?.[presetName];
  if (
    !candidate ||
    !isFinitePoint(candidate.position) ||
    !isFinitePoint(candidate.target)
  ) {
    return null;
  }
  const fov =
    typeof candidate.fov === "number" &&
    Number.isFinite(candidate.fov) &&
    candidate.fov > 5 &&
    candidate.fov < 120
      ? candidate.fov
      : fallbackFov;
  return {
    position: candidate.position,
    target: candidate.target,
    fov,
  };
}

export function usesEmbeddedRoomLighting(layout: RoomLayout): boolean {
  const lightingMode = layout.lightingMode ?? "studio";
  return lightingMode === "baked-ibl" || lightingMode === "scene-lights";
}

const COPLANAR_SURFACE_TOLERANCE_M = 0.02;

function mergeCoplanarBenchGroup(
  benches: readonly BenchDescriptor[],
): BenchDescriptor {
  if (benches.length === 1) {
    const single = benches[0];
    return {
      id: single.id,
      center: [single.center[0], single.center[1], single.center[2]],
      size: [single.size[0], single.size[1]],
      surfaceY: single.surfaceY,
    };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const bench of benches) {
    minX = Math.min(minX, bench.center[0] - bench.size[0] / 2);
    maxX = Math.max(maxX, bench.center[0] + bench.size[0] / 2);
    minZ = Math.min(minZ, bench.center[2] - bench.size[1] / 2);
    maxZ = Math.max(maxZ, bench.center[2] + bench.size[1] / 2);
  }
  const surfaceY = benches[0].surfaceY;
  return {
    id: benches.map((bench) => bench.id).join("+"),
    center: [(minX + maxX) / 2, surfaceY, (minZ + maxZ) / 2],
    size: [maxX - minX, maxZ - minZ],
    surfaceY,
  };
}

function computePrimaryBench(layout: RoomLayout): BenchDescriptor {
  const surfaceGroups: {
    surfaceY: number;
    benches: BenchDescriptor[];
    totalArea: number;
  }[] = [];
  for (const bench of layout.benches) {
    const area = bench.size[0] * bench.size[1];
    const existing = surfaceGroups.find(
      (group) =>
        Math.abs(group.surfaceY - bench.surfaceY) <=
        COPLANAR_SURFACE_TOLERANCE_M,
    );
    if (existing) {
      existing.benches.push(bench);
      existing.totalArea += area;
    } else {
      surfaceGroups.push({
        surfaceY: bench.surfaceY,
        benches: [bench],
        totalArea: area,
      });
    }
  }
  let primaryGroup = surfaceGroups[0];
  for (let index = 1; index < surfaceGroups.length; index += 1) {
    if (surfaceGroups[index].totalArea > primaryGroup.totalArea) {
      primaryGroup = surfaceGroups[index];
    }
  }
  return mergeCoplanarBenchGroup(primaryGroup.benches);
}

export const STUDIO_516_BREADBOARD_HEIGHT_M = 0.014;
export const STUDIO_516_WORKBENCH: BenchDescriptor = computePrimaryBench(
  studio516Room.layout,
);

export function selectPrimaryBench(
  layout?: RoomLayout | null,
): BenchDescriptor {
  if (
    !layout ||
    !Array.isArray(layout.benches) ||
    layout.benches.length === 0
  ) {
    return STUDIO_516_WORKBENCH;
  }
  return computePrimaryBench(layout);
}

export function resolveBuiltinRoom(ref?: string): ResolvedEnvironment | null {
  if (!ref) return null;
  return builtinRooms.find((room) => room.ref === ref) ?? null;
}
function extractRegistryHost(pullReference?: string): string | null {
  if (!pullReference) return null;
  const withoutDigest = pullReference.split("@")[0];
  if (!withoutDigest) return null;
  const segments = withoutDigest.split("/");
  if (segments.length < 3) return null;
  const host = segments[0];
  if (!host) return null;
  if (host.includes(".") || host.includes(":") || host === "localhost") {
    return host;
  }
  return null;
}
export function environmentReference(asset: HubAssetVersion) {
  const bare = `${asset.namespace}/${asset.name}:${asset.version}@${asset.manifest_digest}`;
  const host = extractRegistryHost(asset.pull_reference);
  return host ? `${host}/${bare}` : bare;
}

export interface ParsedOciAssetReference {
  readonly registry?: string;
  readonly namespace: string;
  readonly name: string;
  readonly version?: string;
  readonly digest?: string;
}

export function parseOciAssetReference(
  reference?: string | null,
): ParsedOciAssetReference | null {
  const trimmed = reference?.trim();
  if (!trimmed) return null;
  const atIndex = trimmed.indexOf("@");
  const withoutDigest = atIndex >= 0 ? trimmed.slice(0, atIndex) : trimmed;
  const digest =
    atIndex >= 0 ? trimmed.slice(atIndex + 1) || undefined : undefined;
  const segments = withoutDigest.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  const rawNameAndTag = segments[segments.length - 1];
  const namespace = segments[segments.length - 2];
  const colonIndex = rawNameAndTag.indexOf(":");
  const name =
    colonIndex >= 0 ? rawNameAndTag.slice(0, colonIndex) : rawNameAndTag;
  const version =
    colonIndex >= 0
      ? rawNameAndTag.slice(colonIndex + 1) || undefined
      : undefined;
  if (!namespace || !name) return null;
  const registry = extractRegistryHost(trimmed) ?? undefined;
  return {
    registry,
    namespace,
    name,
    version,
    digest,
  };
}

export function resolveRoomTemplateLabel(
  roomRef: string | undefined,
  translate: (key: string, options?: Record<string, unknown>) => string,
): string {
  const normalized = roomRef?.trim() || studio516Room.ref;
  const parsed = parseOciAssetReference(normalized);
  const slug =
    parsed?.name ||
    normalized.split("@")[0]?.split(":")[0]?.split("/").pop() ||
    "studio-516";
  return translate(`capsule.simulation.builder.rooms.${slug}`, {
    defaultValue: slug,
  });
}
