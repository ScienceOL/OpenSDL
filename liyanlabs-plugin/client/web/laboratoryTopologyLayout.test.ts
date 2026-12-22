// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { OsdlWorkerStatus } from "../shared/contract";
import type { TopologyThemeKind } from "./topology/topologyTheme";
import {
  laboratoryLoadLevel,
  type LaboratoryEntry,
  type LaboratoryTranslate,
} from "../shared/core/laboratoryDevices";
import {
  TOPOLOGY_HUB_NODE_ID,
  buildLaboratoryTopologyLayout,
  entryNodeId,
  resolveTopologyLineage,
  workerNodeId,
  type TopologyGraphNode,
} from "./laboratoryTopologyLayout";

const translate: LaboratoryTranslate = (key, options) => {
  const fallback =
    typeof options?.defaultValue === "string"
      ? options.defaultValue
      : undefined;
  return fallback ?? key.split(".").at(-1) ?? key;
};

function makeDeviceEntry(
  deviceId: string,
  options: {
    readonly online?: boolean;
    readonly deviceType?: string;
    readonly role?: string;
    readonly description?: string;
  } = {},
): LaboratoryEntry {
  return {
    id: deviceId,
    device: {
      device_id: deviceId,
      device_type: options.deviceType ?? "pipette",
      role: options.role,
      description: options.description ?? deviceId,
      online: options.online ?? true,
      actions: [],
      last_status: null,
    },
  };
}

function assertNo3dCollisions(nodes: readonly TopologyGraphNode[]) {
  const minClearanceByKind: Record<TopologyGraphNode["kind"], number> = {
    hub: 22,
    worker: 18,
    device: 15,
    camera: 15,
  };
  for (let outerIndex = 0; outerIndex < nodes.length; outerIndex += 1) {
    for (
      let innerIndex = outerIndex + 1;
      innerIndex < nodes.length;
      innerIndex += 1
    ) {
      const first = nodes[outerIndex];
      const second = nodes[innerIndex];
      const distance = Math.hypot(
        first.x - second.x,
        first.y - second.y,
        first.z - second.z,
      );
      const minRequired =
        minClearanceByKind[first.kind] + minClearanceByKind[second.kind];
      expect(
        distance,
        `Nodes ${first.id} and ${second.id} are too close (${distance.toFixed(1)} < ${minRequired})`,
      ).toBeGreaterThanOrEqual(minRequired);
    }
  }
}

function maxPlanarRadius(nodes: readonly TopologyGraphNode[]): number {
  return nodes.reduce(
    (largest, node) => Math.max(largest, Math.hypot(node.x, node.z)),
    0,
  );
}

