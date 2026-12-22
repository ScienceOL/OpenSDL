import type { OsdlDevice } from "../contract";
import { LAIYU_AXIS_PATTERN, SOPA_PIPETTE_PATTERN } from "./liveLabModels";

export interface HardwareTwinTelemetry {
  online: boolean;
  running: boolean;
  statusText: string;
  jointsRad?: number[];
  gripperRatio?: number;
  axisMm?: { x?: number; y?: number; z?: number };
  pipetteVolumeUl?: number;
  temperatureC?: number;
  drawerOpen?: number;
  panDeg?: number;
  tiltDeg?: number;
}

type AxisName = "x" | "y" | "z";

const AXES: readonly AxisName[] = ["x", "y", "z"];
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MAX_RADIAN_HEURISTIC = Math.PI * 2 + 0.05;
const DEFAULT_GRIPPER_STROKE_MM = 50;
const RUNNING_STATUS_PATTERN =
  /running|moving|busy|active|aspirat|dispens|heating|cooling|cycling|homing|working/i;

const JOINT_RAD_KEYS = [
  "joints_rad",
  "joint_angles_rad",
  "joint_positions_rad",
  "q_rad",
] as const;
const JOINT_DEG_KEYS = [
  "joints_deg",
  "joint_angles_deg",
  "joint_degrees",
] as const;
const JOINT_AMBIGUOUS_KEYS = [
  "joints",
  "joint_angles",
  "joint_positions",
  "actual_q",
  "q",
] as const;
const FLAT_JOINT_RAD_KEYS = [
  "joint_1_rad",
  "joint_2_rad",
  "joint_3_rad",
  "joint_4_rad",
  "joint_5_rad",
  "joint_6_rad",
] as const;
const GRIPPER_RATIO_KEYS = [
  "gripper_ratio",
  "gripper_open_ratio",
  "gripper_open",
] as const;
const GRIPPER_WIDTH_KEYS = [
  "gripper_width",
  "gripper_width_mm",
  "jaw_gap_mm",
] as const;
const DRAWER_KEYS = [
  "drawer_open",
  "tray_open",
  "lid_open",
  "drawer_position",
  "tray_position",
  "door_open",
] as const;
const TEMPERATURE_KEYS = [
  "block_temperature",
  "block_temp",
  "temperature_c",
  "temp_c",
  "temperature",
  "current_temperature",
  "lid_temperature",
] as const;
const PIPETTE_UL_KEYS = [
  "pipette_volume_ul",
  "volume_ul",
  "current_volume_ul",
  "aspirated_ul",
  "aspirated_volume_ul",
] as const;
const SINGLE_AXIS_MM_KEYS = [
  "position_mm",
  "pos_mm",
  "current_mm",
  "axis_mm",
] as const;
const AXIS_CONTAINER_KEYS = [
  "axis_mm",
  "position_mm",
  "gantry_mm",
  "head_mm",
] as const;
const DIRECT_AXIS_KEYS: Readonly<Record<AxisName, readonly string[]>> = {
  x: ["x_mm", "axis_x_mm", "head_x", "x", "sc9300_left_x_mm"],
  y: ["y_mm", "axis_y_mm", "head_y", "y", "sc9300_left_y_mm"],
  z: ["z_mm", "axis_z_mm", "head_z", "z", "sc9300_left_z_mm"],
};
const STATUS_TEXT_KEYS = ["status", "state", "phase", "mode"] as const;
const PAN_DEG_KEYS = ["pan_deg", "ptz_pan_deg", "pan", "ptz_pan"] as const;
const PAN_RAD_KEYS = ["pan_rad"] as const;
const TILT_DEG_KEYS = ["tilt_deg", "ptz_tilt_deg", "tilt", "ptz_tilt"] as const;
const TILT_RAD_KEYS = ["tilt_rad"] as const;
const DEGREE_UNITS = new Set(["deg", "degree", "degrees"]);
const RADIAN_UNITS = new Set(["rad", "radian", "radians"]);
const OPEN_WORDS = new Set(["open", "ejected", "opened"]);
const CLOSED_WORDS = new Set(["closed", "retracted"]);
const HALF_WORDS = new Set(["half", "partial"]);
const RUNNING_BOOL_KEYS = ["running", "moving", "busy", "is_running"] as const;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readProperties(device: OsdlDevice): Record<string, unknown> {
  const properties = device.last_status?.properties;
  return isRecord(properties) ? properties : {};
}

export function clampValue(
  value: number,
  minValue: number,
  maxValue: number,
): number {
  return Math.max(minValue, Math.min(maxValue, value));
}

