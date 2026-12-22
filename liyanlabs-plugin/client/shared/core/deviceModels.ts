import type { OsdlDevice, OsdlWorkerOs } from "../contract";

export type DeviceModelFormat = "glb" | "gltf" | "usd";

export const DEFAULT_HUB_REGISTRY = "hub.liyanlabs.com";

export interface DeviceModelRef {
  readonly namespace: string;
  readonly name: string;
  readonly version: string;
  readonly format: DeviceModelFormat;
  readonly registry?: string;
  readonly manifestDigest?: string;
  readonly previewDigest?: string;
}

const BUNDLED_OPENSDL_MODEL_VERSIONS: ReadonlyMap<
  string,
  ReadonlySet<string>
> = new Map([
  ["elite-es66-robot", new Set(["1.0.0"])],
  ["prcxi-sc9300-workstation", new Set(["1.0.0"])],
  ["onvif-ptz-camera", new Set(["1.0.0"])],
  ["orbbec-gemini-335", new Set(["1.0.0"])],
  ["xyz-linear-stage", new Set(["1.0.0"])],
  ["thermal-cycler", new Set(["1.0.0", "1.1.0"])],
  ["pipette", new Set(["1.0.2", "1.1.0"])],
  ["syringe-pump", new Set(["1.0.2", "1.1.0"])],
  ["heated-stirrer", new Set(["1.0.2", "1.1.0"])],
]);

const FORBIDDEN_MODEL_PART_CHARS = /[\s/\\?#%]/;
const MAX_MODEL_REGISTRY_LENGTH = 253;
const MODEL_REGISTRY_PATTERN =
  /^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)(?::([1-9][0-9]{0,4}))?$/;
const SHA256_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

function isModelPart(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    value !== "." &&
    !value.includes("..") &&
    !FORBIDDEN_MODEL_PART_CHARS.test(value) &&
    !hasControlChar(value)
  );
}

function isModelFormat(value: unknown): value is DeviceModelFormat {
  return value === "glb" || value === "gltf" || value === "usd";
}

export function normalizeRegistryHost(registry: string): string | undefined {
  if (registry.length === 0 || registry.length > MAX_MODEL_REGISTRY_LENGTH) {
    return undefined;
  }
  const match = MODEL_REGISTRY_PATTERN.exec(registry);
  if (!match) return undefined;
  const host = match[1].toLowerCase();
  const rawPort = match[2];
  if (rawPort === undefined) return host;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined;
  return port === 443 ? host : `${host}:${port}`;
}

function parseOptionalRegistry(
  properties: Record<string, unknown>,
): { valid: true; value?: string } | { valid: false } {
  const value = properties.model_registry;
  if (value === undefined) return { valid: true, value: undefined };
  if (typeof value !== "string") return { valid: false };
  const normalized = normalizeRegistryHost(value);
  return normalized ? { valid: true, value: normalized } : { valid: false };
}

function parseOptionalDigest(
  properties: Record<string, unknown>,
  key: string,
): { valid: true; value?: string } | { valid: false } {
  const value = properties[key];
  if (value === undefined) return { valid: true, value: undefined };
  return typeof value === "string" && SHA256_DIGEST_PATTERN.test(value)
    ? { valid: true, value }
    : { valid: false };
}

function parseAssetRecord(
  candidate: unknown,
  fallbackFormat: DeviceModelFormat | undefined,
  properties: Record<string, unknown>,
): DeviceModelRef | undefined {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
    return undefined;
  const record = candidate as Record<string, unknown>;
  if (
    !isModelPart(record.namespace) ||
    !isModelPart(record.name) ||
    !isModelPart(record.version)
  )
    return undefined;
  const format = isModelFormat(record.format)
    ? record.format
    : record.format === undefined
      ? fallbackFormat
      : undefined;
  if (!format) return undefined;
  const registry = parseOptionalRegistry(properties);
  const manifestDigest = parseOptionalDigest(
    properties,
    "model_manifest_digest",
  );
  const previewDigest = parseOptionalDigest(properties, "model_preview_digest");
  if (!registry.valid || !manifestDigest.valid || !previewDigest.valid)
    return undefined;
  return {
    namespace: record.namespace,
    name: record.name,
    version: record.version,
    format,
    registry: registry.value,
    manifestDigest: manifestDigest.value,
    previewDigest: previewDigest.value,
  };
}

export function resolveDeviceModelFromDevice(
  device?: OsdlDevice | null,
): DeviceModelRef | undefined {
  const properties = device?.last_status?.properties;
  if (
    typeof properties !== "object" ||
    properties === null ||
    Array.isArray(properties)
  )
    return undefined;
  return (
    parseAssetRecord(properties.model_asset, undefined, properties) ??
    parseAssetRecord(properties.simulation_asset, "usd", properties)
  );
}

export function resolveBundledDeviceModelAsset(
  model: DeviceModelRef,
): string | undefined {
  if (model.manifestDigest || model.previewDigest) return undefined;
  if (model.namespace !== "opensdl") return undefined;
  const bundledVersions = BUNDLED_OPENSDL_MODEL_VERSIONS.get(model.name);
  if (!bundledVersions || !bundledVersions.has(model.version)) return undefined;
  if (model.registry !== undefined) {
    const normalizedRegistry = normalizeRegistryHost(model.registry);
    if (normalizedRegistry !== DEFAULT_HUB_REGISTRY) return undefined;
  }
  return `models/${model.name}.png`;
}

const BUNDLED_WORKER_HOST_ASSETS: Readonly<Record<OsdlWorkerOs, string>> = {
  ubuntu: "models/worker-host-ubuntu.png",
  windows: "models/worker-host-windows.png",
  macos: "models/worker-host-macos.png",
  linux: "models/worker-host-linux.png",
};

const BUNDLED_CONTROL_PLANE_ASSET = "models/control-plane-server.png";

export function resolveBundledWorkerHostAsset(os?: OsdlWorkerOs): string {
  return os ? BUNDLED_WORKER_HOST_ASSETS[os] : BUNDLED_WORKER_HOST_ASSETS.linux;
}

export function resolveBundledControlPlaneAsset(): string {
  return BUNDLED_CONTROL_PLANE_ASSET;
}

export function bundledAssetCacheKey(assetPath: string): string {
  return JSON.stringify(["bundled", assetPath]);
}

export function deviceModelCacheKey(
  model: DeviceModelRef,
  activeHubHost?: string | null,
): string {
  const bundledPath = resolveBundledDeviceModelAsset(model);
  if (bundledPath) {
    return bundledAssetCacheKey(bundledPath);
  }
  const requestedRegistry =
    model.registry === undefined
      ? ""
      : (normalizeRegistryHost(model.registry) ?? model.registry);
  const activeHub =
    activeHubHost === undefined || activeHubHost === null
      ? ""
      : (normalizeRegistryHost(activeHubHost) ?? activeHubHost.toLowerCase());
  return JSON.stringify([
    activeHub,
    requestedRegistry,
    model.namespace,
    model.name,
    model.version,
    model.format,
    model.manifestDigest ?? "",
    model.previewDigest ?? "",
  ]);
}

export function deviceModelFormatBadge(format: DeviceModelFormat): string {
  if (format === "gltf") return "glTF";
  return format.toUpperCase();
}
