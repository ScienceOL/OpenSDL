import type { OsdlDevice } from "../contract";
import { resolveDeviceModelFromDevice } from "./deviceModels";
import { STUDIO_516_BREADBOARD_HEIGHT_M } from "./environmentAsset";

export type HardwareModelId =
  | "jlm-qpcr"
  | "elite-es66-robot"
  | "laiyu-xyz-pipette"
  | "prcxi-sc9300-workstation"
  | "orbbec-gemini-335"
  | "onvif-ptz-camera"
  | "generic-instrument";

export interface HubModelHint {
  namespace: string;
  name: string;
  version?: string;
}

export interface SlotSpec {
  readonly position: readonly [number, number];
  readonly rotationY: number;
  readonly elevationOffset?: number;
}

export interface HardwareModelSpec {
  readonly id: HardwareModelId;
  readonly assetPattern?: RegExp;
  readonly deviceTypePattern?: RegExp;
  readonly hubHint?: HubModelHint;
  readonly slots: readonly SlotSpec[];
  readonly preferRearOverflow?: boolean;
}

export const LAIYU_AXIS_PATTERN = /^stepper_motor\.laiyu_xyz\.([xyz])$/i;
export const SOPA_PIPETTE_PATTERN = /^pipette\.sopa(?:\.|$)/i;

export const HARDWARE_MODEL_SPECS: readonly HardwareModelSpec[] = [
  {
    id: "jlm-qpcr",
    assetPattern: /jlm-qpcr|qx96|thermal-cycler|qpcr/,
    deviceTypePattern: /^jialeme(?:\.|$)|qpcr|thermal[_-]cycler/,
    hubHint: {
      namespace: "opensdl",
      name: "thermal-cycler",
      version: "1.0.0",
    },
    slots: [{ position: [2.46, -0.34], rotationY: 0 }],
  },
  {
    id: "elite-es66-robot",
    assetPattern: /e[cs]66/,
    deviceTypePattern: /^elite\.e[cs]66(?:\.|$)|elite[_-]e[cs]66|\be[cs]66\b/,
    hubHint: {
      namespace: "opensdl",
      name: "elite-es66-robot",
      version: "1.0.0",
    },
    slots: [
      {
        position: [1.675, -0.33],
        rotationY: 0,
        elevationOffset: STUDIO_516_BREADBOARD_HEIGHT_M,
      },
    ],
  },
  {
    id: "laiyu-xyz-pipette",
    assetPattern: /laiyu|xyz-linear-stage|sopa|^pipette$/,
    deviceTypePattern:
      /^stepper_motor\.laiyu_xyz\.[xyz]$|^pipette\.sopa(?:\.|$)|laiyu[_-]xyz/,
    hubHint: {
      namespace: "opensdl",
      name: "xyz-linear-stage",
      version: "1.0.0",
    },
    slots: [{ position: [0.86, -0.32], rotationY: 0 }],
  },
  {
    id: "prcxi-sc9300-workstation",
    assetPattern: /prcxi-sc9300|sc9300/,
    deviceTypePattern: /^prcxi(?:\.|$)|sc9300/,
    hubHint: {
      namespace: "opensdl",
      name: "prcxi-sc9300-workstation",
      version: "1.0.0",
    },
    slots: [{ position: [0.06, -0.36], rotationY: 0 }],
  },
  {
    id: "orbbec-gemini-335",
    assetPattern: /orbbec-gemini|gemini-335|depth-camera/,
    deviceTypePattern:
      /^v4l2\.depth_camera$|depth[_-]camera|orbbec|gemini[_-]335/,
    hubHint: {
      namespace: "opensdl",
      name: "orbbec-gemini-335",
      version: "1.0.0",
    },
    slots: [{ position: [1.04, -1.06], rotationY: 0 }],
    preferRearOverflow: true,
  },
  {
    id: "onvif-ptz-camera",
    assetPattern: /onvif-ptz|ptz-camera|onvif_camera/,
    deviceTypePattern: /^onvif(?:_camera)?_ptz$|onvif|ptz[_-]camera/,
    hubHint: {
      namespace: "opensdl",
      name: "onvif-ptz-camera",
      version: "1.0.0",
    },
    slots: [
      { position: [-1.65, -1.16], rotationY: 0 },
      { position: [-0.35, -1.16], rotationY: 0 },
      { position: [2.05, -1.16], rotationY: 0 },
      { position: [-2.35, -1.16], rotationY: 0 },
    ],
    preferRearOverflow: true,
  },
  {
    id: "generic-instrument",
    slots: [],
  },
];

export const HARDWARE_MODEL_IDS: readonly HardwareModelId[] =
  HARDWARE_MODEL_SPECS.map((spec) => spec.id);

export const HARDWARE_MODEL_SPEC_BY_ID: ReadonlyMap<
  HardwareModelId,
  HardwareModelSpec
> = new Map(HARDWARE_MODEL_SPECS.map((spec) => [spec.id, spec]));

export const HARDWARE_MODEL_PRIORITY: ReadonlyMap<HardwareModelId, number> =
  new Map(HARDWARE_MODEL_SPECS.map((spec, index) => [spec.id, index]));

export function resolveHardwareModelId(
  deviceType: string,
  modelAssetName?: string,
): HardwareModelId {
  const normalizedAsset = modelAssetName?.trim().toLowerCase() ?? "";
  if (normalizedAsset) {
    const assetSpec = HARDWARE_MODEL_SPECS.find((spec) =>
      spec.assetPattern?.test(normalizedAsset),
    );
    if (assetSpec) return assetSpec.id;
  }
  const normalizedType = deviceType.trim().toLowerCase();
  if (!normalizedType) return "generic-instrument";
  const typeSpec = HARDWARE_MODEL_SPECS.find((spec) =>
    spec.deviceTypePattern?.test(normalizedType),
  );
  return typeSpec?.id ?? "generic-instrument";
}

export function resolveModelIdForDevice(device: OsdlDevice): HardwareModelId {
  const declaredAsset = resolveDeviceModelFromDevice(device);
  const direct = resolveHardwareModelId(
    device.device_type,
    declaredAsset?.name,
  );
  if (direct !== "generic-instrument") return direct;

  const lowerDescription = device.description.trim().toLowerCase();
  if (
    lowerDescription.includes("orbbec") ||
    lowerDescription.includes("gemini 335")
  ) {
    return "orbbec-gemini-335";
  }
  if (
    device.device_type.trim().toLowerCase() === "camera" ||
    device.role?.toLowerCase() === "camera"
  ) {
    return "onvif-ptz-camera";
  }
  return "generic-instrument";
}

export function resolveHubModelHint(
  devices: readonly OsdlDevice[],
  hardwareModelId: HardwareModelId,
): HubModelHint | undefined {
  for (const device of devices) {
    const declared = resolveDeviceModelFromDevice(device);
    if (declared) {
      return {
        namespace: declared.namespace,
        name: declared.name,
        version: declared.version,
      };
    }
  }
  const canonical = HARDWARE_MODEL_SPEC_BY_ID.get(hardwareModelId)?.hubHint;
  return canonical ? { ...canonical } : undefined;
}