export function readFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function readFirstNumber(
  record: Record<string, unknown>,
  keys: readonly string[],
): number | undefined {
  for (const key of keys) {
    const numeric = readFiniteNumber(record[key]);
    if (numeric !== undefined) return numeric;
  }
  return undefined;
}

function readFirstMapped<Value>(
  record: Record<string, unknown>,
  keys: readonly string[],
  mapper: (rawValue: unknown) => Value | undefined,
): Value | undefined {
  for (const key of keys) {
    const mapped = mapper(record[key]);
    if (mapped !== undefined) return mapped;
  }
  return undefined;
}

function parseNumericArray(candidate: unknown): number[] | undefined {
  if (Array.isArray(candidate)) {
    const parsed: number[] = [];
    for (const item of candidate) {
      const numeric = readFiniteNumber(item);
      if (numeric === undefined) return undefined;
      parsed.push(numeric);
    }
    return parsed.length > 0 ? parsed : undefined;
  }
  if (isRecord(candidate)) {
    const parsed: number[] = [];
    for (let jointIndex = 1; jointIndex <= 6; jointIndex += 1) {
      const numeric = readFirstNumber(candidate, [
        `j${jointIndex}`,
        `J${jointIndex}`,
        `joint${jointIndex}`,
        `joint_${jointIndex}`,
      ]);
      if (numeric === undefined) break;
      parsed.push(numeric);
    }
    return parsed.length > 0 ? parsed : undefined;
  }
  return undefined;
}

function clampJointAngles(angles: readonly number[], scale: number): number[] {
  return angles.map((angle) =>
    clampValue(angle * scale, -Math.PI * 2, Math.PI * 2),
  );
}

function parseFlatJointRad(
  properties: Record<string, unknown>,
): number[] | undefined {
  const parsed: number[] = [];
  for (const key of FLAT_JOINT_RAD_KEYS) {
    const numeric = readFiniteNumber(properties[key]);
    if (numeric === undefined) break;
    parsed.push(numeric);
  }
  return parsed.length > 0 ? clampJointAngles(parsed, 1) : undefined;
}

function parseJointsRad(
  properties: Record<string, unknown>,
): number[] | undefined {
  const radValues = readFirstMapped(
    properties,
    JOINT_RAD_KEYS,
    parseNumericArray,
  );
  if (radValues) return clampJointAngles(radValues, 1);
  const degValues = readFirstMapped(
    properties,
    JOINT_DEG_KEYS,
    parseNumericArray,
  );
  if (degValues) return clampJointAngles(degValues, DEG_TO_RAD);
  const ambiguousValues = readFirstMapped(
    properties,
    JOINT_AMBIGUOUS_KEYS,
    parseNumericArray,
  );
  if (!ambiguousValues) return parseFlatJointRad(properties);
  const declaredUnit = String(
    properties.joint_unit ?? properties.angle_unit ?? properties.unit ?? "",
  )
    .trim()
    .toLowerCase();
  const maxAbs = Math.max(...ambiguousValues.map((angle) => Math.abs(angle)));
  const treatAsDegrees =
    DEGREE_UNITS.has(declaredUnit) ||
    (!RADIAN_UNITS.has(declaredUnit) && maxAbs > MAX_RADIAN_HEURISTIC);
  return clampJointAngles(ambiguousValues, treatAsDegrees ? DEG_TO_RAD : 1);
}

function normalizeUnitRatio(rawValue: unknown): number | undefined {
  if (typeof rawValue === "boolean") return rawValue ? 1 : 0;
  const numeric = readFiniteNumber(rawValue);
  if (numeric === undefined) return undefined;
  if (numeric > 1 && numeric <= 100) return clampValue(numeric / 100, 0, 1);
  return clampValue(numeric, 0, 1);
}

function parseRatioOrBoolean(rawValue: unknown): number | undefined {
  if (typeof rawValue === "string") {
    const normalized = rawValue.trim().toLowerCase();
    if (OPEN_WORDS.has(normalized)) return 1;
    if (CLOSED_WORDS.has(normalized)) return 0;
    if (HALF_WORDS.has(normalized)) return 0.5;
  }
  return normalizeUnitRatio(rawValue);
}

