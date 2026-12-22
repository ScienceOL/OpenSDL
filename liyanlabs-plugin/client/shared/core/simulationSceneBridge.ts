import {
  parseModelState,
  type ModelAction,
} from "@opensdl/instrument-model/contract";
import Ajv from "ajv";
import { HARDWARE_MODEL_IDS } from "./liveLabModels";
import type { LiveTwinSceneEntity } from "./liveLabPlacement";
import type { SimulationEntitySource } from "./simulationSelection";
import type {
  SimulationSceneEntity,
  SimulationCameraView,
} from "./simulationSceneDisplay";

import {
  SIMULATION_CAMERA_VIEWS,
  SIMULATION_SCENE_MAX_ENTITIES,
} from "./simulationSceneDisplay";
export { SIMULATION_SCENE_MAX_ENTITIES } from "./simulationSceneDisplay";
export const SIMULATION_SCENE_VERSION = 4;
const MAX_FRAME_LENGTH = 131072;
const MAX_LABEL_LENGTH = 2048;
const MAX_DEVICE_TYPE_LENGTH = 512;
const MAX_STATUS_TEXT_LENGTH = 512;
const MAX_LIVE_DEVICE_IDS = 64;
export type SimulationSceneLanguage = "en" | "zh" | "ja";
export interface SimulationSceneSnapshot {
  version: typeof SIMULATION_SCENE_VERSION;
  type: "snapshot";
  frameId: string;
  entities: SimulationSceneEntity[];
  liveTwins?: LiveTwinSceneEntity[];
  selectedId: string | null;
  selectedSource?: SimulationEntitySource | null;
  available: boolean;
  language: SimulationSceneLanguage;
  dark: boolean;
  reducedMotion: boolean;
  view: SimulationCameraView;
  viewRevision: number;
  showGrid: boolean;
  room?: import("./environmentAsset").ResolvedEnvironment;
  placementRevision?: number;
}
export type SimulationSceneError =
  | "render-failed"
  | "context-lost"
  | "invalid-snapshot";
