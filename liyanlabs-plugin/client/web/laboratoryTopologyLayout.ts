import { cluster, hierarchy, type HierarchyNode } from "d3-hierarchy";
import type {
  OsdlWorkerOs,
  OsdlWorkerStatus,
} from "../shared/contract";
import type { TopologyThemeKind } from "./topology/topologyTheme";
import {
  resolveDeviceModelFromDevice,
  type DeviceModelRef,
} from "../shared/core/deviceModels";
import {
  isLaboratoryCamera,
  laboratoryEntryLabel,
  laboratoryEntryWorkerId,
  laboratoryShortId,
  laboratoryWorkerLoadFormatter,
  stripLaboratoryScopePrefix,
  type LaboratoryEntry,
  type LaboratoryTranslate,
} from "../shared/core/laboratoryDevices";

export const TOPOLOGY_HUB_NODE_ID = "hub";

const BASE_WORKER_RADIUS = 56;
const BASE_DEVICE_RADIUS = 130;
const BASE_DIRECT_ONLY_RADIUS = 104;
const RING_RADIAL_GAP = 62;
const OUTER_PLATE_MARGIN = 32;
const MIN_WORKER_CHORD = 44;
const MIN_ENTRY_CHORD = 34;
const HUB_ELEVATION_Y = 28;
const HUB_OFFSET_Z = -4;
const WORKER_ELEVATION_Y = 17;
const ENTRY_ELEVATION_Y = 9;
const FOREGROUND_ANGLE = Math.PI / 2;

export type TopologyViewPreset = "oblique" | "top";
export type TopologyLinkKind =
  | "hub-to-worker"
  | "worker-to-entry"
  | "hub-to-entry";

export interface TopologyRadarRings {
  readonly workerRadius: number;
  readonly deviceRadius: number;
  readonly outerRadius: number;
}

