import type { OsdlDevice } from "../contract";
import {
  selectPrimaryBench,
  STUDIO_516_WORKBENCH,
  type BenchDescriptor,
  type RoomLayout,
} from "./environmentAsset";
import {
  extractScopePrefix,
  extractWorkerId,
  laboratoryShortId,
  stripLaboratoryScopePrefix,
} from "./laboratoryDevices";
import {
  HARDWARE_MODEL_PRIORITY,
  HARDWARE_MODEL_SPECS,
  HARDWARE_MODEL_SPEC_BY_ID,
  LAIYU_AXIS_PATTERN,
  resolveHubModelHint,
  resolveModelIdForDevice,
  SOPA_PIPETTE_PATTERN,
  type HardwareModelId,
  type HubModelHint,
} from "./liveLabModels";
import {
  clampValue,
  extractDeviceTelemetry,
  mergeTelemetry,
  readFirstNumber,
  readProperties,
  type HardwareTwinTelemetry,
} from "./liveLabTelemetry";
import type { SimulationSceneEntity } from "./simulationSceneDisplay";
import {
  extractDeviceAssetDigests,
  ROLE_KINDS,
  type SimulationEntityKind,
} from "./simulationWorld";

export interface LiveTwinPoseOverride {
  position: [number, number, number];
  rotation: [number, number, number];
}

export type LiveTwinPoseOverrides = Record<string, LiveTwinPoseOverride>;

export interface LiveTwinSceneEntity extends SimulationSceneEntity {
  source: "live-twin";
  hardwareModelId: HardwareModelId;
  liveDeviceIds: string[];
  deviceType: string;
  workerId?: string;
  telemetry: HardwareTwinTelemetry;
  hubModelHint?: HubModelHint;
}

interface PlacedCandidate {
  id: string;
  label: string;
  kind: SimulationEntityKind;
  hardwareModelId: HardwareModelId;
  liveDeviceIds: string[];
  deviceType: string;
  workerId?: string;
  telemetry: HardwareTwinTelemetry;
  hubModelHint?: HubModelHint;
  targetTemperature: number | null;
  speed: number | null;
  valveOpen: boolean | null;
  asset: { identity: string; digest: string } | null;
  sortKey: string;
}

const STUDIO_516_MIN_WIDTH_M = 4.8;
const STUDIO_516_MIN_DEPTH_M = 1.35;
const STUDIO_516_MIN_CLEARANCE_M = 0.55;
const BENCH_EDGE_MARGIN_M = 0.14;
const TARGET_TEMP_KEYS = [
  "target_temperature",
  "setpoint_temperature",
  "setpoint",
] as const;
const SPEED_KEYS = ["speed", "rpm"] as const;

const CANONICAL_SLOT_POSITIONS: readonly (readonly [number, number])[] =
  HARDWARE_MODEL_SPECS.flatMap((spec) =>
    spec.slots.map((slot) => slot.position),
  );

