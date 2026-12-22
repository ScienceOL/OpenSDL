import type {
  OsdlCamera,
  OsdlDevice,
  OsdlWorkerOs,
  OsdlWorkerStatus,
} from "../contract";

export type LaboratoryTranslate = (
  key: string,
  options?: Record<string, unknown>,
) => string;
export type LaboratoryFilter = "all" | "instruments" | "cameras";
export type LaboratoryEntry =
  | { id: string; device: OsdlDevice; camera?: OsdlCamera }
  | { id: string; device?: undefined; camera: OsdlCamera };

export function isLaboratoryCamera(entry: LaboratoryEntry) {
  return Boolean(entry.camera) || entry.device?.role === "camera";
}

export function laboratoryDashboardSummary(
  entries: readonly LaboratoryEntry[],
  workers?: readonly OsdlWorkerStatus[],
) {
  let online = 0;
  let cameras = 0;
  for (const entry of entries) {
    if (entry.device?.online) online++;
    if (entry.camera) cameras++;
  }
  const reachable = workers?.filter(({ available }) => available).length;
  return {
    registeredDevices: entries.length,
    onlineDevices: online,
    cameraSources: cameras,
    reachableNodes: workers?.length ? `${reachable}/${workers.length}` : "—",
  };
}

export function workerOsLabel(os?: OsdlWorkerOs): string | undefined {
  switch (os) {
    case "windows":
      return "Windows";
    case "ubuntu":
      return "Ubuntu";
    case "linux":
      return "Linux";
    case "macos":
      return "macOS";
    default:
      return undefined;
  }
}

export type LaboratoryLoadLevel =
  | "unavailable"
  | "normal"
  | "warning"
  | "critical";

export function laboratoryLoadLevel(ratio?: number): LaboratoryLoadLevel {
  if (ratio === undefined || !Number.isFinite(ratio) || ratio < 0) {
    return "unavailable";
  }
  if (ratio >= 0.9) return "critical";
  if (ratio >= 0.7) return "warning";
  return "normal";
}

export interface LaboratoryWorkerLoadMetrics {
  readonly cpuRatio?: number;
  readonly memoryRatio?: number;
  readonly memoryUsedBytes?: number;
  readonly memoryTotalBytes?: number;
}

export function laboratoryWorkerLoadMetrics(
  worker?: OsdlWorkerStatus,
): LaboratoryWorkerLoadMetrics {
  if (!worker?.available) return {};
  const {
    cpu_percent: cpu,
    memory_used_bytes: used,
    memory_total_bytes: total,
  } = worker;
  const cpuRatio =
    typeof cpu === "number" && Number.isFinite(cpu) && cpu >= 0 && cpu <= 100
      ? cpu / 100
      : undefined;
  const hasMemory =
    typeof used === "number" &&
    Number.isFinite(used) &&
    used >= 0 &&
    typeof total === "number" &&
    Number.isFinite(total) &&
    total > 0 &&
    used <= total;
  return {
    cpuRatio,
    memoryRatio: hasMemory ? used / total : undefined,
    memoryUsedBytes: hasMemory ? used : undefined,
    memoryTotalBytes: hasMemory ? total : undefined,
  };
}