interface TopologyNodePosition {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface TopologyWorkerHostFields {
  readonly workerId: string;
  readonly workerOs?: OsdlWorkerOs;
  readonly online: boolean;
  readonly cpuTitle: string;
  readonly cpuLabel: string;
  readonly cpuRatio?: number;
  readonly memoryTitle: string;
  readonly memoryPercentLabel: string;
  readonly memoryRatio?: number;
  readonly childCount: number;
  readonly subtitle: string;
}

export interface HubControlPlaneHost extends TopologyWorkerHostFields {
  readonly offlineLabel: string;
}

export interface HubTopologyNode extends TopologyNodePosition {
  readonly kind: "hub";
  readonly laboratoryName: string;
  readonly laboratoryKind: TopologyThemeKind;
  readonly onlineCount: number;
  readonly totalCount: number;
  readonly workerCount: number;
  readonly controlPlaneHost?: HubControlPlaneHost;
  readonly controlPlaneShortLabel: string;
  readonly controlPlaneLabel: string;
}

export interface WorkerTopologyNode
  extends TopologyNodePosition, TopologyWorkerHostFields {
  readonly kind: "worker";
  readonly isControlPlane: boolean;
  readonly controlPlaneShortLabel?: string;
}

export interface EntryTopologyNode extends TopologyNodePosition {
  readonly kind: "device" | "camera";
  readonly entry: LaboratoryEntry;
  readonly label: string;
  readonly subtitle: string;
  readonly online: boolean;
  readonly model?: DeviceModelRef;
  readonly parentWorkerId?: string;
}

export type TopologyGraphNode =
  | HubTopologyNode
  | WorkerTopologyNode
  | EntryTopologyNode;

export interface TopologyGraphLink {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly connectionKind: TopologyLinkKind;
  readonly targetKind: "worker" | "device" | "camera";
  readonly online: boolean;
}

export interface TopologyGraphLayout {
  readonly nodes: TopologyGraphNode[];
  readonly links: TopologyGraphLink[];
  readonly rings: TopologyRadarRings;
  readonly structureSignature: string;
  readonly nodeById: ReadonlyMap<string, TopologyGraphNode>;
}

export interface TopologyLineage {
  readonly nodeIds: ReadonlySet<string>;
  readonly edgeIds: ReadonlySet<string>;
}

export interface BuildLaboratoryTopologyInput {
  readonly laboratoryName?: string;
  readonly laboratoryKind?: TopologyThemeKind;
  readonly entries: readonly LaboratoryEntry[];
  readonly workers?: readonly OsdlWorkerStatus[];
  readonly t: LaboratoryTranslate;
  readonly language?: string;
}

interface HubHierarchyItem {
  readonly kind: "hub";
  readonly id: string;
  readonly children: (WorkerHierarchyItem | EntryHierarchyItem)[];
}

interface WorkerHierarchyItem {
  readonly kind: "worker";
  readonly id: string;
  readonly workerId: string;
  readonly worker?: OsdlWorkerStatus;
  readonly online: boolean;
  readonly children: EntryHierarchyItem[];
}

interface EntryHierarchyItem {
  readonly kind: "entry";
  readonly id: string;
  readonly entry: LaboratoryEntry;
  readonly parentWorkerId?: string;
  readonly parentOnline: boolean;
}

interface PromotedControlPlaneInfo {
  readonly workerId: string;
  readonly worker: OsdlWorkerStatus;
  readonly online: boolean;
  readonly childCount: number;
}

type HierarchyItem =
  | HubHierarchyItem
  | WorkerHierarchyItem
  | EntryHierarchyItem;

export function workerNodeId(workerId: string): string {
  return `worker:${workerId}`;
}

export function entryNodeId(entryId: string): string {
  return `entry:${entryId}`;
}

function roundCoord(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeAngle(radians: number): number {
  const fullCircle = Math.PI * 2;
  const wrapped = radians % fullCircle;
  return wrapped < 0 ? wrapped + fullCircle : wrapped;
}

function minimumAngularGap(angles: readonly number[]): number {
  if (angles.length <= 1) return Math.PI;
  const sorted = angles.map(normalizeAngle).sort((left, right) => left - right);
  let smallest = Math.PI * 2;
  for (let index = 1; index < sorted.length; index += 1) {
    const gap = sorted[index] - sorted[index - 1];
    if (gap < smallest) smallest = gap;
  }
  const wrapGap = Math.PI * 2 - sorted[sorted.length - 1] + sorted[0];
  if (wrapGap < smallest) smallest = wrapGap;
  return smallest;
}

function radiusForMinimumChord(
  minAngle: number,
  minChord: number,
  baseRadius: number,
): number {
  const clampedAngle = Math.min(Math.max(minAngle, 0.01), Math.PI);
  const denominator = 2 * Math.sin(clampedAngle / 2);
  const required = Math.ceil(minChord / denominator);
  return Math.max(baseRadius, required);
}

function radialLeafSeparation(
  left: HierarchyNode<HierarchyItem>,
  right: HierarchyNode<HierarchyItem>,
): number {
  if (
    left.parent === right.parent &&
    left.data.kind === "entry" &&
    right.data.kind === "entry"
  ) {
    return 1;
  }
  return 1.28;
}

function formatWorkerSubtitle(
  load: {
    readonly cpuRatio?: number;
    readonly cpuLabel: string;
    readonly memoryRatio?: number;
    readonly memoryPercentLabel: string;
  },
  online: boolean,
  childCount: number,
  cpuTitle: string,
  memoryTitle: string,
  t: LaboratoryTranslate,
): string {
  const parts: string[] = [];
  if (load.cpuRatio !== undefined) {
    parts.push(`${cpuTitle} ${load.cpuLabel}`);
  }
  if (load.memoryRatio !== undefined) {
    parts.push(`${memoryTitle} ${load.memoryPercentLabel}`);
  }
  if (parts.length === 0) {
    parts.push(
      t(`app.devicesPanel.${online ? "onlineBadge" : "offlineBadge"}`),
    );
  }
  if (childCount > 0) {
    parts.push(String(childCount));
  }
  return parts.join(" · ");
}

function buildWorkerHostFields(options: {
  readonly workerId: string;
  readonly worker?: OsdlWorkerStatus;
  readonly online: boolean;
  readonly childCount: number;
  readonly readLoad: ReturnType<typeof laboratoryWorkerLoadFormatter>;
  readonly cpuTitle: string;
  readonly memoryTitle: string;
  readonly t: LaboratoryTranslate;
}): TopologyWorkerHostFields {
  const {
    workerId,
    worker,
    online,
    childCount,
    readLoad,
    cpuTitle,
    memoryTitle,
    t,
  } = options;
  const load = worker
    ? readLoad(worker)
    : {
        cpuRatio: undefined,
        cpuLabel: "—",
        memoryRatio: undefined,
        memoryPercentLabel: "—",
      };
  return {
    workerId,
    workerOs: worker?.os,
    online,
    cpuTitle,
    cpuLabel: load.cpuLabel,
    cpuRatio: load.cpuRatio,
    memoryTitle,
    memoryPercentLabel: load.memoryPercentLabel,
    memoryRatio: load.memoryRatio,
    childCount,
    subtitle: formatWorkerSubtitle(
      load,
      online,
      childCount,
      cpuTitle,
      memoryTitle,
      t,
    ),
  };
}

function buildHierarchyTree(
  entries: readonly LaboratoryEntry[],
  workers: readonly OsdlWorkerStatus[] | undefined,
  laboratoryKind: TopologyThemeKind,
): {
  readonly root: HubHierarchyItem;
  readonly workerCount: number;
  readonly satelliteWorkerCount: number;
  readonly onlineCount: number;
  readonly promotedControlPlane?: PromotedControlPlaneInfo;
} {
  const workerList = workers ?? [];
  const allEntryIds = new Set(
    entries.map((entry) => stripLaboratoryScopePrefix(entry.id)),
  );
  const workerById = new Map<string, OsdlWorkerStatus>();
  for (const worker of workerList) {
    workerById.set(worker.id, worker);
  }
  const knownWorkerIds = new Set(workerById.keys());
  const controlPlaneWorkers =
    laboratoryKind === "physical"
      ? [...workerById.values()].filter(
          (worker) => worker.control_plane === true,
        )
      : [];
  const promotedWorkerId =
    controlPlaneWorkers.length === 1 ? controlPlaneWorkers[0].id : undefined;

  const childrenByWorker = new Map<string, LaboratoryEntry[]>();
  for (const worker of workerList) {
    childrenByWorker.set(worker.id, []);
  }

  const directEntries: LaboratoryEntry[] = [];
  let onlineCount = 0;

  for (const entry of entries) {
    if (entry.device ? entry.device.online : true) {
      onlineCount += 1;
    }
    const owningWorkerId = laboratoryEntryWorkerId(
      entry.id,
      allEntryIds,
      knownWorkerIds,
    );
    if (owningWorkerId) {
      const existing = childrenByWorker.get(owningWorkerId) ?? [];
      existing.push(entry);
      childrenByWorker.set(owningWorkerId, existing);
    } else {
      directEntries.push(entry);
    }
  }

  const rootChildren: (WorkerHierarchyItem | EntryHierarchyItem)[] = [];
  const promotedEntries: EntryHierarchyItem[] = [];
  let satelliteWorkerCount = 0;
  let promotedControlPlane: PromotedControlPlaneInfo | undefined;

  for (const [workerId, childEntries] of childrenByWorker) {
    const worker = workerById.get(workerId);
    const workerOnline =
      worker?.available ??
      (childEntries.length > 0 &&
        childEntries.some((item) => (item.device ? item.device.online : true)));
    if (
      worker &&
      promotedWorkerId !== undefined &&
      workerId === promotedWorkerId
    ) {
      promotedControlPlane = {
        workerId,
        worker,
        online: workerOnline,
        childCount: childEntries.length,
      };
      for (const entry of childEntries) {
        promotedEntries.push({
          kind: "entry",
          id: entryNodeId(entry.id),
          entry,
          parentWorkerId: workerId,
          parentOnline: workerOnline,
        });
      }
      continue;
    }
    satelliteWorkerCount += 1;
    rootChildren.push({
      kind: "worker",
      id: workerNodeId(workerId),
      workerId,
      worker,
      online: workerOnline,
      children: childEntries.map((entry) => ({
        kind: "entry",
        id: entryNodeId(entry.id),
        entry,
        parentWorkerId: workerId,
        parentOnline: workerOnline,
      })),
    });
  }

  for (const entryItem of promotedEntries) {
    rootChildren.push(entryItem);
  }

  for (const entry of directEntries) {
    rootChildren.push({
      kind: "entry",
      id: entryNodeId(entry.id),
      entry,
      parentOnline: true,
    });
  }

  return {
    root: {
      kind: "hub",
      id: TOPOLOGY_HUB_NODE_ID,
      children: rootChildren,
    },
    workerCount: childrenByWorker.size,
    satelliteWorkerCount,
    onlineCount,
    promotedControlPlane,
  };
}

function computeRadarCoordinates(
  rootDatum: HubHierarchyItem,
  hasWorkers: boolean,
): {
  readonly coordinates: Map<
    string,
    { readonly x: number; readonly y: number; readonly z: number }
  >;
  readonly rings: TopologyRadarRings;
} {
  const coordinates = new Map<
    string,
    { readonly x: number; readonly y: number; readonly z: number }
  >();
  coordinates.set(TOPOLOGY_HUB_NODE_ID, {
    x: 0,
    y: HUB_ELEVATION_Y,
    z: HUB_OFFSET_Z,
  });
  const hierarchyRoot = hierarchy<HierarchyItem>(rootDatum, (item) =>
    item.kind === "entry" ? undefined : item.children,
  );

  if (rootDatum.children.length === 0) {
    return {
      coordinates,
      rings: {
        workerRadius: BASE_WORKER_RADIUS,
        deviceRadius: BASE_DIRECT_ONLY_RADIUS,
        outerRadius: BASE_DIRECT_ONLY_RADIUS + OUTER_PLATE_MARGIN,
      },
    };
  }

  const radialCluster = cluster<HierarchyItem>()
    .size([Math.PI * 2, 1])
    .separation(radialLeafSeparation);
  const laidOut = radialCluster(hierarchyRoot);
  const descendants = laidOut.descendants();
  const isSingleLeaf = laidOut.leaves().length === 1;

  const topLevelChildren = laidOut.children ?? [];
  let dominantChild: HierarchyNode<HierarchyItem> | undefined;
  let dominantLeafCount = -1;
  for (const child of topLevelChildren) {
    const leafCount = child.leaves().length;
    if (leafCount > dominantLeafCount) {
      dominantLeafCount = leafCount;
      dominantChild = child;
    }
  }
  const rotationOffset =
    dominantChild !== undefined && dominantChild.x !== undefined
      ? FOREGROUND_ANGLE - dominantChild.x
      : -Math.PI / 2;

  const angleById = new Map<string, number>();
  const innerAngles: number[] = [];
  const outerAngles: number[] = [];

  for (const pointNode of descendants) {
    if (pointNode.depth === 0) continue;
    const angle = isSingleLeaf
      ? FOREGROUND_ANGLE
      : pointNode.x + rotationOffset;
    angleById.set(pointNode.data.id, angle);
    if (hasWorkers && pointNode.data.kind === "worker") {
      innerAngles.push(angle);
    } else {
      outerAngles.push(angle);
    }
  }

  const workerRadius = hasWorkers
    ? radiusForMinimumChord(
        minimumAngularGap(innerAngles),
        MIN_WORKER_CHORD,
        BASE_WORKER_RADIUS,
      )
    : BASE_WORKER_RADIUS;

  const baseDeviceRadius = hasWorkers
    ? Math.max(BASE_DEVICE_RADIUS, workerRadius + RING_RADIAL_GAP)
    : BASE_DIRECT_ONLY_RADIUS;
  const deviceRadius = radiusForMinimumChord(
    minimumAngularGap(outerAngles),
    MIN_ENTRY_CHORD,
    baseDeviceRadius,
  );
  const outerRadius = deviceRadius + OUTER_PLATE_MARGIN;

  for (const pointNode of descendants) {
    if (pointNode.depth === 0) continue;
    const angle = angleById.get(pointNode.data.id) ?? 0;
    const isWorker = hasWorkers && pointNode.data.kind === "worker";
    const radius = isWorker ? workerRadius : deviceRadius;
    coordinates.set(pointNode.data.id, {
      x: roundCoord(Math.cos(angle) * radius),
      y: isWorker ? WORKER_ELEVATION_Y : ENTRY_ELEVATION_Y,
      z: roundCoord(Math.sin(angle) * radius),
    });
  }

  return {
    coordinates,
    rings: {
      workerRadius,
      deviceRadius,
      outerRadius,
    },
  };
}

export function buildLaboratoryTopologyLayout({
  laboratoryName,
  laboratoryKind = "physical",
  entries,
  workers,
  t,
  language,
}: BuildLaboratoryTopologyInput): TopologyGraphLayout {
  const {
    root,
    workerCount,
    satelliteWorkerCount,
    onlineCount,
    promotedControlPlane,
  } = buildHierarchyTree(entries, workers, laboratoryKind);
  const hasSatelliteWorkers = satelliteWorkerCount > 0;
  const { coordinates, rings } = computeRadarCoordinates(
    root,
    hasSatelliteWorkers,
  );
  const readLoad = laboratoryWorkerLoadFormatter(language);
  const cpuTitle = t("app.devicesPanel.dashboard.cpu", {
    defaultValue: "CPU",
  });
  const memoryTitle = t("app.devicesPanel.dashboard.memory", {
    defaultValue: "Memory",
  });
  const controlPlaneShortLabel = t(
    "app.devicesPanel.dashboard.controlPlaneShort",
    {
      defaultValue: "CP",
    },
  );
  const controlPlaneLabel = t("app.devicesPanel.dashboard.controlPlaneLabel", {
    defaultValue: "Control Plane",
  });
  const workerOfflineLabel = t(
    "app.devicesPanel.dashboard.workerOfflineBadge",
    {
      defaultValue: "Worker offline",
    },
  );
  const resolvedHubTitle =
    laboratoryName?.trim() || t("app.devicesPanel.profile.untitled");

  const nodes: TopologyGraphNode[] = [];
  const links: TopologyGraphLink[] = [];
  const nodeById = new Map<string, TopologyGraphNode>();

  const hubCoords = coordinates.get(TOPOLOGY_HUB_NODE_ID) ?? {
    x: 0,
    y: HUB_ELEVATION_Y,
    z: HUB_OFFSET_Z,
  };
  const controlPlaneHost: HubControlPlaneHost | undefined = promotedControlPlane
    ? {
        ...buildWorkerHostFields({
          workerId: promotedControlPlane.workerId,
          worker: promotedControlPlane.worker,
          online: promotedControlPlane.online,
          childCount: promotedControlPlane.childCount,
          readLoad,
          cpuTitle,
          memoryTitle,
          t,
        }),
        offlineLabel: workerOfflineLabel,
      }
    : undefined;
  const hubNode: HubTopologyNode = {
    id: TOPOLOGY_HUB_NODE_ID,
    kind: "hub",
    x: hubCoords.x,
    y: hubCoords.y,
    z: hubCoords.z,
    laboratoryName: resolvedHubTitle,
    laboratoryKind,
    onlineCount,
    totalCount: entries.length,
    workerCount,
    controlPlaneHost,
    controlPlaneShortLabel,
    controlPlaneLabel,
  };
  nodes.push(hubNode);
  nodeById.set(hubNode.id, hubNode);

  const appendEntryNodeAndEdge = (
    item: EntryHierarchyItem,
    parentId: string,
    connectionKind: "worker-to-entry" | "hub-to-entry",
  ) => {
    const entryCoords = coordinates.get(item.id) ?? {
      x: 0,
      y: ENTRY_ELEVATION_Y,
      z: 0,
    };
    const isCamera = isLaboratoryCamera(item.entry);
    const entryOnline = item.entry.device ? item.entry.device.online : true;
    const shortId = laboratoryShortId(item.entry.id);
    const entryKind = isCamera ? "camera" : "device";
    const edgeOnline = item.parentOnline && entryOnline;

    const entryNode: EntryTopologyNode = {
      id: item.id,
      kind: entryKind,
      x: entryCoords.x,
      y: entryCoords.y,
      z: entryCoords.z,
      entry: item.entry,
      label: laboratoryEntryLabel(item.entry, t),
      subtitle: item.parentWorkerId
        ? `${item.parentWorkerId} · ${shortId}`
        : shortId,
      online: entryOnline,
      model: resolveDeviceModelFromDevice(item.entry.device),
      parentWorkerId: item.parentWorkerId,
    };
    nodes.push(entryNode);
    nodeById.set(entryNode.id, entryNode);

    links.push({
      id: `edge:${parentId}->${item.id}`,
      source: parentId,
      target: item.id,
      connectionKind,
      targetKind: entryKind,
      online: edgeOnline,
    });
  };

  for (const child of root.children) {
    if (child.kind === "worker") {
      const workerCoords = coordinates.get(child.id) ?? {
        x: 0,
        y: WORKER_ELEVATION_Y,
        z: 0,
      };
      const isControlPlane =
        laboratoryKind === "physical" &&
        child.worker?.control_plane === true;

      const workerNode: WorkerTopologyNode = {
        id: child.id,
        kind: "worker",
        x: workerCoords.x,
        y: workerCoords.y,
        z: workerCoords.z,
        ...buildWorkerHostFields({
          workerId: child.workerId,
          worker: child.worker,
          online: child.online,
          childCount: child.children.length,
          readLoad,
          cpuTitle,
          memoryTitle,
          t,
        }),
        isControlPlane,
        controlPlaneShortLabel: isControlPlane
          ? controlPlaneShortLabel
          : undefined,
      };
      nodes.push(workerNode);
      nodeById.set(workerNode.id, workerNode);

      links.push({
        id: `edge:${TOPOLOGY_HUB_NODE_ID}->${child.id}`,
        source: TOPOLOGY_HUB_NODE_ID,
        target: child.id,
        connectionKind: "hub-to-worker",
        targetKind: "worker",
        online: child.online,
      });

      for (const entryChild of child.children) {
        appendEntryNodeAndEdge(entryChild, child.id, "worker-to-entry");
      }
    } else {
      appendEntryNodeAndEdge(child, TOPOLOGY_HUB_NODE_ID, "hub-to-entry");
    }
  }

  const structureSignature = [
    laboratoryKind,
    hubNode.controlPlaneHost?.workerId ?? "",
    rings.workerRadius,
    rings.deviceRadius,
    nodes.map((node) => `${node.id}@${node.x},${node.z}`).join("|"),
    links.map((edge) => `${edge.source}->${edge.target}`).join("|"),
  ].join("::");

  return { nodes, links, rings, structureSignature, nodeById };
}

export function resolveTopologyLineage(
  activeNodeId: string | null,
  links: readonly Pick<TopologyGraphLink, "id" | "source" | "target">[],
): TopologyLineage | null {
  if (!activeNodeId) return null;

  const incomingByTarget = new Map<
    string,
    Pick<TopologyGraphLink, "id" | "source" | "target">[]
  >();
  const outgoingBySource = new Map<
    string,
    Pick<TopologyGraphLink, "id" | "source" | "target">[]
  >();

  for (const edge of links) {
    const incoming = incomingByTarget.get(edge.target) ?? [];
    incoming.push(edge);
    incomingByTarget.set(edge.target, incoming);

    const outgoing = outgoingBySource.get(edge.source) ?? [];
    outgoing.push(edge);
    outgoingBySource.set(edge.source, outgoing);
  }

  const nodeIds = new Set<string>([activeNodeId]);
  const edgeIds = new Set<string>();

  const ancestorQueue: string[] = [activeNodeId];
  while (ancestorQueue.length > 0) {
    const current = ancestorQueue.pop();
    if (!current) continue;
    for (const edge of incomingByTarget.get(current) ?? []) {
      edgeIds.add(edge.id);
      if (!nodeIds.has(edge.source)) {
        nodeIds.add(edge.source);
        ancestorQueue.push(edge.source);
      }
    }
  }

  const descendantQueue: string[] = [activeNodeId];
  while (descendantQueue.length > 0) {
    const current = descendantQueue.pop();
    if (!current) continue;
    for (const edge of outgoingBySource.get(current) ?? []) {
      edgeIds.add(edge.id);
      if (!nodeIds.has(edge.target)) {
        nodeIds.add(edge.target);
        descendantQueue.push(edge.target);
      }
    }
  }

  return { nodeIds, edgeIds };
}
