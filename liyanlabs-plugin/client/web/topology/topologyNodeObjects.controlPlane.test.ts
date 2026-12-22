// @vitest-environment jsdom
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OsdlWorkerStatus } from "../../shared/contract";
import {
  entryNodeId,
  resolveTopologyLineage,
  type HubTopologyNode,
} from "../laboratoryTopologyLayout";
import {
  createTopologyNodeVisualStore,
  type TopologyNodeVisualContext,
} from "./topologyNodeObjects";
import { hubHostFallbackSignature } from "./topologyNodeStyles";
import {
  buildSampleTopologyLayout,
  createFakeCanvasContext,
  findNodeGroup,
  findSpriteByRole,
  installMockImage,
  SAMPLE_TOPOLOGY_ENTRIES,
  SAMPLE_TOPOLOGY_WORKERS,
} from "./topologyTestFixtures";
import { resolveTopologyThemePalette } from "./topologyTheme";

const originalCanvasGetContext = HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(() =>
    createFakeCanvasContext(),
  ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalCanvasGetContext;
});

function buildVisualContext(
  palette = resolveTopologyThemePalette(true, "physical"),
  overrides: Partial<TopologyNodeVisualContext> = {},
): TopologyNodeVisualContext {
  return {
    palette,
    compact: false,
    hubStatusSummary: "3/4 online",
    thumbnails: new Map(),
    ...overrides,
  };
}

function findMeshByRole(group: THREE.Object3D, role: string): THREE.Mesh {
  const match = group.children.find(
    (child): child is THREE.Mesh =>
      child instanceof THREE.Mesh && child.userData.role === role,
  );
  if (!match) {
    throw new Error(`Missing mesh with role "${role}"`);
  }
  return match;
}

function formatColorHex(color: THREE.Color): string {
  return `#${color.getHexString()}`;
}