describe("buildLaboratoryTopologyLayout", () => {
  it("places hub at elevated center with collision-free 3D concentric radar orbits and foreground dominant worker", () => {
    const workers: readonly OsdlWorkerStatus[] = [
      {
        id: "gamma",
        available: true,
        os: "ubuntu",
        cpu_percent: 25,
        memory_used_bytes: 3 * 2 ** 30,
        memory_total_bytes: 8 * 2 ** 30,
      },
      {
        id: "lab-ctl",
        available: false,
        os: "windows",
      },
      {
        id: "scienceol",
        available: true,
        os: "macos",
      },
    ];
    const entries: readonly LaboratoryEntry[] = [
      makeDeviceEntry("gamma:cytometer", { online: true }),
      makeDeviceEntry("gamma:pipette", { online: true }),
      makeDeviceEntry("gamma:robot", { online: true }),
      makeDeviceEntry("lab-ctl:qpcr", { online: true }),
      { id: "cam131", camera: { id: "cam131", description: "Lab Cam" } },
    ];

    const result = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab 516",
      entries,
      workers,
      t: translate,
      language: "en",
    });

    assertNo3dCollisions(result.nodes);
    expect(result.nodes).toHaveLength(9);
    expect(result.links).toHaveLength(8);

    const hubNode = result.nodes.find(
      (node) => node.id === TOPOLOGY_HUB_NODE_ID,
    );
    expect(hubNode).toMatchObject({
      kind: "hub",
      x: 0,
      y: 28,
      z: -4,
      laboratoryName: "Lab 516",
      laboratoryKind: "physical",
      onlineCount: 5,
      totalCount: 5,
      workerCount: 3,
      controlPlaneHost: undefined,
      controlPlaneShortLabel: "CP",
      controlPlaneLabel: "Control Plane",
    });

    const gammaNode = result.nodes.find(
      (node) => node.id === workerNodeId("gamma"),
    );
    expect(gammaNode).toMatchObject({
      kind: "worker",
      workerId: "gamma",
      workerOs: "ubuntu",
      isControlPlane: false,
      controlPlaneShortLabel: undefined,
      online: true,
      cpuLabel: "25%",
      cpuRatio: 0.25,
      memoryPercentLabel: "37.5%",
      memoryRatio: 0.375,
      childCount: 3,
    });
    expect(gammaNode!.y).toBe(17);
    expect(gammaNode!.z).toBeGreaterThan(8);

    const workerRadius = Math.hypot(gammaNode!.x, gammaNode!.z);
    const entryNode = result.nodes.find(
      (node) => node.id === entryNodeId("gamma:cytometer"),
    )!;
    const entryRadius = Math.hypot(entryNode.x, entryNode.z);
    expect(entryRadius).toBeGreaterThan(workerRadius + 50);
    expect(result.rings.outerRadius).toBeGreaterThan(result.rings.deviceRadius);

    const offlineWorkerChildEdge = result.links.find(
      (edge) => edge.target === entryNodeId("lab-ctl:qpcr"),
    );
    expect(offlineWorkerChildEdge?.online).toBe(false);
    expect(offlineWorkerChildEdge?.connectionKind).toBe("worker-to-entry");

    const directCameraEdge = result.links.find(
      (edge) => edge.target === entryNodeId("cam131"),
    );
    expect(directCameraEdge?.source).toBe(TOPOLOGY_HUB_NODE_ID);
    expect(directCameraEdge).toMatchObject({
      connectionKind: "hub-to-entry",
      targetKind: "camera",
      online: true,
    });
  });

  it("keeps structureSignature stable across volatile worker CPU and memory telemetry polling", () => {
    const workers: readonly OsdlWorkerStatus[] = [
      {
        id: "gamma",
        available: true,
        os: "ubuntu",
        cpu_percent: 12,
        memory_used_bytes: 2 * 2 ** 30,
        memory_total_bytes: 16 * 2 ** 30,
      },
      {
        id: "lab-ctl",
        available: true,
        os: "windows",
        cpu_percent: 4,
      },
    ];
    const entries: readonly LaboratoryEntry[] = [
      makeDeviceEntry("gamma:arm"),
      makeDeviceEntry("lab-ctl:qpcr"),
    ];

    const first = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab 516",
      entries,
      workers,
      t: translate,
    });

    const second = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab 516",
      entries,
      workers: [
        {
          ...workers[0],
          cpu_percent: 87,
          memory_used_bytes: 11 * 2 ** 30,
        },
        {
          ...workers[1],
          cpu_percent: 53,
        },
      ],
      t: translate,
    });

    expect(second.structureSignature).toBe(first.structureSignature);

    const third = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab 516",
      entries: [...entries, makeDeviceEntry("gamma:stirrer")],
      workers,
      t: translate,
    });
    expect(third.structureSignature).not.toBe(first.structureSignature);
  });

  it("prevents 3D collisions in skewed cluster graphs and virtual laboratories without workers", () => {
    const skewedWorkers: readonly OsdlWorkerStatus[] = [
      { id: "gamma", available: true, os: "ubuntu" },
      { id: "lab-ctl", available: true, os: "windows" },
      { id: "scienceol", available: true, os: "ubuntu" },
    ];
    const skewedEntries: readonly LaboratoryEntry[] = [
      ...Array.from({ length: 10 }, (_unused, index) =>
        makeDeviceEntry(`gamma:dev-${index}`),
      ),
      makeDeviceEntry("lab-ctl:jlm-qpcr"),
      makeDeviceEntry("scienceol:gemini-335", { role: "camera" }),
    ];
    const skewedResult = buildLaboratoryTopologyLayout({
      laboratoryName: "gamma-dev-cluster",
      entries: skewedEntries,
      workers: skewedWorkers,
      t: translate,
    });
    assertNo3dCollisions(skewedResult.nodes);
    const gammaWorker = skewedResult.nodeById.get(workerNodeId("gamma"));
    expect(gammaWorker?.kind === "worker" && gammaWorker.z > 8).toBe(true);

    const virtualEntries: readonly LaboratoryEntry[] = Array.from(
      { length: 8 },
      (_unused, index) => makeDeviceEntry(`sim-instrument-${index}`),
    );
    const virtualResult = buildLaboratoryTopologyLayout({
      laboratoryName: "Studio 516 Sim",
      laboratoryKind: "virtual",
      entries: virtualEntries,
      workers: [],
      t: translate,
    });
    assertNo3dCollisions(virtualResult.nodes);
    expect(virtualResult.nodes).toHaveLength(9);
    expect(virtualResult.nodes[0]).toMatchObject({
      kind: "hub",
      laboratoryKind: "virtual",
      workerCount: 0,
      totalCount: 8,
    });
    for (const edge of virtualResult.links) {
      expect(edge.source).toBe(TOPOLOGY_HUB_NODE_ID);
      expect(edge.connectionKind).toBe("hub-to-entry");
    }
  });

  it("returns only the central hub node when no workers or devices exist", () => {
    const empty = buildLaboratoryTopologyLayout({
      entries: [],
      workers: [],
      t: translate,
    });
    expect(empty.nodes).toHaveLength(1);
    expect(empty.nodes[0]?.id).toBe(TOPOLOGY_HUB_NODE_ID);
    expect(empty.links).toHaveLength(0);
  });

  it("promotes a single physical control-plane worker onto the hub and re-parents its entries while preserving total workerCount", () => {
    const workers: readonly OsdlWorkerStatus[] = [
      {
        id: "gamma",
        available: true,
        os: "ubuntu",
        control_plane: true,
        cpu_percent: 34,
        memory_used_bytes: 6 * 2 ** 30,
        memory_total_bytes: 16 * 2 ** 30,
      },
      {
        id: "lab-ctl",
        available: true,
        os: "windows",
        cpu_percent: 15,
      },
      {
        id: "scienceol",
        available: true,
        os: "macos",
      },
    ];
    const entries: readonly LaboratoryEntry[] = [
      makeDeviceEntry("gamma:robot", { online: true }),
      makeDeviceEntry("gamma:pipette", { online: false }),
      makeDeviceEntry("lab-ctl:qpcr", { online: true }),
      { id: "cam131", camera: { id: "cam131", description: "Lab Cam" } },
    ];

    const result = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab 516",
      laboratoryKind: "physical",
      entries,
      workers,
      t: translate,
      language: "en",
    });

    assertNo3dCollisions(result.nodes);
    expect(result.nodeById.has(workerNodeId("gamma"))).toBe(false);
    expect(result.nodeById.has(workerNodeId("lab-ctl"))).toBe(true);
    expect(result.nodeById.has(workerNodeId("scienceol"))).toBe(true);

    const hubNode = result.nodeById.get(TOPOLOGY_HUB_NODE_ID);
    expect(hubNode?.kind).toBe("hub");
    if (!hubNode || hubNode.kind !== "hub") throw new Error("Expected hub");
    expect(hubNode.workerCount).toBe(3);
    expect(hubNode.controlPlaneHost).toMatchObject({
      workerId: "gamma",
      workerOs: "ubuntu",
      online: true,
      cpuLabel: "34%",
      cpuRatio: 0.34,
      memoryPercentLabel: "37.5%",
      memoryRatio: 0.375,
      childCount: 2,
      offlineLabel: "Worker offline",
    });

    const gammaRobotNode = result.nodeById.get(entryNodeId("gamma:robot"));
    expect(gammaRobotNode).toMatchObject({
      kind: "device",
      parentWorkerId: "gamma",
      subtitle: "gamma · robot",
      online: true,
    });
    const gammaRobotEdge = result.links.find(
      (edge) => edge.target === entryNodeId("gamma:robot"),
    );
    expect(gammaRobotEdge).toMatchObject({
      source: TOPOLOGY_HUB_NODE_ID,
      connectionKind: "hub-to-entry",
      online: true,
    });
    const gammaPipetteEdge = result.links.find(
      (edge) => edge.target === entryNodeId("gamma:pipette"),
    );
    expect(gammaPipetteEdge).toMatchObject({
      source: TOPOLOGY_HUB_NODE_ID,
      connectionKind: "hub-to-entry",
      online: false,
    });

    const offlinePromotedResult = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab 516",
      laboratoryKind: "physical",
      entries,
      workers: [
        { ...workers[0], available: false },
        workers[1],
        workers[2],
      ],
      t: translate,
      language: "en",
    });
    const offlineHub = offlinePromotedResult.nodeById.get(TOPOLOGY_HUB_NODE_ID);
    expect(
      offlineHub?.kind === "hub" && offlineHub.controlPlaneHost?.online,
    ).toBe(false);
    const offlinePromotedRobotEdge = offlinePromotedResult.links.find(
      (edge) => edge.target === entryNodeId("gamma:robot"),
    );
    expect(offlinePromotedRobotEdge).toMatchObject({
      source: TOPOLOGY_HUB_NODE_ID,
      connectionKind: "hub-to-entry",
      online: false,
    });
    const directCamEdge = offlinePromotedResult.links.find(
      (edge) => edge.target === entryNodeId("cam131"),
    );
    expect(directCamEdge).toMatchObject({
      source: TOPOLOGY_HUB_NODE_ID,
      connectionKind: "hub-to-entry",
      online: true,
    });
  });

  it("collapses deviceRadius to direct-only ring when the sole worker is promoted and changes structureSignature on hub host transitions", () => {
    const entries: readonly LaboratoryEntry[] = [
      makeDeviceEntry("gamma:arm"),
      makeDeviceEntry("gamma:stirrer"),
      makeDeviceEntry("gamma:pump"),
    ];
    const promotedOnly = buildLaboratoryTopologyLayout({
      laboratoryName: "Single Host Lab",
      laboratoryKind: "physical",
      entries,
      workers: [
        { id: "gamma", available: true, os: "ubuntu", control_plane: true },
      ],
      t: translate,
    });
    assertNo3dCollisions(promotedOnly.nodes);
    expect(promotedOnly.nodes).toHaveLength(4);
    expect(promotedOnly.rings.deviceRadius).toBe(104);
    expect(promotedOnly.links).toHaveLength(3);
    for (const edge of promotedOnly.links) {
      expect(edge.source).toBe(TOPOLOGY_HUB_NODE_ID);
      expect(edge.connectionKind).toBe("hub-to-entry");
    }

    const dedicatedEmpty = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab",
      laboratoryKind: "physical",
      entries: [],
      workers: [],
      t: translate,
    });
    const cohostedEmptyGamma = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab",
      laboratoryKind: "physical",
      entries: [],
      workers: [
        { id: "gamma", available: true, os: "ubuntu", control_plane: true },
      ],
      t: translate,
    });
    const cohostedEmptyAlpha = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab",
      laboratoryKind: "physical",
      entries: [],
      workers: [
        { id: "alpha", available: true, os: "linux", control_plane: true },
      ],
      t: translate,
    });
    expect(cohostedEmptyGamma.structureSignature).not.toBe(
      dedicatedEmpty.structureSignature,
    );
    expect(cohostedEmptyAlpha.structureSignature).not.toBe(
      cohostedEmptyGamma.structureSignature,
    );
  });

  it("keeps HA multi-control-plane workers on the inner ring with isControlPlane badges and never promotes in virtual laboratories", () => {
    const haWorkers: readonly OsdlWorkerStatus[] = [
      { id: "cp-1", available: true, os: "ubuntu", control_plane: true },
      { id: "cp-2", available: true, os: "linux", control_plane: true },
      { id: "edge-1", available: true, os: "windows", control_plane: false },
    ];
    const haEntries: readonly LaboratoryEntry[] = [
      makeDeviceEntry("cp-1:arm"),
      makeDeviceEntry("cp-2:pump"),
      makeDeviceEntry("edge-1:qpcr"),
    ];

    const haLayout = buildLaboratoryTopologyLayout({
      laboratoryName: "HA Cluster",
      laboratoryKind: "physical",
      entries: haEntries,
      workers: haWorkers,
      t: translate,
    });
    assertNo3dCollisions(haLayout.nodes);
    const haHub = haLayout.nodeById.get(TOPOLOGY_HUB_NODE_ID);
    expect(haHub?.kind === "hub" && haHub.controlPlaneHost).toBeUndefined();
    expect(haLayout.nodeById.get(workerNodeId("cp-1"))).toMatchObject({
      kind: "worker",
      isControlPlane: true,
      controlPlaneShortLabel: "CP",
    });
    expect(haLayout.nodeById.get(workerNodeId("cp-2"))).toMatchObject({
      kind: "worker",
      isControlPlane: true,
      controlPlaneShortLabel: "CP",
    });
    expect(haLayout.nodeById.get(workerNodeId("edge-1"))).toMatchObject({
      kind: "worker",
      isControlPlane: false,
      controlPlaneShortLabel: undefined,
    });

    const virtualLayout = buildLaboratoryTopologyLayout({
      laboratoryName: "Virtual Lab",
      laboratoryKind: "virtual",
      entries: [makeDeviceEntry("cp-1:arm")],
      workers: [haWorkers[0]],
      t: translate,
    });
    const virtualHub = virtualLayout.nodeById.get(TOPOLOGY_HUB_NODE_ID);
    expect(
      virtualHub?.kind === "hub" && virtualHub.controlPlaneHost,
    ).toBeUndefined();
    expect(virtualLayout.nodeById.get(workerNodeId("cp-1"))).toMatchObject({
      kind: "worker",
      isControlPlane: false,
      controlPlaneShortLabel: undefined,
    });
  });

  it("keeps 3D radar coordinates compact and collision-free across mixed-depth, direct-entry, and dense virtual topologies", () => {
    const scenarios: readonly {
      readonly label: string;
      readonly laboratoryKind?: TopologyThemeKind;
      readonly workers: readonly OsdlWorkerStatus[];
      readonly entries: readonly LaboratoryEntry[];
    }[] = [
      {
        label: "1w+3d+1direct",
        workers: [{ id: "worker-a", available: true, os: "ubuntu" }],
        entries: [
          makeDeviceEntry("worker-a:dev-1"),
          makeDeviceEntry("worker-a:dev-2"),
          makeDeviceEntry("worker-a:dev-3"),
          { id: "bench-cam", camera: { id: "bench-cam", description: "Cam" } },
        ],
      },
      {
        label: "2w*3d+1direct",
        workers: [
          { id: "worker-a", available: true, os: "ubuntu" },
          { id: "worker-b", available: true, os: "linux" },
        ],
        entries: [
          makeDeviceEntry("worker-a:dev-1"),
          makeDeviceEntry("worker-a:dev-2"),
          makeDeviceEntry("worker-a:dev-3"),
          makeDeviceEntry("worker-b:dev-1"),
          makeDeviceEntry("worker-b:dev-2"),
          makeDeviceEntry("worker-b:dev-3"),
          { id: "bench-cam", camera: { id: "bench-cam", description: "Cam" } },
        ],
      },
      {
        label: "1w+8d+1direct",
        workers: [{ id: "worker-a", available: true, os: "ubuntu" }],
        entries: [
          ...Array.from({ length: 8 }, (_unused, index) =>
            makeDeviceEntry(`worker-a:dev-${index}`),
          ),
          { id: "bench-cam", camera: { id: "bench-cam", description: "Cam" } },
        ],
      },
      {
        label: "0w+11d",
        laboratoryKind: "virtual",
        workers: [],
        entries: Array.from({ length: 11 }, (_unused, index) =>
          makeDeviceEntry(`sim-device-${index}`),
        ),
      },
      {
        label: "mixed-empty-and-populated-workers",
        workers: [
          { id: "worker-a", available: true, os: "ubuntu" },
          { id: "idle-a", available: true, os: "macos" },
          { id: "idle-b", available: false, os: "windows" },
          { id: "worker-b", available: true, os: "linux" },
        ],
        entries: [
          makeDeviceEntry("worker-a:dev-1"),
          makeDeviceEntry("worker-a:dev-2"),
          makeDeviceEntry("worker-a:dev-3"),
          makeDeviceEntry("worker-a:dev-4"),
          makeDeviceEntry("worker-b:dev-1"),
          makeDeviceEntry("worker-b:dev-2"),
          { id: "cam-1", camera: { id: "cam-1", description: "Cam 1" } },
          { id: "cam-2", camera: { id: "cam-2", description: "Cam 2" } },
        ],
      },
      {
        label: "single-worker-single-device",
        workers: [{ id: "worker-a", available: true, os: "ubuntu" }],
        entries: [makeDeviceEntry("worker-a:dev-1")],
      },
    ];

    for (const scenario of scenarios) {
      const result = buildLaboratoryTopologyLayout({
        laboratoryName: scenario.label,
        laboratoryKind: scenario.laboratoryKind,
        entries: scenario.entries,
        workers: scenario.workers,
        t: translate,
      });
      assertNo3dCollisions(result.nodes);
      expect(
        maxPlanarRadius(result.nodes),
        `${scenario.label} planar radius must remain compact`,
      ).toBeLessThan(360);
    }
  });
});

