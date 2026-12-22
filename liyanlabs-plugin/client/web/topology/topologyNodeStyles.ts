import type { OsdlWorkerOs } from "../../shared/contract";
import { laboratoryDeviceIdentity } from "../../shared/core/laboratoryDeviceIdentity";
import { laboratoryLoadLevel } from "../../shared/core/laboratoryDevices";
import type {
  EntryTopologyNode,
  HubTopologyNode,
  TopologyLineage,
  TopologyWorkerHostFields,
  WorkerTopologyNode,
} from "../laboratoryTopologyLayout";
import {
  resolveWorkerOsAccent,
  type TopologyThemePalette,
} from "./topologyTheme";

const DIMMED_OPACITY_FACTOR = 0.24;
const HUB_CONTROL_PLANE_OFFLINE_OPACITY = 0.78;
const WORKER_HOST_OFFLINE_OPACITY = 0.62;
const ENTRY_ICON_OFFLINE_OPACITY = 0.65;

export type TopologyHaloKey =
  | "hub"
  | "worker"
  | "device"
  | "camera"
  | "offline";
export type TopologyHaloBlending = "additive" | "normal";

export interface HubStyleDescriptor {
  readonly accentColor: string;
  readonly haloKey: TopologyHaloKey;
  readonly haloBlending: TopologyHaloBlending;
  readonly iconOpacity: number;
}

export type SatelliteStyleDescriptor = HubStyleDescriptor;

function entryIdentityKey(node: EntryTopologyNode): string {
  const identity = laboratoryDeviceIdentity(node.entry);
  if (identity.kind === "axis") return `axis:${identity.axis}`;
  if (identity.kind === "manufacturer") {
    return `mfr:${identity.manufacturer.shortName ?? identity.manufacturer.name}`;
  }
  return `glyph:${node.kind}`;
}

function workerHostSignature(host: TopologyWorkerHostFields): string {
  return [
    host.workerId,
    host.workerOs ?? "",
    host.online ? 1 : 0,
    host.cpuTitle,
    host.cpuLabel,
    laboratoryLoadLevel(host.cpuRatio),
    host.memoryTitle,
    host.memoryPercentLabel,
    laboratoryLoadLevel(host.memoryRatio),
    host.childCount,
    host.subtitle,
  ].join("|");
}

export function hubSignature(
  node: HubTopologyNode,
  statusSummary: string,
  compact: boolean,
): string {
  const host = node.controlPlaneHost;
  const hostKey = host ? `${workerHostSignature(host)}|${host.offlineLabel}` : "";
  return `${node.laboratoryName}|${node.laboratoryKind}|${node.onlineCount}/${node.totalCount}|${statusSummary}|${node.controlPlaneShortLabel}|${node.controlPlaneLabel}|${hostKey}|${compact ? 1 : 0}`;
}

export function hubHostFallbackSignature(
  node: HubTopologyNode,
  palette: TopologyThemePalette,
): string {
  if (node.laboratoryKind === "virtual") {
    return `virtual|${palette.dark ? 1 : 0}|${palette.hubAccent}|${palette.virtualHubLiquidColor}`;
  }
  if (node.controlPlaneHost) {
    const host = node.controlPlaneHost;
    return `cohosted|${host.workerOs ?? ""}|${host.online ? 1 : 0}|${palette.dark ? 1 : 0}|${resolveWorkerHostAccent(host, palette)}`;
  }
  return `dedicated|${palette.dark ? 1 : 0}|${palette.hubAccent}`;
}

export function workerSignature(
  node: WorkerTopologyNode,
  compact: boolean,
): string {
  return `${workerHostSignature(node)}|${node.isControlPlane ? 1 : 0}|${node.controlPlaneShortLabel ?? ""}|${compact ? 1 : 0}`;
}

export function workerHostFallbackSignature(
  node: WorkerTopologyNode,
  palette: TopologyThemePalette,
): string {
  return `${node.workerOs ?? ""}|${node.online ? 1 : 0}|${palette.dark ? 1 : 0}|${resolveWorkerAccent(node, palette)}`;
}

export function entrySignature(
  node: EntryTopologyNode,
  compact: boolean,
): string {
  return `${node.kind}|${node.online ? 1 : 0}|${node.label}|${node.subtitle}|${entryIdentityKey(node)}|${compact ? 1 : 0}`;
}

export function entryFallbackSignature(
  node: EntryTopologyNode,
  palette: TopologyThemePalette,
): string {
  return `${node.kind}|${node.online ? 1 : 0}|${entryIdentityKey(node)}|${palette.badgeBackground}|${resolveEntryAccent(node, palette)}`;
}

function resolveHaloBlending(
  palette: TopologyThemePalette,
): TopologyHaloBlending {
  return palette.additiveBlending ? "additive" : "normal";
}

export function resolveWorkerHostAccent(
  host: { readonly workerOs?: OsdlWorkerOs; readonly online: boolean },
  palette: TopologyThemePalette,
): string {
  return host.online
    ? resolveWorkerOsAccent(host.workerOs, palette)
    : palette.offlineDot;
}

export function resolveWorkerAccent(
  node: WorkerTopologyNode,
  palette: TopologyThemePalette,
): string {
  return resolveWorkerHostAccent(node, palette);
}

export function resolveEntryAccent(
  node: EntryTopologyNode,
  palette: TopologyThemePalette,
): string {
  if (!node.online) return palette.offlineDot;
  return node.kind === "camera"
    ? palette.cameraLinkColor
    : palette.deviceLinkColor;
}

export function resolveLineageOpacityFactor(
  nodeId: string,
  activeLineage: TopologyLineage | null,
): number {
  return activeLineage !== null && !activeLineage.nodeIds.has(nodeId)
    ? DIMMED_OPACITY_FACTOR
    : 1;
}

export function nodeLineageEquals(
  left: TopologyLineage | null,
  right: TopologyLineage | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (left.nodeIds.size !== right.nodeIds.size) return false;
  for (const nodeId of left.nodeIds) {
    if (!right.nodeIds.has(nodeId)) return false;
  }
  return true;
}

export function resolveHubStyle(
  node: HubTopologyNode,
  palette: TopologyThemePalette,
): HubStyleDescriptor {
  return {
    accentColor: palette.hubAccent,
    haloKey: "hub",
    haloBlending: resolveHaloBlending(palette),
    iconOpacity:
      node.controlPlaneHost && !node.controlPlaneHost.online
        ? HUB_CONTROL_PLANE_OFFLINE_OPACITY
        : 1,
  };
}

export function resolveWorkerStyle(
  node: WorkerTopologyNode,
  palette: TopologyThemePalette,
): SatelliteStyleDescriptor {
  return {
    accentColor: resolveWorkerAccent(node, palette),
    haloKey: node.online ? "worker" : "offline",
    haloBlending: resolveHaloBlending(palette),
    iconOpacity: node.online ? 1 : WORKER_HOST_OFFLINE_OPACITY,
  };
}

export function resolveEntryStyle(
  node: EntryTopologyNode,
  palette: TopologyThemePalette,
): SatelliteStyleDescriptor {
  return {
    accentColor: resolveEntryAccent(node, palette),
    haloKey: !node.online
      ? "offline"
      : node.kind === "camera"
        ? "camera"
        : "device",
    haloBlending: resolveHaloBlending(palette),
    iconOpacity: node.online ? 1 : ENTRY_ICON_OFFLINE_OPACITY,
  };
}