describe("topologyNodeObjects control plane visuals", () => {
  it("builds Hub concentric outer pedestal socket, applies lineage dimming, and disposes cleanly", () => {
    const mockImage = installMockImage();
    const darkPalette = resolveTopologyThemePalette(true, "physical");
    const lightPalette = resolveTopologyThemePalette(false, "physical");
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });

    try {
      const layout = buildSampleTopologyLayout(
        [
          { ...SAMPLE_TOPOLOGY_WORKERS[0], control_plane: true },
          SAMPLE_TOPOLOGY_WORKERS[1],
        ],
        SAMPLE_TOPOLOGY_ENTRIES,
        "physical",
      );
      store.rebuild(layout.nodes, buildVisualContext(darkPalette), null);
      expect(mockImage.createdImages).toHaveLength(0);

      const hubGroup = findNodeGroup(store.group, "hub");
      const outerSocket = findMeshByRole(hubGroup, "outer-anchor-socket");
      const outerMaterial = outerSocket.material as THREE.MeshBasicMaterial;
      expect(outerSocket.scale.x).toBeCloseTo(1.65 * 1.45, 4);
      expect(outerSocket.scale.z).toBeCloseTo(1.65 * 1.45, 4);
      expect(outerMaterial.opacity).toBeCloseTo(0.36, 4);
      expect(formatColorHex(outerMaterial.color)).toBe(darkPalette.hubAccent);

      const hubHalo = findSpriteByRole(hubGroup, "hub-halo");
      expect(hubHalo.scale.x).toBeCloseTo(40, 4);
      expect(hubHalo.position.y).toBeCloseTo(6.5, 4);
      expect((hubHalo.material as THREE.SpriteMaterial).opacity).toBeCloseTo(
        0.68,
        4,
      );

      const hubIcon = findSpriteByRole(hubGroup, "hub-icon");
      expect(hubIcon.visible).toBe(true);
      expect(hubIcon.scale.x).toBeCloseTo(28, 4);
      expect(hubIcon.position.y).toBeCloseTo(8, 4);

      const dimLineage = {
        nodeIds: new Set<string>([entryNodeId("cam131")]),
        edgeIds: new Set<string>(),
      };
      store.updateInPlace(
        layout.nodes,
        buildVisualContext(darkPalette),
        dimLineage,
      );
      expect(outerMaterial.opacity).toBeCloseTo(0.36 * 0.24, 4);

      store.updateInPlace(
        layout.nodes,
        buildVisualContext(lightPalette),
        null,
      );
      expect(outerMaterial.opacity).toBeCloseTo(0.36, 4);
      expect(formatColorHex(outerMaterial.color)).toBe(lightPalette.hubAccent);

      const outerGeometryDispose = vi.spyOn(outerSocket.geometry, "dispose");
      const outerMaterialDispose = vi.spyOn(outerMaterial, "dispose");
      store.dispose();
      expect(outerGeometryDispose).toHaveBeenCalledTimes(1);
      expect(outerMaterialDispose).toHaveBeenCalledTimes(1);
    } finally {
      store.dispose();
      mockImage.restore();
    }
  });

  it("applies 0.78 offline opacity for co-hosted Hub host and updates in place with lineage dimming", () => {
    const mockImage = installMockImage();
    const palette = resolveTopologyThemePalette(true, "physical");
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });

    const buildWorkers = (
      available: boolean,
      os: OsdlWorkerStatus["os"] = "ubuntu",
      cpuPercent = 24,
    ): readonly OsdlWorkerStatus[] => [
      {
        id: "gamma",
        available,
        os,
        control_plane: true,
        cpu_percent: cpuPercent,
        memory_used_bytes: 4 * 2 ** 30,
        memory_total_bytes: 16 * 2 ** 30,
      },
      SAMPLE_TOPOLOGY_WORKERS[1],
    ];

    try {
      const offlineLayout = buildSampleTopologyLayout(
        buildWorkers(false),
        SAMPLE_TOPOLOGY_ENTRIES,
        "physical",
      );
      store.rebuild(offlineLayout.nodes, buildVisualContext(palette), null);

      const hubGroup = findNodeGroup(store.group, "hub");
      const hubIcon = findSpriteByRole(hubGroup, "hub-icon");
      const hubIconMaterial = hubIcon.material as THREE.SpriteMaterial;
      expect(hubIconMaterial.opacity).toBeCloseTo(0.78, 4);

      const unrelatedLineage = {
        nodeIds: new Set<string>([entryNodeId("lab-ctl:qpcr")]),
        edgeIds: new Set<string>(),
      };
      store.updateInPlace(
        offlineLayout.nodes,
        buildVisualContext(palette),
        unrelatedLineage,
      );
      expect(hubIconMaterial.opacity).toBeCloseTo(0.78 * 0.24, 4);

      const onlineLayout = buildSampleTopologyLayout(
        buildWorkers(true),
        SAMPLE_TOPOLOGY_ENTRIES,
        "physical",
      );
      expect(onlineLayout.structureSignature).toBe(
        offlineLayout.structureSignature,
      );
      expect(
        store.updateInPlace(
          onlineLayout.nodes,
          buildVisualContext(palette),
          unrelatedLineage,
        ),
      ).toBe(true);
      expect(hubIconMaterial.opacity).toBeCloseTo(1 * 0.24, 4);

      const activeLineage = resolveTopologyLineage("hub", onlineLayout.links);
      store.updateInPlace(
        onlineLayout.nodes,
        buildVisualContext(palette),
        activeLineage,
      );
      expect(hubIconMaterial.opacity).toBeCloseTo(1, 4);
    } finally {
      store.dispose();
      mockImage.restore();
    }
  });

  it("repaints co-hosted Hub fallback on OS/online/theme changes, skips on telemetry updates, and resizes label on compact toggle", () => {
    const mockImage = installMockImage();
    const darkPalette = resolveTopologyThemePalette(true, "physical");
    const lightPalette = resolveTopologyThemePalette(false, "physical");
    const contexts: ReturnType<typeof createFakeCanvasContext>[] = [];
    HTMLCanvasElement.prototype.getContext = vi.fn(() => {
      const created = createFakeCanvasContext();
      contexts.push(created);
      return created;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });

    const makeLayout = (
      cpuPercent: number,
      os: OsdlWorkerStatus["os"] = "ubuntu",
      available = true,
    ) =>
      buildSampleTopologyLayout(
        [
          {
            id: "gamma",
            available,
            os,
            control_plane: true,
            cpu_percent: cpuPercent,
            memory_used_bytes: 4 * 2 ** 30,
            memory_total_bytes: 16 * 2 ** 30,
          },
        ],
        SAMPLE_TOPOLOGY_ENTRIES.slice(0, 2),
        "physical",
      );

    try {
      const initialLayout = makeLayout(20, "ubuntu", true);
      store.rebuild(
        initialLayout.nodes,
        buildVisualContext(darkPalette),
        null,
      );

      const hubGroup = findNodeGroup(store.group, "hub");
      const hubIcon = findSpriteByRole(hubGroup, "hub-icon");
      const hubLabel = findSpriteByRole(hubGroup, "hub-label");
      expect(hubLabel.scale.y).toBeCloseTo(18.5, 4);

      const fallbackTexture = (hubIcon.material as THREE.SpriteMaterial)
        .map as THREE.CanvasTexture;
      const labelTexture = (hubLabel.material as THREE.SpriteMaterial)
        .map as THREE.CanvasTexture;
      const fallbackContext = contexts.find(
        (ctx) =>
          ctx.clearRect.mock.calls.length > 0 &&
          ctx.ellipse.mock.calls.length > 0,
      )!;
      expect(fallbackContext).toBeDefined();
      expect(fallbackTexture).toBeInstanceOf(THREE.CanvasTexture);
      expect(labelTexture).toBeInstanceOf(THREE.CanvasTexture);

      const fallbackCallsAfterBuild = fallbackContext.clearRect.mock.calls.length;
      const higherCpuLayout = makeLayout(68, "ubuntu", true);
      expect(
        store.updateInPlace(
          higherCpuLayout.nodes,
          buildVisualContext(darkPalette, { compact: true }),
          null,
        ),
      ).toBe(true);
      expect(fallbackContext.clearRect.mock.calls.length).toBe(
        fallbackCallsAfterBuild,
      );
      expect(hubLabel.scale.y).toBeCloseTo(17, 4);

      const macLayout = makeLayout(68, "macos", true);
      expect(
        store.updateInPlace(
          macLayout.nodes,
          buildVisualContext(darkPalette, { compact: true }),
          null,
        ),
      ).toBe(true);
      expect(fallbackContext.clearRect.mock.calls.length).toBe(
        fallbackCallsAfterBuild + 1,
      );

      const offlineMacLayout = makeLayout(68, "macos", false);
      expect(
        store.updateInPlace(
          offlineMacLayout.nodes,
          buildVisualContext(darkPalette, { compact: true }),
          null,
        ),
      ).toBe(true);
      expect(fallbackContext.clearRect.mock.calls.length).toBe(
        fallbackCallsAfterBuild + 2,
      );

      expect(
        store.updateInPlace(
          offlineMacLayout.nodes,
          buildVisualContext(lightPalette, { compact: false }),
          null,
        ),
      ).toBe(true);
      expect(fallbackContext.clearRect.mock.calls.length).toBe(
        fallbackCallsAfterBuild + 3,
      );
      expect(hubLabel.scale.y).toBeCloseTo(18.5, 4);
    } finally {
      store.dispose();
      mockImage.restore();
    }
  });

  it("uses dedicated control-plane fallback without unsolicited fetches and swaps to Hub thumbnail when provided", () => {
    const mockImage = installMockImage();
    const palette = resolveTopologyThemePalette(true, "physical");
    const onVisualMutated = vi.fn();
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated,
    });

    try {
      const dedicatedLayout = buildSampleTopologyLayout(
        SAMPLE_TOPOLOGY_WORKERS,
        SAMPLE_TOPOLOGY_ENTRIES,
        "physical",
      );
      store.rebuild(dedicatedLayout.nodes, buildVisualContext(palette), null);
      expect(mockImage.createdImages).toHaveLength(0);

      const hubGroup = findNodeGroup(store.group, "hub");
      const hubIcon = findSpriteByRole(hubGroup, "hub-icon");
      const hubLabel = findSpriteByRole(hubGroup, "hub-label");
      const fallbackMap = (hubIcon.material as THREE.SpriteMaterial).map;
      expect(fallbackMap).toBeInstanceOf(THREE.CanvasTexture);
      expect(hubIcon.visible).toBe(true);
      expect(hubLabel.scale.y).toBeCloseTo(13.5, 4);

      store.updateInPlace(
        dedicatedLayout.nodes,
        buildVisualContext(palette, {
          compact: true,
          thumbnails: new Map([["hub", "data:image/png;base64,cp-server"]]),
        }),
        null,
      );
      expect(hubLabel.scale.y).toBeCloseTo(12.5, 4);
      expect(mockImage.createdImages).toHaveLength(1);
      expect(mockImage.createdImages[0].src).toBe(
        "data:image/png;base64,cp-server",
      );

      mockImage.createdImages[0].naturalWidth = 512;
      mockImage.createdImages[0].naturalHeight = 512;
      mockImage.createdImages[0].onload?.();
      expect((hubIcon.material as THREE.SpriteMaterial).map).not.toBe(
        fallbackMap,
      );
      expect(onVisualMutated).toHaveBeenCalledTimes(1);
    } finally {
      store.dispose();
      mockImage.restore();
    }
  });

  it("hashes the drawn fallback accent for virtual, co-hosted, and dedicated Hub modes", () => {
    const virtualPalette = resolveTopologyThemePalette(true, "virtual");
    const physicalPalette = resolveTopologyThemePalette(true, "physical");

    const virtualHub = buildSampleTopologyLayout([], [], "virtual").nodeById.get(
      "hub",
    ) as HubTopologyNode;
    expect(hubHostFallbackSignature(virtualHub, virtualPalette)).not.toBe(
      hubHostFallbackSignature(virtualHub, {
        ...virtualPalette,
        virtualHubLiquidColor: "#000000",
      }),
    );

    const coHostedHub = buildSampleTopologyLayout(
      [{ id: "gamma", available: true, os: "ubuntu", control_plane: true }],
      [],
      "physical",
    ).nodeById.get("hub") as HubTopologyNode;
    expect(hubHostFallbackSignature(coHostedHub, physicalPalette)).not.toBe(
      hubHostFallbackSignature(coHostedHub, {
        ...physicalPalette,
        osAccents: {
          ...physicalPalette.osAccents,
          ubuntu: "#ffffff",
        },
      }),
    );
    expect(hubHostFallbackSignature(coHostedHub, physicalPalette)).toBe(
      hubHostFallbackSignature(coHostedHub, {
        ...physicalPalette,
        hubAccent: "#ffffff",
      }),
    );

    const dedicatedHub = buildSampleTopologyLayout([], [], "physical").nodeById.get(
      "hub",
    ) as HubTopologyNode;
    expect(hubHostFallbackSignature(dedicatedHub, physicalPalette)).not.toBe(
      hubHostFallbackSignature(dedicatedHub, {
        ...physicalPalette,
        hubAccent: "#ffffff",
      }),
    );
  });
});