export type SimulationSceneEvent = {
  version: typeof SIMULATION_SCENE_VERSION;
  frameId: string;
} & (
  | {
      type: "catalog-drop";
      drag: number;
      position: [number, number, number] | null;
    }
  | {
      type: "move";
      deviceId: string;
      position: [number, number, number];
      revision: number;
    }
  | { type: "ready" }
  | { type: "select"; deviceId: string; source?: SimulationEntitySource }
  | { type: "model-action"; deviceId: string; command: ModelAction }
  | { type: "error"; code: SimulationSceneError }
);
const ajv = new Ajv();
const identity = { type: "string", minLength: 1, maxLength: 512 };
const nullableNumber = { type: ["number", "null"] };
const revisionNumber = {
  type: "integer",
  minimum: 0,
  maximum: Number.MAX_SAFE_INTEGER,
};
export type CatalogPointer = {
  drag: number;
  x: number;
  y: number;
} & (
  | { phase: "start"; asset: { manifest: string; digest: string; url: string } }
  | { phase: "move" | "end" | "cancel" }
);
function closed(
  properties: Record<string, unknown>,
  optional: Record<string, unknown> = {},
) {
  return {
    type: "object",
    properties: { ...properties, ...optional },
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
const sceneEntityRequiredFields = {
  id: identity,
  label: { type: "string", maxLength: 2048 },
  kind: { enum: ["heater", "stirrer", "valve", "probe", "generic"] },
  position: {
    type: "array",
    minItems: 3,
    maxItems: 3,
    items: { type: "number" },
  },
  rotation: {
    type: "array",
    minItems: 3,
    maxItems: 3,
    items: { type: "number" },
  },
  parent: { type: ["string", "null"] },
  online: { type: "boolean" },
  running: { type: ["boolean", "null"] },
  temperature: nullableNumber,
  targetTemperature: nullableNumber,
  speed: nullableNumber,
  valveOpen: { type: ["boolean", "null"] },
  transition: {
    anyOf: [
      { type: "null" },
      {
        type: "object",
        propertyNames: { pattern: "^[a-zA-Z0-9_.-]{1,128}$" },
        maxProperties: 256,
        additionalProperties: {
          anyOf: [
            closed({ kind: { const: "instant" } }),
            closed({
              kind: { const: "linear" },
              duration_s: { type: "number", exclusiveMinimum: 0 },
            }),
            closed({
              kind: { const: "continuous" },
              speed_per_s: { type: "number" },
              stop_at: nullableNumber,
            }),
          ],
        },
      },
    ],
  },
  conditions: { type: "array", items: identity },
  modelState: { anyOf: [{ type: "null" }, { type: "object" }] },
  asset: {
    anyOf: [
      { type: "null" },
      closed({
        identity,
        digest: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" },
      }),
    ],
  },
};
const liveTwinTelemetrySchema = closed(
  {
    online: { type: "boolean" },
    running: { type: "boolean" },
    statusText: { type: "string", maxLength: 512 },
  },
  {
    jointsRad: { type: "array", maxItems: 16, items: { type: "number" } },
    gripperRatio: { type: "number" },
    axisMm: closed(
      {},
      { x: { type: "number" }, y: { type: "number" }, z: { type: "number" } },
    ),
    pipetteVolumeUl: { type: "number" },
    temperatureC: { type: "number" },
    drawerOpen: { type: "number" },
    panDeg: { type: "number" },
    tiltDeg: { type: "number" },
  },
);
const liveTwinItemSchema = closed(
  {
    ...sceneEntityRequiredFields,
    source: { const: "live-twin" },
    hardwareModelId: { enum: [...HARDWARE_MODEL_IDS] },
    liveDeviceIds: {
      type: "array",
      minItems: 1,
      maxItems: 64,
      items: identity,
    },
    deviceType: { type: "string", maxLength: 512 },
    telemetry: liveTwinTelemetrySchema,
  },
  {
    workerId: identity,
    hubModelHint: closed(
      { namespace: identity, name: identity },
      { version: identity },
    ),
  },
);
const validateLiveTwin = ajv.compile<LiveTwinSceneEntity>(liveTwinItemSchema);
const validateSnapshot = ajv.compile<SimulationSceneSnapshot>({
  ...closed(
    {
      version: { const: SIMULATION_SCENE_VERSION },
      type: { const: "snapshot" },
      frameId: identity,
      entities: {
        type: "array",
        maxItems: SIMULATION_SCENE_MAX_ENTITIES,
        items: closed(sceneEntityRequiredFields),
      },
      selectedId: { type: ["string", "null"], minLength: 1, maxLength: 512 },
      available: { type: "boolean" },
      language: { enum: ["en", "zh", "ja"] },
      dark: { type: "boolean" },
      reducedMotion: { type: "boolean" },
      view: { enum: [...SIMULATION_CAMERA_VIEWS] },
      viewRevision: revisionNumber,
      showGrid: { type: "boolean" },
    },
    {
      selectedSource: { enum: ["simulation", "live-twin", null] },
      liveTwins: {
        type: "array",
        maxItems: SIMULATION_SCENE_MAX_ENTITIES,
        items: liveTwinItemSchema,
      },
      room: closed(
        {
          ref: identity,
          digest: identity,
          layout: { type: "object" },
        },
        { url: identity },
      ),
      placementRevision: revisionNumber,
    },
  ),
});
const commandSchema = closed({
  action: { type: "string", pattern: "^[a-zA-Z0-9_.-]{1,128}$" },
  params: {
    type: "object",
    maxProperties: 16,
    propertyNames: { pattern: "^[a-zA-Z0-9_.-]{1,128}$" },
    additionalProperties: {
      anyOf: [
        { type: "number" },
        { type: "boolean" },
        { type: "string", maxLength: 511 },
      ],
    },
  },
});
const validateEvent = ajv.compile<SimulationSceneEvent>({
  anyOf: [
    closed({
      version: { const: SIMULATION_SCENE_VERSION },
      frameId: identity,
      type: { const: "catalog-drop" },
      drag: { type: "integer", minimum: 1 },
      position: {
        anyOf: [
          { type: "null" },
          {
            type: "array",
            minItems: 3,
            maxItems: 3,
            items: { type: "number" },
          },
        ],
      },
    }),
    closed({
      version: { const: SIMULATION_SCENE_VERSION },
      frameId: identity,
      type: { const: "move" },
      deviceId: identity,
      revision: revisionNumber,
      position: {
        type: "array",
        minItems: 3,
        maxItems: 3,
        items: { type: "number" },
      },
    }),
    closed({
      version: { const: SIMULATION_SCENE_VERSION },
      frameId: identity,
      type: { const: "model-action" },
      deviceId: identity,
      command: commandSchema,
    }),
    closed({
      version: { const: SIMULATION_SCENE_VERSION },
      frameId: identity,
      type: { const: "ready" },
    }),
    closed(
      {
        version: { const: SIMULATION_SCENE_VERSION },
        frameId: identity,
        type: { const: "select" },
        deviceId: identity,
      },
      {
        source: { enum: ["simulation", "live-twin"] },
      },
    ),
    closed({
      version: { const: SIMULATION_SCENE_VERSION },
      frameId: identity,
      type: { const: "error" },
      code: { enum: ["render-failed", "context-lost", "invalid-snapshot"] },
    }),
  ],
});
const pointerFields = {
  version: { const: SIMULATION_SCENE_VERSION },
  frameId: identity,
  type: { const: "catalog-pointer" },
  drag: { type: "integer", minimum: 1 },
  x: { type: "number" },
  y: { type: "number" },
};
const digestField = { type: "string", pattern: "^sha256:[0-9a-f]{64}$" };
export const validCatalogPointer = ajv.compile<
  CatalogPointer & { frameId: string }
>({
  anyOf: [
    closed({
      ...pointerFields,
      phase: { const: "start" },
      asset: closed({
        manifest: digestField,
        digest: digestField,
        url: { type: "string", pattern: "^https?://", maxLength: 4096 },
      }),
    }),
    closed({ ...pointerFields, phase: { enum: ["move", "end", "cancel"] } }),
  ],
});

export function matchesSelectionSource(
  source: SimulationEntitySource | null | undefined,
  hasSimulationEntity: boolean,
  hasLiveTwin: boolean,
): boolean {
  if (source === "simulation") return hasSimulationEntity;
  if (source === "live-twin") return hasLiveTwin;
  return hasSimulationEntity || hasLiveTwin;
}
function validSnapshot(value: unknown): value is SimulationSceneSnapshot {
  if (!validateSnapshot(value)) return false;
  const liveTwins = value.liveTwins ?? [];
  const entityIds = new Set<string>();
  for (const entity of value.entities) {
    if (entityIds.has(entity.id)) return false;
    entityIds.add(entity.id);
  }
  const twinIds = new Set<string>();
  for (const twin of liveTwins) {
    if (twinIds.has(twin.id)) return false;
    twinIds.add(twin.id);
  }
  if (value.selectedId === null) {
    if (value.selectedSource !== undefined && value.selectedSource !== null) {
      return false;
    }
  } else if (
    !matchesSelectionSource(
      value.selectedSource,
      entityIds.has(value.selectedId),
      twinIds.has(value.selectedId),
    )
  ) {
    return false;
  }
  return (
    value.entities.every(
      (entity) =>
        entity.modelState === null ||
        parseModelState(entity.modelState) !== null,
    ) &&
    liveTwins.every(
      (twin) =>
        twin.modelState === null || parseModelState(twin.modelState) !== null,
    )
  );
}
function parseFrame(text: string): unknown {
  if (typeof text !== "string" || text.length > MAX_FRAME_LENGTH) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
export function parseSimulationSceneSnapshot(
  text: string,
): SimulationSceneSnapshot | null {
  const value = parseFrame(text);
  return validSnapshot(value) ? value : null;
}
export function serializeSimulationSceneSnapshot(
  value: SimulationSceneSnapshot,
): string | null {
  if (!validSnapshot(value)) return null;
  const text = JSON.stringify(value);
  return text.length <= MAX_FRAME_LENGTH ? text : null;
}
function sanitizeBoundedLiveTwin(
  twin: LiveTwinSceneEntity,
): LiveTwinSceneEntity | null {
  const label =
    typeof twin.label === "string" && twin.label.length > MAX_LABEL_LENGTH
      ? twin.label.slice(0, MAX_LABEL_LENGTH)
      : twin.label;
  const deviceType =
    typeof twin.deviceType === "string" &&
    twin.deviceType.length > MAX_DEVICE_TYPE_LENGTH
      ? twin.deviceType.slice(0, MAX_DEVICE_TYPE_LENGTH)
      : twin.deviceType;
  const liveDeviceIds =
    Array.isArray(twin.liveDeviceIds) &&
    twin.liveDeviceIds.length > MAX_LIVE_DEVICE_IDS
      ? twin.liveDeviceIds.slice(0, MAX_LIVE_DEVICE_IDS)
      : twin.liveDeviceIds;
  const telemetry =
    twin.telemetry &&
    typeof twin.telemetry.statusText === "string" &&
    twin.telemetry.statusText.length > MAX_STATUS_TEXT_LENGTH
      ? {
          ...twin.telemetry,
          statusText: twin.telemetry.statusText.slice(
            0,
            MAX_STATUS_TEXT_LENGTH,
          ),
        }
      : twin.telemetry;
  const candidate =
    label === twin.label &&
    deviceType === twin.deviceType &&
    liveDeviceIds === twin.liveDeviceIds &&
    telemetry === twin.telemetry
      ? twin
      : { ...twin, label, deviceType, liveDeviceIds, telemetry };
  if (!validateLiveTwin(candidate)) {
    return null;
  }
  if (
    candidate.modelState !== null &&
    parseModelState(candidate.modelState) === null
  ) {
    return null;
  }
  return candidate;
}
function normalizeBoundedLiveTwins(
  liveTwins: readonly LiveTwinSceneEntity[],
  selectedId: string | null,
  selectedSource: SimulationEntitySource | null | undefined,
  entities: readonly SimulationSceneEntity[],
): LiveTwinSceneEntity[] {
  const seenIds = new Set<string>();
  const uniqueTwins: LiveTwinSceneEntity[] = [];
  for (const twin of liveTwins) {
    const sanitized = sanitizeBoundedLiveTwin(twin);
    if (!sanitized || seenIds.has(sanitized.id)) continue;
    seenIds.add(sanitized.id);
    uniqueTwins.push(sanitized);
  }
  if (uniqueTwins.length <= SIMULATION_SCENE_MAX_ENTITIES) {
    return uniqueTwins;
  }
  const cappedTwins = uniqueTwins.slice(0, SIMULATION_SCENE_MAX_ENTITIES);
  const shouldPreserveSelectedTwin =
    selectedId !== null &&
    (selectedSource === "live-twin" ||
      ((selectedSource === undefined || selectedSource === null) &&
        !entities.some((entity) => entity.id === selectedId)));
  if (
    shouldPreserveSelectedTwin &&
    !cappedTwins.some((twin) => twin.id === selectedId)
  ) {
    const selectedTwin = uniqueTwins.find((twin) => twin.id === selectedId);
    if (selectedTwin) {
      cappedTwins[SIMULATION_SCENE_MAX_ENTITIES - 1] = selectedTwin;
    }
  }
  return cappedTwins;
}
function withBoundedLiveTwins(
  snapshot: SimulationSceneSnapshot,
  liveTwins: LiveTwinSceneEntity[],
): SimulationSceneSnapshot {
  const hasEntity =
    snapshot.selectedId !== null &&
    snapshot.entities.some((entity) => entity.id === snapshot.selectedId);
  const hasTwin =
    snapshot.selectedId !== null &&
    liveTwins.some((twin) => twin.id === snapshot.selectedId);
  const keepSelected =
    snapshot.selectedId === null
      ? true
      : matchesSelectionSource(snapshot.selectedSource, hasEntity, hasTwin);
  const selectedId = keepSelected ? snapshot.selectedId : null;
  const selectedSourcePatch =
    snapshot.selectedSource !== undefined
      ? { selectedSource: keepSelected ? snapshot.selectedSource : null }
      : {};
  if (liveTwins.length === 0) {
    const { liveTwins: _omitted, ...withoutLiveTwins } = snapshot;
    return { ...withoutLiveTwins, selectedId, ...selectedSourcePatch };
  }
  return { ...snapshot, liveTwins, selectedId, ...selectedSourcePatch };
}
export function serializeBoundedSimulationSceneSnapshot(
  value: SimulationSceneSnapshot,
): string | null {
  if (!value.liveTwins || value.liveTwins.length === 0) {
    return serializeSimulationSceneSnapshot(value);
  }
  const boundedTwins = normalizeBoundedLiveTwins(
    value.liveTwins,
    value.selectedId,
    value.selectedSource,
    value.entities,
  );
  const fullAttempt = serializeSimulationSceneSnapshot(
    withBoundedLiveTwins(value, boundedTwins),
  );
  if (fullAttempt !== null) {
    return fullAttempt;
  }
  const baseSerialized = serializeSimulationSceneSnapshot(
    withBoundedLiveTwins(value, []),
  );
  if (baseSerialized === null) {
    return null;
  }
  let low = 1;
  let high = boundedTwins.length - 1;
  let bestSerialized = baseSerialized;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const attempt = serializeSimulationSceneSnapshot(
      withBoundedLiveTwins(value, boundedTwins.slice(0, mid)),
    );
    if (attempt !== null) {
      bestSerialized = attempt;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return bestSerialized;
}
export function parseSimulationSceneEvent(
  text: string,
): SimulationSceneEvent | null {
  const value = parseFrame(text);
  return validateEvent(value) ? value : null;
}
