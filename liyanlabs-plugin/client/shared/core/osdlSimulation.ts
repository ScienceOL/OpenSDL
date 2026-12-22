import type { HubAssetVersion } from "../types/hub";
import type { OsdlDevice, OsdlDeviceAction } from "../contract";

export interface SimulationSummary {
  total: number;
  online: number;
  active: number;
  bound: number;
}

export function isSimulationAssetAction(name: string): boolean {
  return name === "set_asset" || name === "clear_asset";
}

/** Persistent model selection is owned by the scene editor; runtime clear is declared by the device. */
export function simulationInspectorActions(actions: OsdlDeviceAction[]) {
  return actions.filter(({ name }) => name !== "set_asset");
}

function recordFrom(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

/** Resolve a pinned or device-type-bound Hub model for a simulation device. */
export function resolveSimulationAsset(
  device: OsdlDevice,
  assets: HubAssetVersion[],
): HubAssetVersion | undefined {
  const digest = recordFrom(
    device.last_status?.properties,
  ).model_manifest_digest;
  return assets.find((asset) => asset.manifest_digest === digest);
}

/** Summarize the current simulation world for dashboard surfaces. */
export function summarizeSimulationDevices(
  devices: OsdlDevice[],
  assets: HubAssetVersion[],
): SimulationSummary {
  return devices.reduce<SimulationSummary>(
    (summary, device) => {
      const properties = recordFrom(device.last_status?.properties);
      summary.total += 1;
      if (device.online) summary.online += 1;
      if (properties.running === true) summary.active += 1;
      if (resolveSimulationAsset(device, assets)) summary.bound += 1;
      return summary;
    },
    { total: 0, online: 0, active: 0, bound: 0 },
  );
}

/** Resolve a Hub preview path for native Image/WebView consumers. */
export function resolveSimulationAssetUrl(url: string, backendUrl?: string) {
  if (
    !backendUrl ||
    /^(?:https?:|data:|blob:)/i.test(url) ||
    url.startsWith("//")
  ) {
    return url;
  }
  try {
    return new URL(url, `${backendUrl.replace(/\/$/, "")}/`).toString();
  } catch {
    return url;
  }
}