function parseGripperRatio(
  properties: Record<string, unknown>,
): number | undefined {
  const maxStrokeMm =
    readFirstNumber(properties, ["gripper_max_mm", "jaw_max_mm"]) ??
    DEFAULT_GRIPPER_STROKE_MM;
  const ratioValue = readFirstMapped(
    properties,
    GRIPPER_RATIO_KEYS,
    normalizeUnitRatio,
  );
  if (ratioValue !== undefined) return ratioValue;

  const positionValue = readFiniteNumber(properties.gripper_position);
  if (positionValue !== undefined) {
    if (positionValue >= 0 && positionValue <= 1) return positionValue;
    if (positionValue > 1 && positionValue <= 100) {
      return clampValue(positionValue / 100, 0, 1);
    }
    if (positionValue > 100 && positionValue <= 1000) {
      return clampValue(positionValue / 1000, 0, 1);
    }
    return clampValue(positionValue / Math.max(1, maxStrokeMm), 0, 1);
  }

  const widthValue = readFirstNumber(properties, GRIPPER_WIDTH_KEYS);
  return widthValue !== undefined
    ? clampValue(widthValue / Math.max(1, maxStrokeMm), 0, 1)
    : undefined;
}

function parsePipetteVolumeUl(
  properties: Record<string, unknown>,
): number | undefined {
  const directVolume = readFirstNumber(properties, PIPETTE_UL_KEYS);
  if (directVolume !== undefined) return Math.max(0, directVolume);
  const genericVolume = readFirstNumber(properties, [
    "volume",
    "current_volume",
  ]);
  if (genericVolume === undefined) return undefined;
  const unit = String(properties.unit ?? properties.volume_unit ?? "")
    .trim()
    .toLowerCase();
  return Math.max(0, unit === "ml" ? genericVolume * 1000 : genericVolume);
}

function readSingleAxisMm(
  properties: Record<string, unknown>,
): number | undefined {
  const directMm = readFirstNumber(properties, SINGLE_AXIS_MM_KEYS);
  if (directMm !== undefined) return clampValue(directMm, -500, 500);
  const rawPosition = readFirstNumber(properties, [
    "position",
    "current_position",
    "pos",
  ]);
  if (rawPosition === undefined) return undefined;
  const stepsPerMm = readFiniteNumber(properties.steps_per_mm);
  if (stepsPerMm !== undefined && stepsPerMm > 0) {
    return clampValue(rawPosition / stepsPerMm, -500, 500);
  }
  return Math.abs(rawPosition) <= 600 ? rawPosition : undefined;
}

export function readAxisMm(
  properties: Record<string, unknown>,
  singleAxisHint?: AxisName,
): { x?: number; y?: number; z?: number } | undefined {
  const axis: { x?: number; y?: number; z?: number } = {};

  for (const containerKey of AXIS_CONTAINER_KEYS) {
    const container = properties[containerKey];
    if (isRecord(container)) {
      for (const axisName of AXES) {
        const numeric = readFirstNumber(container, [
          axisName,
          axisName.toUpperCase(),
        ]);
        if (numeric !== undefined)
          axis[axisName] = clampValue(numeric, -500, 500);
      }
    } else if (Array.isArray(container) && container.length >= 3) {
      AXES.forEach((axisName, axisIndex) => {
        const numeric = readFiniteNumber(container[axisIndex]);
        if (numeric !== undefined)
          axis[axisName] = clampValue(numeric, -500, 500);
      });
    }
  }

  for (const axisName of AXES) {
    if (axis[axisName] === undefined) {
      const direct = readFirstNumber(properties, DIRECT_AXIS_KEYS[axisName]);
      if (direct !== undefined) axis[axisName] = clampValue(direct, -500, 500);
    }
  }

  if (singleAxisHint && axis[singleAxisHint] === undefined) {
    const singleAxisValue = readSingleAxisMm(properties);
    if (singleAxisValue !== undefined) axis[singleAxisHint] = singleAxisValue;
  }

  return axis.x !== undefined || axis.y !== undefined || axis.z !== undefined
    ? axis
    : undefined;
}

export function readAngleDeg(
  sources: readonly (Record<string, unknown> | undefined)[],
  degKeys: readonly string[],
  radKeys: readonly string[],
  minDeg: number,
  maxDeg: number,
): number | undefined {
  for (const source of sources) {
    if (!source) continue;
    const directDeg = readFirstNumber(source, degKeys);
    if (directDeg !== undefined) return clampValue(directDeg, minDeg, maxDeg);
  }
  for (const source of sources) {
    if (!source) continue;
    const directRad = readFirstNumber(source, radKeys);
    if (directRad !== undefined) {
      return clampValue(directRad * RAD_TO_DEG, minDeg, maxDeg);
    }
  }
  return undefined;
}