function compareNaturalStrings(leftText: string, rightText: string): number {
  return leftText.localeCompare(rightText, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function isFiniteVec3(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
}

export function isValidPoseOverride(
  value: unknown,
): value is LiveTwinPoseOverride {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return (
    isFiniteVec3(Reflect.get(value, "position")) &&
    isFiniteVec3(Reflect.get(value, "rotation"))
  );
}

function mapSimulationKind(
  device: OsdlDevice,
  hardwareModelId: HardwareModelId,
): SimulationEntityKind {
  if (hardwareModelId === "jlm-qpcr") return "heater";
  const role = device.role?.toLowerCase() ?? "";
  if (role === "drain_valve") return "valve";
  return ROLE_KINDS.get(role) ?? "generic";
}

interface FusionGroupDescriptor {
  key: string;
  scopePrefix: string;
  busPrefix: string;
}

function extractFusionGroupKey(
  device: OsdlDevice,
): FusionGroupDescriptor | null {
  const normalizedType = device.device_type.trim().toLowerCase();
  if (
    !LAIYU_AXIS_PATTERN.test(normalizedType) &&
    !SOPA_PIPETTE_PATTERN.test(normalizedType)
  ) {
    return null;
  }
  const scopePrefix = extractScopePrefix(device.device_id);
  const rawId = stripLaboratoryScopePrefix(device.device_id);
  const segments = rawId.split(":");
  const busPrefix = segments.length > 1 ? segments.slice(0, -1).join(":") : "";
  return {
    key: `${scopePrefix}\u0000${busPrefix}`,
    scopePrefix,
    busPrefix,
  };
}

function buildFusedLaiyuCandidate(
  scopePrefix: string,
  busPrefix: string,
  members: readonly OsdlDevice[],
  allDeviceIds: ReadonlySet<string>,
): PlacedCandidate {
  const sortedMembers = [...members].sort((leftDevice, rightDevice) =>
    compareNaturalStrings(leftDevice.device_id, rightDevice.device_id),
  );
  const liveDeviceIds = sortedMembers.map((member) => member.device_id);
  const fusedId =
    sortedMembers.length === 1
      ? sortedMembers[0].device_id
      : busPrefix.length > 0
        ? `${scopePrefix}${busPrefix}:laiyu-xyz-pipette`
        : `${scopePrefix}laiyu-xyz-pipette`;
  const firstMember = sortedMembers[0];
  const label =
    sortedMembers.length > 1
      ? "LaiYu XYZ Pipette Station"
      : firstMember.description.split("\n")[0]?.trim() ||
        laboratoryShortId(firstMember.device_id);

  return {
    id: fusedId,
    label,
    kind: "generic",
    hardwareModelId: "laiyu-xyz-pipette",
    liveDeviceIds,
    deviceType:
      sortedMembers.length > 1
        ? "laiyu_xyz.pipette_workstation"
        : firstMember.device_type,
    workerId: extractWorkerId(firstMember.device_id, allDeviceIds),
    telemetry: mergeTelemetry(sortedMembers),
    hubModelHint: resolveHubModelHint(sortedMembers, "laiyu-xyz-pipette"),
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    asset:
      sortedMembers
        .map((member) => extractDeviceAssetDigests(readProperties(member)))
        .find((item) => item !== null) ?? null,
    sortKey: fusedId,
  };
}

function buildSingleDeviceCandidate(
  device: OsdlDevice,
  allDeviceIds: ReadonlySet<string>,
): PlacedCandidate {
  const hardwareModelId = resolveModelIdForDevice(device);
  const properties = readProperties(device);
  const label =
    device.description.split("\n")[0]?.trim() ||
    laboratoryShortId(device.device_id);

  return {
    id: device.device_id,
    label,
    kind: mapSimulationKind(device, hardwareModelId),
    hardwareModelId,
    liveDeviceIds: [device.device_id],
    deviceType: device.device_type,
    workerId: extractWorkerId(device.device_id, allDeviceIds),
    telemetry: extractDeviceTelemetry(device),
    hubModelHint: resolveHubModelHint([device], hardwareModelId),
    targetTemperature: readFirstNumber(properties, TARGET_TEMP_KEYS) ?? null,
    speed: readFirstNumber(properties, SPEED_KEYS) ?? null,
    valveOpen:
      properties.state === "open"
        ? true
        : properties.state === "closed"
          ? false
          : null,
    asset: extractDeviceAssetDigests(properties),
    sortKey: device.device_id,
  };
}

function isStudio516SizedBench(bench: BenchDescriptor): boolean {
  return (
    bench.size[0] >= STUDIO_516_MIN_WIDTH_M &&
    bench.size[1] >= STUDIO_516_MIN_DEPTH_M
  );
}

function studioCoordsFitBench(bench: BenchDescriptor): boolean {
  const minX = bench.center[0] - bench.size[0] / 2 + BENCH_EDGE_MARGIN_M;
  const maxX = bench.center[0] + bench.size[0] / 2 - BENCH_EDGE_MARGIN_M;
  const minZ = bench.center[2] - bench.size[1] / 2 + BENCH_EDGE_MARGIN_M;
  const maxZ = bench.center[2] + bench.size[1] / 2 - BENCH_EDGE_MARGIN_M;
  return CANONICAL_SLOT_POSITIONS.every(
    ([pointX, pointZ]) =>
      pointX >= minX && pointX <= maxX && pointZ >= minZ && pointZ <= maxZ,
  );
}

function projectBenchCoordinate(
  canonicalX: number,
  canonicalZ: number,
  bench: BenchDescriptor,
): [number, number] {
  if (isStudio516SizedBench(bench)) {
    if (studioCoordsFitBench(bench)) {
      return [canonicalX, canonicalZ];
    }
    return [
      canonicalX + (bench.center[0] - STUDIO_516_WORKBENCH.center[0]),
      canonicalZ + (bench.center[2] - STUDIO_516_WORKBENCH.center[2]),
    ];
  }
  const normalizedX =
    (canonicalX - STUDIO_516_WORKBENCH.center[0]) /
    (STUDIO_516_WORKBENCH.size[0] / 2);
  const normalizedZ =
    (canonicalZ - STUDIO_516_WORKBENCH.center[2]) /
    (STUDIO_516_WORKBENCH.size[1] / 2);
  const usableHalfX = Math.max(0.08, bench.size[0] / 2 - 0.12);
  const usableHalfZ = Math.max(0.08, bench.size[1] / 2 - 0.12);
  return [
    bench.center[0] + clampValue(normalizedX, -1, 1) * usableHalfX,
    bench.center[2] + clampValue(normalizedZ, -1, 1) * usableHalfZ,
  ];
}

function hasHorizontalClearance(
  targetX: number,
  targetZ: number,
  occupiedPoints: readonly [number, number][],
  minDistance: number,
): boolean {
  return occupiedPoints.every(
    ([occupiedX, occupiedZ]) =>
      Math.hypot(targetX - occupiedX, targetZ - occupiedZ) >= minDistance,
  );
}

function allocateOpenBenchSlot(
  bench: BenchDescriptor,
  occupiedPoints: readonly [number, number][],
  preferRear: boolean,
): [number, number] {
  const studioSized = isStudio516SizedBench(bench);
  const minClearance = studioSized
    ? STUDIO_516_MIN_CLEARANCE_M
    : Math.min(
        STUDIO_516_MIN_CLEARANCE_M,
        Math.max(0.18, bench.size[0] * 0.28),
      );
  const marginX = studioSized ? 0.34 : Math.min(0.14, bench.size[0] * 0.16);
  const marginZ = studioSized ? 0.3 : Math.min(0.14, bench.size[1] * 0.16);
  const minX = bench.center[0] - bench.size[0] / 2 + marginX;
  const maxX = bench.center[0] + bench.size[0] / 2 - marginX;
  const minZ = bench.center[2] - bench.size[1] / 2 + marginZ;
  const maxZ = bench.center[2] + bench.size[1] / 2 - marginZ;

  const frontZ = studioSized && studioCoordsFitBench(bench) ? -0.34 : maxZ;
  const rearZ = studioSized && studioCoordsFitBench(bench) ? -1.12 : minZ;
  const midZ = (frontZ + rearZ) / 2;
  const rowOrder = preferRear ? [rearZ, frontZ, midZ] : [frontZ, rearZ, midZ];
  const stepX = Math.max(minClearance + 0.05, 0.22);

  for (const rowZ of rowOrder) {
    for (let cursorX = minX; cursorX <= maxX + 0.001; cursorX += stepX) {
      const clampedX = Math.min(cursorX, maxX);
      if (
        hasHorizontalClearance(clampedX, rowZ, occupiedPoints, minClearance)
      ) {
        return [Number(clampedX.toFixed(4)), Number(rowZ.toFixed(4))];
      }
    }
  }

  for (let spillIndex = 0; spillIndex < 128; spillIndex += 1) {
    const column = spillIndex % 8;
    const row = Math.floor(spillIndex / 8);
    const spillX = minX + column * (minClearance + 0.08);
    const spillZ = maxZ + 0.65 + row * (minClearance + 0.08);
    if (hasHorizontalClearance(spillX, spillZ, occupiedPoints, minClearance)) {
      return [Number(spillX.toFixed(4)), Number(spillZ.toFixed(4))];
    }
  }
  return [bench.center[0], bench.center[2]];
}

function resolveOverride(
  candidate: PlacedCandidate,
  overrides?: LiveTwinPoseOverrides,
): LiveTwinPoseOverride | undefined {
  if (!overrides) return undefined;
  const direct = overrides[candidate.id];
  if (direct && isValidPoseOverride(direct)) return direct;
  for (const deviceId of candidate.liveDeviceIds) {
    const byMember = overrides[deviceId];
    if (byMember && isValidPoseOverride(byMember)) return byMember;
  }
  return undefined;
}

export function buildLiveLabTwinEntities(
  devices: readonly OsdlDevice[],
  layout?: RoomLayout | null,
  overrides?: LiveTwinPoseOverrides,
): LiveTwinSceneEntity[] {
  const bench = selectPrimaryBench(layout);
  const studioSized = isStudio516SizedBench(bench);
  const allDeviceIds = new Set(
    devices.map((device) => stripLaboratoryScopePrefix(device.device_id)),
  );
  const fusionGroups = new Map<
    string,
    { scopePrefix: string; busPrefix: string; members: OsdlDevice[] }
  >();
  const standaloneDevices: OsdlDevice[] = [];

  for (const device of devices) {
    const fusionGroup = extractFusionGroupKey(device);
    if (fusionGroup !== null) {
      const existing = fusionGroups.get(fusionGroup.key);
      if (existing) existing.members.push(device);
      else
        fusionGroups.set(fusionGroup.key, {
          scopePrefix: fusionGroup.scopePrefix,
          busPrefix: fusionGroup.busPrefix,
          members: [device],
        });
    } else {
      standaloneDevices.push(device);
    }
  }

  const rawCandidates: PlacedCandidate[] = [
    ...Array.from(
      fusionGroups.values(),
      ({ scopePrefix, busPrefix, members }) =>
        buildFusedLaiyuCandidate(scopePrefix, busPrefix, members, allDeviceIds),
    ),
    ...standaloneDevices.map((device) =>
      buildSingleDeviceCandidate(device, allDeviceIds),
    ),
  ];
  const seenCandidateIds = new Set<string>();
  const candidates = rawCandidates.filter((candidate) => {
    if (seenCandidateIds.has(candidate.id)) return false;
    seenCandidateIds.add(candidate.id);
    return true;
  });

  candidates.sort((leftCandidate, rightCandidate) => {
    const leftPriority =
      HARDWARE_MODEL_PRIORITY.get(leftCandidate.hardwareModelId) ?? 999;
    const rightPriority =
      HARDWARE_MODEL_PRIORITY.get(rightCandidate.hardwareModelId) ?? 999;
    if (leftPriority !== rightPriority) return leftPriority - rightPriority;
    return compareNaturalStrings(leftCandidate.sortKey, rightCandidate.sortKey);
  });

  const consumedSlots = new Map<HardwareModelId, number>();
  const occupiedPoints: [number, number][] = [];

  return candidates.map((candidate) => {
    const poseOverride = resolveOverride(candidate, overrides);
    let position: [number, number, number];
    let rotation: [number, number, number];

    if (poseOverride) {
      position = [
        poseOverride.position[0],
        poseOverride.position[1],
        poseOverride.position[2],
      ];
      rotation = [
        poseOverride.rotation[0],
        poseOverride.rotation[1],
        poseOverride.rotation[2],
      ];
    } else {
      const spec = HARDWARE_MODEL_SPEC_BY_ID.get(candidate.hardwareModelId);
      const slotIndex = consumedSlots.get(candidate.hardwareModelId) ?? 0;
      const canonicalSlot = spec?.slots[slotIndex];
      if (canonicalSlot) {
        consumedSlots.set(candidate.hardwareModelId, slotIndex + 1);
        const [placedX, placedZ] = projectBenchCoordinate(
          canonicalSlot.position[0],
          canonicalSlot.position[1],
          bench,
        );
        const elevationOffset =
          studioSized && canonicalSlot.elevationOffset
            ? canonicalSlot.elevationOffset
            : 0;
        position = [placedX, bench.surfaceY + elevationOffset, placedZ];
        rotation = [0, canonicalSlot.rotationY, 0];
      } else {
        const [slotX, slotZ] = allocateOpenBenchSlot(
          bench,
          occupiedPoints,
          Boolean(spec?.preferRearOverflow),
        );
        position = [slotX, bench.surfaceY, slotZ];
        rotation = [0, 0, 0];
      }
    }

    occupiedPoints.push([position[0], position[2]]);

    return {
      id: candidate.id,
      label: candidate.label,
      kind: candidate.kind,
      position,
      rotation,
      parent: null,
      online: candidate.telemetry.online,
      running: candidate.telemetry.running,
      temperature: candidate.telemetry.temperatureC ?? null,
      targetTemperature: candidate.targetTemperature,
      speed: candidate.speed,
      valveOpen: candidate.valveOpen,
      conditions: [],
      modelState: null,
      transition: null,
      asset: candidate.asset,
      source: "live-twin",
      hardwareModelId: candidate.hardwareModelId,
      liveDeviceIds: candidate.liveDeviceIds,
      deviceType: candidate.deviceType,
      telemetry: candidate.telemetry,
      ...(candidate.workerId !== undefined
        ? { workerId: candidate.workerId }
        : {}),
      ...(candidate.hubModelHint !== undefined
        ? { hubModelHint: candidate.hubModelHint }
        : {}),
    };
  });
}