describe("resolveTopologyLineage", () => {
  it("collects ancestors and descendants along the active node lineage", () => {
    const layout = buildLaboratoryTopologyLayout({
      laboratoryName: "Lab",
      workers: [
        { id: "gamma", available: true, os: "ubuntu" },
        { id: "delta", available: true, os: "linux" },
      ],
      entries: [
        makeDeviceEntry("gamma:arm"),
        makeDeviceEntry("gamma:cam", { role: "camera" }),
        makeDeviceEntry("delta:pump"),
      ],
      t: translate,
    });

    const workerLineage = resolveTopologyLineage(
      workerNodeId("gamma"),
      layout.links,
    );
    expect([...workerLineage!.nodeIds].sort()).toEqual(
      [
        TOPOLOGY_HUB_NODE_ID,
        workerNodeId("gamma"),
        entryNodeId("gamma:arm"),
        entryNodeId("gamma:cam"),
      ].sort(),
    );
    expect(workerLineage!.edgeIds.size).toBe(3);

    const entryLineage = resolveTopologyLineage(
      entryNodeId("delta:pump"),
      layout.links,
    );
    expect([...entryLineage!.nodeIds].sort()).toEqual(
      [
        TOPOLOGY_HUB_NODE_ID,
        workerNodeId("delta"),
        entryNodeId("delta:pump"),
      ].sort(),
    );
    expect(entryLineage!.edgeIds.size).toBe(2);
    expect(resolveTopologyLineage(null, layout.links)).toBeNull();
  });
});

describe("laboratoryLoadLevel", () => {
  it("classifies negative, missing, and non-finite ratios as unavailable and thresholds normal, warning, and critical loads", () => {
    expect(laboratoryLoadLevel(undefined)).toBe("unavailable");
    expect(laboratoryLoadLevel(Number.NaN)).toBe("unavailable");
    expect(laboratoryLoadLevel(Number.POSITIVE_INFINITY)).toBe("unavailable");
    expect(laboratoryLoadLevel(-0.1)).toBe("unavailable");
    expect(laboratoryLoadLevel(0)).toBe("normal");
    expect(laboratoryLoadLevel(0.69)).toBe("normal");
    expect(laboratoryLoadLevel(0.7)).toBe("warning");
    expect(laboratoryLoadLevel(0.89)).toBe("warning");
    expect(laboratoryLoadLevel(0.9)).toBe("critical");
    expect(laboratoryLoadLevel(1.2)).toBe("critical");
  });
});
