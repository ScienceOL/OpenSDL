import type {
  SimulationSceneEntity,
  ChannelTransition,
} from "./simulationSceneDisplay";
import { instrumentState } from "./instrumentState";
import type { OsdlDevice } from "../contract";

export type SimulationEntityKind =
  | "heater"
  | "stirrer"
  | "valve"
  | "probe"
  | "generic";
export interface SimulationEntity extends SimulationSceneEntity {
  device: OsdlDevice;
  runtime: string | null;
}

export const ROLE_KINDS: ReadonlyMap<string, SimulationEntityKind> = new Map([
  ["heater", "heater"],
  ["stirrer", "stirrer"],
  ["valve", "valve"],
  ["temperature_sensor", "probe"],
  ["probe", "probe"],
]);

function measurement(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positionFrom(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const [x, y, z] = [
    measurement(value[0]),
    measurement(value[1]),
    measurement(value[2]),
  ];
  return x !== null && y !== null && z !== null ? [x, y, z] : null;
}

// The engine addresses an instance as sim:<world>:<scene instance id>.
export function localInstrumentId(deviceId: string) {
  return deviceId.slice(deviceId.indexOf(":", 4) + 1);
}

export function extractDeviceAssetDigests(
  properties: Record<string, unknown>,
): { identity: string; digest: string } | null {
  const identity = properties.model_manifest_digest;
  const digest = properties.model_preview_digest;
  if (typeof identity !== "string" || typeof digest !== "string") return null;
  return { identity, digest };
}

function sceneAsset(device: OsdlDevice, properties: Record<string, unknown>) {
  // A device's declared clear action removes the live binding while its saved pin remains.
  if (
    properties.simulation_asset == null &&
    device.actions.some(({ name }) => name === "clear_asset")
  )
    return null;
  return extractDeviceAssetDigests(properties);
}
interface RelativePose {
  position: [number, number, number] | null;
  rotation: [number, number, number] | null;
  parent: string | null;
}

interface RigidTransform {
  m11: number;
  m12: number;
  m13: number;
  m21: number;
  m22: number;
  m23: number;
  m31: number;
  m32: number;
  m33: number;
  tx: number;
  ty: number;
  tz: number;
}

function transformFromPose(
  position: [number, number, number],
  rotation: [number, number, number],
): RigidTransform {
  const cosX = Math.cos(rotation[0]);
  const sinX = Math.sin(rotation[0]);
  const cosY = Math.cos(rotation[1]);
  const sinY = Math.sin(rotation[1]);
  const cosZ = Math.cos(rotation[2]);
  const sinZ = Math.sin(rotation[2]);
  const cosXCosZ = cosX * cosZ;
  const cosXSinZ = cosX * sinZ;
  const sinXCosZ = sinX * cosZ;
  const sinXSinZ = sinX * sinZ;
  return {
    m11: cosY * cosZ,
    m12: -cosY * sinZ,
    m13: sinY,
    m21: cosXSinZ + sinXCosZ * sinY,
    m22: cosXCosZ - sinXSinZ * sinY,
    m23: -sinX * cosY,
    m31: sinXSinZ - cosXCosZ * sinY,
    m32: sinXCosZ + cosXSinZ * sinY,
    m33: cosX * cosY,
    tx: position[0],
    ty: position[1],
    tz: position[2],
  };
}

function composeRigidTransforms(
  parent: RigidTransform,
  child: RigidTransform,
): RigidTransform {
  return {
    m11:
      parent.m11 * child.m11 + parent.m12 * child.m21 + parent.m13 * child.m31,
    m12:
      parent.m11 * child.m12 + parent.m12 * child.m22 + parent.m13 * child.m32,
    m13:
      parent.m11 * child.m13 + parent.m12 * child.m23 + parent.m13 * child.m33,
    m21:
      parent.m21 * child.m11 + parent.m22 * child.m21 + parent.m23 * child.m31,
    m22:
      parent.m21 * child.m12 + parent.m22 * child.m22 + parent.m23 * child.m32,
    m23:
      parent.m21 * child.m13 + parent.m22 * child.m23 + parent.m23 * child.m33,
    m31:
      parent.m31 * child.m11 + parent.m32 * child.m21 + parent.m33 * child.m31,
    m32:
      parent.m31 * child.m12 + parent.m32 * child.m22 + parent.m33 * child.m32,
    m33:
      parent.m31 * child.m13 + parent.m32 * child.m23 + parent.m33 * child.m33,
    tx:
      parent.m11 * child.tx +
      parent.m12 * child.ty +
      parent.m13 * child.tz +
      parent.tx,
    ty:
      parent.m21 * child.tx +
      parent.m22 * child.ty +
      parent.m23 * child.tz +
      parent.ty,
    tz:
      parent.m31 * child.tx +
      parent.m32 * child.ty +
      parent.m33 * child.tz +
      parent.tz,
  };
}

function eulerXyzFromTransform(
  transform: RigidTransform,
): [number, number, number] {
  const clampedM13 = Math.max(-1, Math.min(1, transform.m13));
  const rotY = Math.asin(clampedM13);
  if (Math.abs(transform.m13) < 0.9999999) {
    return [
      Math.atan2(-transform.m23, transform.m33),
      rotY,
      Math.atan2(-transform.m12, transform.m11),
    ];
  }
  return [Math.atan2(transform.m32, transform.m22), rotY, 0];
}

export function resolveWorldPoses(local: ReadonlyMap<string, RelativePose>) {
  const transforms = new Map<string, RigidTransform | null>();
  function worldTransform(id: string): RigidTransform | null {
    if (transforms.has(id)) return transforms.get(id)!;
    transforms.set(id, null);
    const pose = local.get(id);
    if (!pose?.position || !pose.rotation) return null;
    let transform = transformFromPose(pose.position, pose.rotation);
    if (pose.parent !== null) {
      const parent = worldTransform(pose.parent);
      if (!parent) return null;
      transform = composeRigidTransforms(parent, transform);
    }
    transforms.set(id, transform);
    return transform;
  }
  return (id: string) => {
    const transform = worldTransform(id);
    if (!transform) return null;
    return {
      position: [transform.tx, transform.ty, transform.tz] as [
        number,
        number,
        number,
      ],
      rotation: eulerXyzFromTransform(transform),
      parent: local.get(id)!.parent,
    };
  };
}

/** World transforms are composed from the scene's reported parent-relative poses. */
export function projectSimulationDevices(
  devices: OsdlDevice[],
): SimulationEntity[] {
  const local = new Map(
    devices.map((device) => {
      const properties = (device.last_status?.properties ?? {}) as Record<
        string,
        unknown
      >;
      return [device.device_id, { device, properties }];
    }),
  );
  const worldPose = resolveWorldPoses(
    new Map(
      [...local].map(([id, { properties }]) => [
        id,
        {
          position: positionFrom(properties.position),
          rotation: positionFrom(properties.rotation),
          parent:
            typeof properties.parent === "string" ? properties.parent : null,
        },
      ]),
    ),
  );
  return Array.from(local.values()).flatMap(({ device, properties }) => {
    const pose = worldPose(device.device_id);
    if (!pose) return [];
    return [
      {
        conditions: (properties.model_conditions as string[] | undefined) ?? [],
        modelState: instrumentState(properties),
        transition:
          (properties.transition as ChannelTransition | undefined) ?? null,
        asset: sceneAsset(device, properties),
        id: device.device_id,
        label: device.description || device.device_id,
        kind: ROLE_KINDS.get(device.role ?? "") ?? "generic",
        ...pose,
        online: device.online,
        running:
          typeof properties.running === "boolean" ? properties.running : null,
        runtime:
          typeof properties.simulation_engine === "string" &&
          properties.simulation_engine
            ? properties.simulation_engine
            : null,
        temperature: measurement(properties.temperature),
        targetTemperature: measurement(properties.target_temperature),
        speed: measurement(properties.speed),
        valveOpen:
          properties.state === "open"
            ? true
            : properties.state === "closed"
              ? false
              : null,
        device,
      },
    ];
  });
}