export function laboratoryWorkerLoadFormatter(language: string | undefined) {
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat(language, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  return (worker: OsdlWorkerStatus) => {
    const { cpuRatio, memoryRatio, memoryUsedBytes, memoryTotalBytes } =
      laboratoryWorkerLoadMetrics(worker);
    return {
      cpuRatio,
      cpuLabel: cpuRatio === undefined ? "—" : percent.format(cpuRatio),
      memoryRatio,
      memoryPercentLabel:
        memoryRatio === undefined ? "—" : percent.format(memoryRatio),
      memoryLabel:
        memoryUsedBytes !== undefined && memoryTotalBytes !== undefined
          ? `${number.format(memoryUsedBytes / 2 ** 30)} / ${number.format(memoryTotalBytes / 2 ** 30)} GiB`
          : "—",
    };
  };
}

export function projectLaboratoryInventory(
  devices: readonly OsdlDevice[],
  cameras: readonly OsdlCamera[] = [],
) {
  const camerasById = new Map<string, OsdlCamera>();
  for (const camera of cameras) camerasById.set(camera.id, camera);
  const entries: LaboratoryEntry[] = devices.map((device) => {
    const id = device.device_id;
    const camera = camerasById.get(id);
    camerasById.delete(id);
    return { id, device, camera };
  });
  for (const [id, camera] of camerasById) entries.push({ id, camera });
  entries.sort((left, right) => {
    if (left.id === right.id) return 0;
    return left.id < right.id ? -1 : 1;
  });
  const cameraCount = entries.filter(isLaboratoryCamera).length;
  return {
    entries,
    counts: {
      all: entries.length,
      instruments: entries.length - cameraCount,
      cameras: cameraCount,
    },
  };
}

const LABORATORY_SCOPE_PREFIX = /^([0-9a-f]{32}~)/u;

export function extractScopePrefix(id: string): string {
  return LABORATORY_SCOPE_PREFIX.exec(id)?.[1] ?? "";
}

export function stripLaboratoryScopePrefix(id: string): string {
  return id.replace(LABORATORY_SCOPE_PREFIX, "");
}

export function laboratoryShortId(id: string) {
  const rawId = stripLaboratoryScopePrefix(id);
  return rawId.split(":").at(-1) || rawId;
}

const TRANSPORT_PREFIXES = new Set([
  "espnow",
  "dongle",
  "mqtt",
  "serial",
  "usb",
  "can",
  "modbus",
  "tcp",
  "rtsp",
  "onvif",
  "v4l2",
]);

export function laboratoryEntryWorkerId(
  id: string,
  allEntryIds: ReadonlySet<string>,
  knownWorkerIds: ReadonlySet<string> = new Set(),
): string | undefined {
  const scopePrefix = extractScopePrefix(id);
  const rawId = stripLaboratoryScopePrefix(id);
  const colonIndex = rawId.indexOf(":");
  if (colonIndex <= 0) return undefined;
  const prefix = rawId.slice(0, colonIndex);
  if (knownWorkerIds.has(prefix)) return prefix;
  if (
    allEntryIds.has(prefix) ||
    (scopePrefix.length > 0 && allEntryIds.has(`${scopePrefix}${prefix}`)) ||
    TRANSPORT_PREFIXES.has(prefix.toLowerCase())
  ) {
    return undefined;
  }
  return prefix;
}

export const extractWorkerId = laboratoryEntryWorkerId;

export function laboratoryEntryLabel(
  entry: LaboratoryEntry,
  t: LaboratoryTranslate,
) {
  const { device, camera } = entry;
  if (!device)
    return (
      camera.description.split("\n")[0]?.trim() ||
      t("app.devicesPanel.deviceTypes.camera")
    );
  const description = device.description.split("\n")[0]?.trim();
  if (device.role === "camera" && !camera && description) return description;
  const kind = camera ? "camera" : device.role || device.device_type;
  return t(`app.devicesPanel.deviceTypes.${kind}`, {
    defaultValue: description || kind,
  });
}

export function filterLaboratoryEntries(
  entries: readonly LaboratoryEntry[],
  filter: LaboratoryFilter,
  search: string,
  t: LaboratoryTranslate,
) {
  const term = search.trim().toLocaleLowerCase();
  if (filter === "all" && !term) return entries;
  return entries.filter((entry) => {
    const camera = isLaboratoryCamera(entry);
    if (filter === "cameras" && !camera) return false;
    if (filter === "instruments" && camera) return false;
    return (
      !term ||
      [
        laboratoryEntryLabel(entry, t),
        entry.id,
        entry.device?.device_type,
        entry.device?.role,
        entry.device?.description,
        entry.camera?.description,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(term)
    );
  });
}

/** Only scalar measurements are promoted to the working view; the exact payload stays in details. */
export function laboratoryMeasurements(
  device: OsdlDevice,
  t: LaboratoryTranslate,
  limit = 8,
) {
  const properties = device.last_status?.properties;
  if (
    !properties ||
    typeof properties !== "object" ||
    Array.isArray(properties)
  )
    return [];
  const measurements: { key: string; label: string; value: string }[] = [];
  for (const [key, value] of Object.entries(properties)) {
    if (
      typeof value !== "string" &&
      typeof value !== "number" &&
      typeof value !== "boolean"
    )
      continue;
    if (typeof value === "string" && !value.trim()) continue;
    if (typeof value === "number" && !Number.isFinite(value)) continue;
    measurements.push({
      key,
      label: t(`app.devicesPanel.measurements.${key.toLowerCase()}`, {
        defaultValue: key.replaceAll("_", " "),
      }),
      value:
        typeof value === "boolean"
          ? t(`app.devicesPanel.values.${value}`)
          : typeof value === "number"
            ? value.toLocaleString(undefined, {
                maximumSignificantDigits: 21,
              })
            : t(`app.devicesPanel.values.${value.toLowerCase()}`, {
                defaultValue: value,
              }),
    });
    if (measurements.length >= limit) break;
  }
  return measurements;
}