function readTrimmedString(raw: unknown): string | undefined {
  return typeof raw === "string" && raw.trim().length > 0
    ? raw.trim()
    : undefined;
}

function isDeviceRunning(
  device: OsdlDevice,
  properties: Record<string, unknown>,
): boolean {
  if (!device.online) return false;
  if (RUNNING_BOOL_KEYS.some((key) => properties[key] === true)) return true;
  const statusCandidate =
    readFirstMapped(
      properties,
      ["status", "state", "phase"],
      readTrimmedString,
    ) ?? "";
  return RUNNING_STATUS_PATTERN.test(statusCandidate);
}

function extractStatusText(
  device: OsdlDevice,
  properties: Record<string, unknown>,
  running: boolean,
): string {
  const explicit = readFirstMapped(
    properties,
    STATUS_TEXT_KEYS,
    readTrimmedString,
  );
  if (explicit) return explicit;
  if (!device.online) return "Offline";
  return running ? "Running" : "Idle";
}

export function extractDeviceTelemetry(
  device: OsdlDevice,
): HardwareTwinTelemetry {
  const properties = readProperties(device);
  const running = isDeviceRunning(device, properties);
  const statusText = extractStatusText(device, properties, running);
  const axisMatch = LAIYU_AXIS_PATTERN.exec(device.device_type.trim());
  const singleAxisHint = axisMatch
    ? (axisMatch[1].toLowerCase() as AxisName)
    : undefined;
  const nestedPtz = isRecord(properties.ptz) ? properties.ptz : undefined;
  const angleSources = nestedPtz ? [properties, nestedPtz] : [properties];

  const telemetry: HardwareTwinTelemetry = {
    online: device.online,
    running,
    statusText,
  };
  const optionalFields: Partial<HardwareTwinTelemetry> = {
    jointsRad: parseJointsRad(properties),
    gripperRatio: parseGripperRatio(properties),
    axisMm: readAxisMm(properties, singleAxisHint),
    pipetteVolumeUl: parsePipetteVolumeUl(properties),
    temperatureC: readFirstNumber(properties, TEMPERATURE_KEYS),
    drawerOpen: readFirstMapped(properties, DRAWER_KEYS, parseRatioOrBoolean),
    panDeg: readAngleDeg(angleSources, PAN_DEG_KEYS, PAN_RAD_KEYS, -180, 180),
    tiltDeg: readAngleDeg(angleSources, TILT_DEG_KEYS, TILT_RAD_KEYS, -90, 90),
  };
  for (const [fieldKey, fieldValue] of Object.entries(optionalFields)) {
    if (fieldValue !== undefined) {
      Reflect.set(telemetry, fieldKey, fieldValue);
    }
  }

  return telemetry;
}

export function mergeTelemetry(
  members: readonly OsdlDevice[],
): HardwareTwinTelemetry {
  const combinedAxis: { x?: number; y?: number; z?: number } = {};
  let pipetteVolumeUl: number | undefined;
  let onlineCount = 0;
  let anyRunning = false;
  let preferredStatus: string | undefined;

  for (const member of members) {
    const memberTelemetry = extractDeviceTelemetry(member);
    if (memberTelemetry.online) onlineCount += 1;
    if (memberTelemetry.running) anyRunning = true;
    if (memberTelemetry.axisMm) {
      for (const axisName of AXES) {
        const axisValue = memberTelemetry.axisMm[axisName];
        if (axisValue !== undefined) combinedAxis[axisName] = axisValue;
      }
    }
    if (memberTelemetry.pipetteVolumeUl !== undefined) {
      pipetteVolumeUl = memberTelemetry.pipetteVolumeUl;
    }
    if (
      SOPA_PIPETTE_PATTERN.test(member.device_type.trim()) &&
      memberTelemetry.statusText !== "Idle" &&
      memberTelemetry.statusText !== "Offline"
    ) {
      preferredStatus = memberTelemetry.statusText;
    }
  }

  const online = onlineCount > 0;
  const statusText = !online
    ? "Offline"
    : anyRunning
      ? (preferredStatus ?? "Running")
      : onlineCount < members.length
        ? `${onlineCount}/${members.length} online`
        : (preferredStatus ?? "Idle");

  const telemetry: HardwareTwinTelemetry = {
    online,
    running: anyRunning,
    statusText,
  };
  if (AXES.some((axisName) => combinedAxis[axisName] !== undefined)) {
    telemetry.axisMm = combinedAxis;
  }
  if (pipetteVolumeUl !== undefined) {
    telemetry.pipetteVolumeUl = pipetteVolumeUl;
  }
  return telemetry;
}
