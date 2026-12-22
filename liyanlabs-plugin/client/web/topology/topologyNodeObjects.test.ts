// @vitest-environment jsdom
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OsdlWorkerStatus } from "../../shared/contract";
import {
  entryNodeId,
  resolveTopologyLineage,
  workerNodeId,
} from "../laboratoryTopologyLayout";
import { TOPOLOGY_RING_ELEVATIONS } from "./radarPointCloud";
import {
  createTopologyNodeVisualStore,
  type TopologyNodeVisualContext,
} from "./topologyNodeObjects";
import {
  buildSampleTopologyLayout,
  createFakeCanvasContext,
  findHaloSprites,
  findLineByRole,
  findNodeGroup,
  findSpriteByRole,
  installMockImage,
  SAMPLE_TOPOLOGY_ENTRIES,
  SAMPLE_TOPOLOGY_WORKERS,
} from "./topologyTestFixtures";
import {
  resolveTopologyThemePalette,
  resolveWorkerOsAccent,
} from "./topologyTheme";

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

function collectNodeMaterialsAndSpriteTextures(root: THREE.Group): {
  readonly materials: THREE.Material[];
  readonly spriteTextures: THREE.CanvasTexture[];
} {
  const materials = new Set<THREE.Material>();
  const spriteTextures = new Set<THREE.CanvasTexture>();
  for (const nodeGroup of root.children) {
    for (const child of nodeGroup.children) {
      if (
        child instanceof THREE.Sprite ||
        child instanceof THREE.Mesh ||
        child instanceof THREE.Line
      ) {
        materials.add(child.material as THREE.Material);
      }
      if (
        child instanceof THREE.Sprite &&
        !String(child.userData.role).endsWith("-halo") &&
        child.material.map instanceof THREE.CanvasTexture
      ) {
        spriteTextures.add(child.material.map);
      }
    }
  }
  return {
    materials: [...materials],
    spriteTextures: [...spriteTextures],
  };
}

function spyNodeResourceDisposals(root: THREE.Group) {
  const resources = collectNodeMaterialsAndSpriteTextures(root);
  return [
    ...resources.materials.map((material) => vi.spyOn(material, "dispose")),
    ...resources.spriteTextures.map((texture) => vi.spyOn(texture, "dispose")),
  ];
}

function expectAllCalledOnce(spies: readonly ReturnType<typeof vi.spyOn>[]) {
  for (const spy of spies) {
    expect(spy).toHaveBeenCalledTimes(1);
  }
}

const WORKER_BASE_OPACITIES: Readonly<Record<string, number>> = {
  "worker-host": 1,
  "worker-halo": 0.88,
  "drop-stem": 0.38,
  "anchor-socket": 0.56,
  "worker-badge": 1,
};

const ENTRY_BASE_OPACITIES: Readonly<Record<string, number>> = {
  "entry-icon": 1,
  "entry-halo": 0.9,
  "drop-stem": 0.28,
  "anchor-socket": 0.46,
  "entry-label": 1,
};

function expectNodeRoleOpacities(
  nodeGroup: THREE.Group,
  baseByRole: Readonly<Record<string, number>>,
  factor: number,
) {
  for (const [role, baseOpacity] of Object.entries(baseByRole)) {
    const child = nodeGroup.children.find(
      (item) => item.userData.role === role,
    );
    expect(
      child instanceof THREE.Sprite ||
        child instanceof THREE.Mesh ||
        child instanceof THREE.Line,
    ).toBe(true);
    const material = (child as THREE.Sprite | THREE.Mesh | THREE.Line)
      .material as THREE.Material & { opacity: number };
    expect(material.opacity).toBeCloseTo(baseOpacity * factor, 4);
  }
}

describe("topologyNodeObjects", () => {
  it("skips physical hub logo fetches for virtual laboratories and hides entry icons without 2D canvas until a thumbnail loads", () => {
    const mockImage = installMockImage();
    const virtualStore = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });
    try {
      const virtualLayout = buildSampleTopologyLayout(
        SAMPLE_TOPOLOGY_WORKERS,
        SAMPLE_TOPOLOGY_ENTRIES,
        "virtual",
      );
      virtualStore.rebuild(
        [virtualLayout.nodes[0]],
        buildVisualContext(resolveTopologyThemePalette(true, "virtual")),
        null,
      );
      expect(mockImage.createdImages).toHaveLength(0);

      HTMLCanvasElement.prototype.getContext = vi.fn(
        () => null,
      ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const onVisualMutated = vi.fn();
      const headlessStore = createTopologyNodeVisualStore({
        maxAnisotropy: 4,
        onVisualMutated,
      });
      try {
        const layout = buildSampleTopologyLayout();
        const thumbUrl = "data:image/png;base64,robot-only";
        headlessStore.rebuild(
          [layout.nodeById.get(entryNodeId("gamma:robot-arm"))!],
          buildVisualContext(resolveTopologyThemePalette(true, "physical"), {
            thumbnails: new Map([[entryNodeId("gamma:robot-arm"), thumbUrl]]),
          }),
          null,
        );
        const robotGroup = findNodeGroup(
          headlessStore.group,
          entryNodeId("gamma:robot-arm"),
        );
        const iconSprite = findSpriteByRole(robotGroup, "entry-icon");
        expect(iconSprite.visible).toBe(false);
        const image = mockImage.createdImages.find(
          (item) => item.src === thumbUrl,
        )!;
        image.onload?.();
        expect(iconSprite.visible).toBe(true);
        expect(onVisualMutated).toHaveBeenCalledTimes(1);
      } finally {
        headlessStore.dispose();
      }
    } finally {
      virtualStore.dispose();
      mockImage.restore();
    }
  });

  it("assigns semantic roles to every child object, shares socket and stem geometries, and excludes halos, stems, and sockets from pickTargets", () => {
    const mockImage = installMockImage();
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });
    try {
      const layout = buildSampleTopologyLayout();
      store.rebuild(layout.nodes, buildVisualContext(), null);
      expect(store.group.name).toBe("opensdl-topology-nodes");

      const pedestalCases = [
        {
          nodeId: "hub",
          roles: ["hub-halo", "hub-icon", "hub-label"] as const,
          ringElevationY: TOPOLOGY_RING_ELEVATIONS.hub,
        },
        {
          nodeId: workerNodeId("gamma"),
          roles: ["worker-halo", "worker-host", "worker-badge"] as const,
          ringElevationY: TOPOLOGY_RING_ELEVATIONS.worker,
        },
        {
          nodeId: entryNodeId("gamma:robot-arm"),
          roles: ["entry-halo", "entry-icon", "entry-label"] as const,
          ringElevationY: TOPOLOGY_RING_ELEVATIONS.entry,
        },
      ];
      for (const pedestalCase of pedestalCases) {
        const nodeGroup = findNodeGroup(store.group, pedestalCase.nodeId);
        for (const role of pedestalCase.roles) {
          expect(findSpriteByRole(nodeGroup, role)).toBeDefined();
        }
        const stem = findLineByRole(nodeGroup, "drop-stem");
        const socket = nodeGroup.children.find(
          (child): child is THREE.Mesh =>
            child.userData.role === "anchor-socket",
        )!;
        const nodeY = layout.nodeById.get(pedestalCase.nodeId)!.y;
        expect(socket).toBeInstanceOf(THREE.Mesh);
        expect(stem.scale.y).toBeCloseTo(
          nodeY - pedestalCase.ringElevationY,
          4,
        );
        expect(socket.position.y).toBeCloseTo(
          pedestalCase.ringElevationY - nodeY,
          4,
        );
      }

      const pickableRoles = new Set([
        "hub-icon",
        "hub-label",
        "worker-host",
        "worker-badge",
        "entry-icon",
        "entry-label",
      ]);
      expect(store.pickTargets).toHaveLength(layout.nodes.length * 2);
      for (const target of store.pickTargets) {
        expect(target instanceof THREE.Line).toBe(false);
        expect(target instanceof THREE.Mesh).toBe(false);
        expect(pickableRoles.has(String(target.userData.role))).toBe(true);
        expect(target.name).toBe(target.userData.role);
      }

      const builtGroups = store.group.children as THREE.Group[];
      const allMeshes = builtGroups
        .flatMap((group) => group.children)
        .filter((child): child is THREE.Mesh => child instanceof THREE.Mesh);
      const socketMeshes = allMeshes.filter(
        (mesh) => mesh.userData.role === "anchor-socket",
      );
      const outerSocketMeshes = allMeshes.filter(
        (mesh) => mesh.userData.role === "outer-anchor-socket",
      );
      expect(socketMeshes).toHaveLength(layout.nodes.length);
      expect(outerSocketMeshes).toHaveLength(1);
      expect(allMeshes).toHaveLength(layout.nodes.length + 1);
      for (const mesh of socketMeshes) {
        expect(mesh.userData.role).toBe("anchor-socket");
        expect(mesh.geometry).toBe(socketMeshes[0].geometry);
      }
      const hubGroup = findNodeGroup(store.group, "hub");
      expect(hubGroup.children).toContain(outerSocketMeshes[0]);
      expect(outerSocketMeshes[0].name).toBe("outer-anchor-socket");
      expect(outerSocketMeshes[0].scale.x).toBeCloseTo(1.65 * 1.45, 4);
      expect(outerSocketMeshes[0].scale.z).toBeCloseTo(1.65 * 1.45, 4);
      expect(outerSocketMeshes[0].position.y).toBeCloseTo(
        TOPOLOGY_RING_ELEVATIONS.hub - layout.nodeById.get("hub")!.y,
        4,
      );

      const stemLines = builtGroups
        .flatMap((group) => group.children)
        .filter((child): child is THREE.Line => child instanceof THREE.Line);
      expect(stemLines).toHaveLength(layout.nodes.length);
      for (const line of stemLines) {
        expect(line.geometry).toBe(stemLines[0].geometry);
      }
    } finally {
      store.dispose();
      mockImage.restore();
    }
  });

  it("swaps thumbnails without use-after-dispose, reverts to fallback and prunes when removed, and updates telemetry in place", () => {
    const mockImage = installMockImage();
    const onVisualMutated = vi.fn();
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated,
    });
    try {
      const initialWorkers: readonly OsdlWorkerStatus[] = [
        { ...SAMPLE_TOPOLOGY_WORKERS[0], cpu_percent: 69.96 },
        SAMPLE_TOPOLOGY_WORKERS[1],
      ];
      const layout = buildSampleTopologyLayout(
        initialWorkers,
        SAMPLE_TOPOLOGY_ENTRIES,
      );
      const palette = resolveTopologyThemePalette(true, "physical");
      const hubThumbUrl = "data:image/png;base64,control-plane-server-v1";
      const thumbUrl1 = "data:image/png;base64,unique-robot-v1";
      const thumbUrl2 = "data:image/png;base64,unique-robot-v2";
      const workerThumbUrl = "data:image/png;base64,ubuntu-host-v1";
      const failingThumbUrl = "data:image/png;base64,broken";

      store.rebuild(
        layout.nodes,
        buildVisualContext(palette, {
          thumbnails: new Map([
            ["hub", hubThumbUrl],
            [workerNodeId("gamma"), workerThumbUrl],
            [entryNodeId("gamma:robot-arm"), thumbUrl1],
            [entryNodeId("lab-ctl:qpcr"), failingThumbUrl],
          ]),
        }),
        null,
      );

      const hubIconSprite = findSpriteByRole(
        findNodeGroup(store.group, "hub"),
        "hub-icon",
      );
      const hubFallbackTexture = hubIconSprite.material.map!;
      expect(hubIconSprite.visible).toBe(true);
      expect(hubFallbackTexture).toBeInstanceOf(THREE.CanvasTexture);
      const hubImage = mockImage.createdImages.find(
        (item) => item.src === hubThumbUrl,
      )!;
      hubImage.onload?.();
      expect(hubIconSprite.visible).toBe(true);
      const hubLoadedTexture = hubIconSprite.material.map!;
      expect(hubLoadedTexture).not.toBe(hubFallbackTexture);
      const disposeHubThumbSpy = vi.spyOn(hubLoadedTexture, "dispose");

      const workerHostSprite = findSpriteByRole(
        findNodeGroup(store.group, workerNodeId("gamma")),
        "worker-host",
      );
      const workerFallbackTexture = workerHostSprite.material.map!;
      expect(workerFallbackTexture).toBeInstanceOf(THREE.CanvasTexture);
      mockImage.createdImages
        .find((item) => item.src === workerThumbUrl)!
        .onload?.();
      const workerLoadedTexture = workerHostSprite.material.map!;
      expect(workerLoadedTexture).not.toBe(workerFallbackTexture);
      const disposeWorkerThumbSpy = vi.spyOn(workerLoadedTexture, "dispose");

      const robotIconSprite = findSpriteByRole(
        findNodeGroup(store.group, entryNodeId("gamma:robot-arm")),
        "entry-icon",
      );
      const fallbackTexture = robotIconSprite.material.map!;
      expect(fallbackTexture).toBeInstanceOf(THREE.CanvasTexture);

      mockImage.createdImages
        .find((item) => item.src === thumbUrl1)!
        .onload?.();
      const loadedTextureV1 = robotIconSprite.material.map!;
      expect(loadedTextureV1).not.toBe(fallbackTexture);
      const disposeV1Spy = vi.spyOn(loadedTextureV1, "dispose");

      mockImage.createdImages
        .find((item) => item.src === failingThumbUrl)!
        .onerror?.();

      const thumbnailsV2 = new Map<string, string>([
        ["hub", hubThumbUrl],
        [workerNodeId("gamma"), workerThumbUrl],
        [entryNodeId("gamma:robot-arm"), thumbUrl2],
        [entryNodeId("lab-ctl:qpcr"), failingThumbUrl],
      ]);
      const thresholdCrossedLayout = buildSampleTopologyLayout(
        [
          { ...SAMPLE_TOPOLOGY_WORKERS[0], cpu_percent: 70.02 },
          { ...SAMPLE_TOPOLOGY_WORKERS[1], available: true },
        ],
        SAMPLE_TOPOLOGY_ENTRIES.map((entry) =>
          entry.id === "lab-ctl:qpcr" && entry.device
            ? { ...entry, device: { ...entry.device, online: true } }
            : entry,
        ),
      );
      const failedCountBefore = mockImage.createdImages.filter(
        (item) => item.src === failingThumbUrl,
      ).length;
      expect(
        store.updateInPlace(
          thresholdCrossedLayout.nodes,
          buildVisualContext(palette, {
            hubStatusSummary: "4/4 online",
            thumbnails: thumbnailsV2,
          }),
          null,
        ),
      ).toBe(true);
      expect(disposeV1Spy).toHaveBeenCalledTimes(1);
      expect(robotIconSprite.material.map).toBe(fallbackTexture);
      expect(
        mockImage.createdImages.filter((item) => item.src === failingThumbUrl),
      ).toHaveLength(failedCountBefore);

      onVisualMutated.mockClear();
      mockImage.createdImages
        .find((item) => item.src === thumbUrl2)!
        .onload?.();
      expect(onVisualMutated).toHaveBeenCalledTimes(1);
      const loadedTextureV2 = robotIconSprite.material.map!;
      expect(loadedTextureV2).not.toBe(fallbackTexture);
      const disposeV2Spy = vi.spyOn(loadedTextureV2, "dispose");

      expect(
        store.updateInPlace(
          thresholdCrossedLayout.nodes,
          buildVisualContext(palette, {
            hubStatusSummary: "4/4 online",
            thumbnails: thumbnailsV2,
          }),
          null,
        ),
      ).toBe(false);

      expect(
        store.updateInPlace(
          thresholdCrossedLayout.nodes,
          buildVisualContext(palette, { hubStatusSummary: "4/4 online" }),
          null,
        ),
      ).toBe(true);
      expect(robotIconSprite.material.map).toBe(fallbackTexture);
      expect(robotIconSprite.scale.x).toBe(25);
      expect(robotIconSprite.scale.y).toBe(25);
      expect(disposeV2Spy).toHaveBeenCalledTimes(1);
      expect(workerHostSprite.material.map).toBe(workerFallbackTexture);
      expect(workerHostSprite.scale.x).toBe(24);
      expect(workerHostSprite.scale.y).toBe(24);
      expect(disposeWorkerThumbSpy).toHaveBeenCalledTimes(1);
      expect(hubIconSprite.material.map).toBe(hubFallbackTexture);
      expect(hubIconSprite.scale.x).toBe(28);
      expect(hubIconSprite.scale.y).toBe(28);
      expect(disposeHubThumbSpy).toHaveBeenCalledTimes(1);
    } finally {
      store.dispose();
      mockImage.restore();
    }
  });

  it("returns false without notifying onVisualMutated when synchronous image loading fails on a fallback entry", () => {
    const originalImage = globalThis.Image;
    globalThis.Image = undefined as unknown as typeof Image;
    const onVisualMutated = vi.fn();
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated,
    });
    try {
      const layout = buildSampleTopologyLayout();
      const palette = resolveTopologyThemePalette(true, "physical");
      const robotNode = layout.nodeById.get(entryNodeId("gamma:robot-arm"))!;
      store.rebuild(
        [robotNode],
        buildVisualContext(palette, {
          thumbnails: new Map([
            [
              entryNodeId("gamma:robot-arm"),
              "https://example.invalid/sync-fail.png",
            ],
          ]),
        }),
        null,
      );
      expect(onVisualMutated).not.toHaveBeenCalled();

      expect(
        store.updateInPlace(
          [robotNode],
          buildVisualContext(palette, {
            thumbnails: new Map([
              [
                entryNodeId("gamma:robot-arm"),
                "https://example.invalid/sync-fail-second.png",
              ],
            ]),
          }),
          null,
        ),
      ).toBe(false);
      expect(onVisualMutated).not.toHaveBeenCalled();
    } finally {
      store.dispose();
      globalThis.Image = originalImage;
    }
  });

  it("rebinds halos and toggles blending dark-to-light and light-to-dark while repainting virtual hub icons in place", () => {
    const mockImage = installMockImage();
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });
    const virtualStore = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });
    try {
      const layout = buildSampleTopologyLayout();
      const darkPalette = resolveTopologyThemePalette(true, "physical");
      const lightPalette = resolveTopologyThemePalette(false, "physical");
      store.rebuild(layout.nodes, buildVisualContext(darkPalette), null);

      const haloSprites = findHaloSprites(store.group);
      expect(haloSprites).toHaveLength(layout.nodes.length);
      const darkHaloTextures = new Set(
        haloSprites.map((sprite) => sprite.material.map!),
      );
      for (const sprite of haloSprites) {
        expect(sprite.material.blending).toBe(THREE.AdditiveBlending);
      }
      const darkHaloDisposeSpies = [...darkHaloTextures].map((texture) =>
        vi.spyOn(texture, "dispose"),
      );

      expect(
        store.updateInPlace(
          layout.nodes,
          buildVisualContext(lightPalette),
          null,
        ),
      ).toBe(true);
      expectAllCalledOnce(darkHaloDisposeSpies);
      const lightHaloTextures = new Set(
        haloSprites.map((sprite) => sprite.material.map!),
      );
      for (const sprite of haloSprites) {
        expect(sprite.material.blending).toBe(THREE.NormalBlending);
        expect(darkHaloTextures.has(sprite.material.map!)).toBe(false);
      }
      const lightHaloDisposeSpies = [...lightHaloTextures].map((texture) =>
        vi.spyOn(texture, "dispose"),
      );

      expect(
        store.updateInPlace(
          layout.nodes,
          buildVisualContext(darkPalette),
          null,
        ),
      ).toBe(true);
      expectAllCalledOnce(lightHaloDisposeSpies);
      for (const sprite of haloSprites) {
        expect(sprite.material.blending).toBe(THREE.AdditiveBlending);
        expect(lightHaloTextures.has(sprite.material.map!)).toBe(false);
      }

      const virtualLayout = buildSampleTopologyLayout(
        SAMPLE_TOPOLOGY_WORKERS,
        SAMPLE_TOPOLOGY_ENTRIES,
        "virtual",
      );
      virtualStore.rebuild(
        [virtualLayout.nodes[0]],
        buildVisualContext(resolveTopologyThemePalette(true, "virtual")),
        null,
      );
      const virtualIconSprite = findSpriteByRole(
        findNodeGroup(virtualStore.group, "hub"),
        "hub-icon",
      );
      const virtualIconTexture = virtualIconSprite.material.map!;
      const versionBefore = virtualIconTexture.version;
      expect(
        virtualStore.updateInPlace(
          [virtualLayout.nodes[0]],
          buildVisualContext(resolveTopologyThemePalette(false, "virtual")),
          null,
        ),
      ).toBe(true);
      expect(virtualIconSprite.material.map).toBe(virtualIconTexture);
      expect(virtualIconTexture.version).toBeGreaterThan(versionBefore);
    } finally {
      store.dispose();
      virtualStore.dispose();
      mockImage.restore();
    }
  });

  it("disposes old node materials and sprite textures on repeated rebuild while keeping shared geometries intact until dispose", () => {
    const mockImage = installMockImage();
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });
    try {
      const layout = buildSampleTopologyLayout();
      const palette = resolveTopologyThemePalette(true, "physical");
      store.rebuild(layout.nodes, buildVisualContext(palette), null);
      const socketMesh = findNodeGroup(
        store.group,
        workerNodeId("gamma"),
      ).children.find(
        (child): child is THREE.Mesh => child instanceof THREE.Mesh,
      )!;
      const outerHubSocketMesh = findNodeGroup(
        store.group,
        "hub",
      ).children.find(
        (child): child is THREE.Mesh =>
          child instanceof THREE.Mesh &&
          child.userData.role === "outer-anchor-socket",
      )!;
      const stemLine = findLineByRole(
        findNodeGroup(store.group, "hub"),
        "drop-stem",
      );
      const sharedSocketGeometry = socketMesh.geometry;
      const sharedOuterSocketGeometry = outerHubSocketMesh.geometry;
      const sharedStemGeometry = stemLine.geometry;
      const firstDisposeSpies = spyNodeResourceDisposals(store.group);
      const sharedSocketGeoSpy = vi.spyOn(sharedSocketGeometry, "dispose");
      const sharedOuterSocketGeoSpy = vi.spyOn(
        sharedOuterSocketGeometry,
        "dispose",
      );
      const sharedStemGeoSpy = vi.spyOn(sharedStemGeometry, "dispose");

      store.rebuild(layout.nodes, buildVisualContext(palette), null);
      expectAllCalledOnce(firstDisposeSpies);
      expect(sharedSocketGeoSpy).not.toHaveBeenCalled();
      expect(sharedOuterSocketGeoSpy).not.toHaveBeenCalled();
      expect(sharedStemGeoSpy).not.toHaveBeenCalled();

      const secondSocketMesh = findNodeGroup(
        store.group,
        workerNodeId("gamma"),
      ).children.find(
        (child): child is THREE.Mesh => child instanceof THREE.Mesh,
      )!;
      const secondStemLine = findLineByRole(
        findNodeGroup(store.group, "hub"),
        "drop-stem",
      );
      expect(secondSocketMesh.geometry).toBe(sharedSocketGeometry);
      expect(secondStemLine.geometry).toBe(sharedStemGeometry);

      const secondDisposeSpies = spyNodeResourceDisposals(store.group);
      const activeHaloDisposeSpies = [
        ...new Set(
          findHaloSprites(store.group).map((sprite) => sprite.material.map!),
        ),
      ].map((texture) => vi.spyOn(texture, "dispose"));

      store.dispose();
      expect(store.group.children).toHaveLength(0);
      expect(store.pickTargets).toHaveLength(0);
      expectAllCalledOnce(secondDisposeSpies);
      expectAllCalledOnce(activeHaloDisposeSpies);
      expect(sharedSocketGeoSpy).toHaveBeenCalledTimes(1);
      expect(sharedOuterSocketGeoSpy).toHaveBeenCalledTimes(1);
      expect(sharedStemGeoSpy).toHaveBeenCalledTimes(1);
    } finally {
      mockImage.restore();
    }
  });

  it("handles worker-host async cancellation, error fallback, headless visibility, offline/dimmed opacity, OS/theme socket recoloring, and telemetry repaint skipping", () => {
    const mockImage = installMockImage();
    const onVisualMutated = vi.fn();
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated,
    });
    try {
      const darkPalette = resolveTopologyThemePalette(true, "physical");
      const lightPalette = resolveTopologyThemePalette(false, "physical");
      const layout = buildSampleTopologyLayout();
      const gammaId = workerNodeId("gamma");
      const labCtlId = workerNodeId("lab-ctl");
      const brokenHostUrl = "data:image/png;base64,broken-host";
      const pendingHostUrl = "data:image/png;base64,pending-host";
      const initialVisualContext = buildVisualContext(darkPalette, {
        thumbnails: new Map([
          [gammaId, pendingHostUrl],
          [labCtlId, brokenHostUrl],
        ]),
      });

      store.rebuild(layout.nodes, initialVisualContext, null);

      const gammaGroup = findNodeGroup(store.group, gammaId);
      const labCtlGroup = findNodeGroup(store.group, labCtlId);
      const gammaHost = findSpriteByRole(gammaGroup, "worker-host");
      const labCtlHost = findSpriteByRole(labCtlGroup, "worker-host");
      const gammaSocket = gammaGroup.children.find(
        (child): child is THREE.Mesh => child.userData.role === "anchor-socket",
      )!;
      const gammaStem = findLineByRole(gammaGroup, "drop-stem");
      const gammaFallbackTexture = gammaHost.material.map!;
      const labCtlFallbackTexture = labCtlHost.material.map!;

      expect(gammaHost.material.opacity).toBeCloseTo(1, 4);
      expect(labCtlHost.material.opacity).toBeCloseTo(0.62, 4);
      expect(
        `#${(gammaSocket.material as THREE.MeshBasicMaterial).color.getHexString()}`,
      ).toBe(resolveWorkerOsAccent("ubuntu", darkPalette));
      expect(
        `#${(gammaStem.material as THREE.LineBasicMaterial).color.getHexString()}`,
      ).toBe(resolveWorkerOsAccent("ubuntu", darkPalette));

      const gammaLineage = resolveTopologyLineage(gammaId, layout.links);
      expect(
        store.updateInPlace(layout.nodes, initialVisualContext, gammaLineage),
      ).toBe(true);
      expect(gammaHost.material.opacity).toBeCloseTo(1, 4);
      expect(labCtlHost.material.opacity).toBeCloseTo(0.62 * 0.24, 4);
      expect(
        store.updateInPlace(layout.nodes, initialVisualContext, null),
      ).toBe(true);
      expect(labCtlHost.material.opacity).toBeCloseTo(0.62, 4);

      mockImage.createdImages
        .find((item) => item.src === brokenHostUrl)!
        .onerror?.();
      expect(labCtlHost.material.map).toBe(labCtlFallbackTexture);

      const pendingImageBeforeRebuild = mockImage.createdImages.find(
        (item) => item.src === pendingHostUrl,
      )!;
      const fallbackVersionBeforeTelemetry = gammaFallbackTexture.version;
      const cpuUpdatedLayout = buildSampleTopologyLayout([
        { ...SAMPLE_TOPOLOGY_WORKERS[0], cpu_percent: 58 },
        SAMPLE_TOPOLOGY_WORKERS[1],
      ]);
      expect(
        store.updateInPlace(
          cpuUpdatedLayout.nodes,
          buildVisualContext(darkPalette, {
            thumbnails: new Map([[gammaId, pendingHostUrl]]),
          }),
          null,
        ),
      ).toBe(true);
      expect(gammaFallbackTexture.version).toBe(fallbackVersionBeforeTelemetry);

      const windowsLightLayout = buildSampleTopologyLayout([
        { ...SAMPLE_TOPOLOGY_WORKERS[0], os: "windows" },
        { ...SAMPLE_TOPOLOGY_WORKERS[1], available: true },
      ]);
      const lightContext = buildVisualContext(lightPalette, {
        hubStatusSummary: "4/4 online",
        thumbnails: new Map([[gammaId, pendingHostUrl]]),
      });
      expect(
        store.updateInPlace(
          windowsLightLayout.nodes,
          lightContext,
          gammaLineage,
        ),
      ).toBe(true);
      expect(gammaFallbackTexture.version).toBeGreaterThan(
        fallbackVersionBeforeTelemetry,
      );
      expect(
        `#${(gammaSocket.material as THREE.MeshBasicMaterial).color.getHexString()}`,
      ).toBe(resolveWorkerOsAccent("windows", lightPalette));
      expect(
        `#${(gammaStem.material as THREE.LineBasicMaterial).color.getHexString()}`,
      ).toBe(resolveWorkerOsAccent("windows", lightPalette));
      const cameraGroup = findNodeGroup(store.group, entryNodeId("cam131"));
      expectNodeRoleOpacities(labCtlGroup, WORKER_BASE_OPACITIES, 0.24);
      expectNodeRoleOpacities(cameraGroup, ENTRY_BASE_OPACITIES, 0.24);
      expectNodeRoleOpacities(gammaGroup, WORKER_BASE_OPACITIES, 1);

      const labCtlLineage = resolveTopologyLineage(
        labCtlId,
        windowsLightLayout.links,
      );
      expect(
        store.updateInPlace(
          windowsLightLayout.nodes,
          lightContext,
          labCtlLineage,
        ),
      ).toBe(true);
      expectNodeRoleOpacities(gammaGroup, WORKER_BASE_OPACITIES, 0.24);
      expectNodeRoleOpacities(cameraGroup, ENTRY_BASE_OPACITIES, 0.24);
      expectNodeRoleOpacities(labCtlGroup, WORKER_BASE_OPACITIES, 1);
      expect(
        store.updateInPlace(
          windowsLightLayout.nodes,
          lightContext,
          labCtlLineage,
        ),
      ).toBe(false);

      onVisualMutated.mockClear();
      store.rebuild(layout.nodes, buildVisualContext(darkPalette), null);
      expect(pendingImageBeforeRebuild.onload).toBeNull();
      expect(onVisualMutated).not.toHaveBeenCalled();

      const disposePendingUrl = "data:image/png;base64,dispose-pending-host";
      store.rebuild(
        [layout.nodeById.get(gammaId)!],
        buildVisualContext(darkPalette, {
          thumbnails: new Map([[gammaId, disposePendingUrl]]),
        }),
        null,
      );
      const disposePendingImage = mockImage.createdImages.find(
        (item) => item.src === disposePendingUrl,
      )!;
      store.dispose();
      expect(disposePendingImage.onload).toBeNull();
      expect(onVisualMutated).not.toHaveBeenCalled();
      store.rebuild(layout.nodes, buildVisualContext(darkPalette), null);
      expect(store.group.children).toHaveLength(0);
      expect(
        store.updateInPlace(
          layout.nodes,
          buildVisualContext(lightPalette),
          null,
        ),
      ).toBe(false);

      HTMLCanvasElement.prototype.getContext = vi.fn(
        () => null,
      ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const headlessMutated = vi.fn();
      const headlessStore = createTopologyNodeVisualStore({
        maxAnisotropy: 4,
        onVisualMutated: headlessMutated,
      });
      try {
        const headlessUrl = "data:image/png;base64,headless-host";
        headlessStore.rebuild(
          [layout.nodeById.get(gammaId)!],
          buildVisualContext(darkPalette, {
            thumbnails: new Map([[gammaId, headlessUrl]]),
          }),
          null,
        );
        const headlessHost = findSpriteByRole(
          findNodeGroup(headlessStore.group, gammaId),
          "worker-host",
        );
        expect(headlessHost.visible).toBe(false);
        mockImage.createdImages
          .find((item) => item.src === headlessUrl)!
          .onload?.();
        expect(headlessHost.visible).toBe(true);
        expect(headlessMutated).toHaveBeenCalledTimes(1);
      } finally {
        headlessStore.dispose();
      }
    } finally {
      store.dispose();
      mockImage.restore();
    }
  });

  it("skips entry fallback icon repaints on label, subtitle, and compact updates while repainting on online, theme, identity, and category changes", () => {
    const mockImage = installMockImage();
    const store = createTopologyNodeVisualStore({
      maxAnisotropy: 4,
      onVisualMutated: vi.fn(),
    });
    try {
      const darkPalette = resolveTopologyThemePalette(true, "physical");
      const lightPalette = resolveTopologyThemePalette(false, "physical");
      const sensorEntryId = "gamma:sensor";
      const sensorNodeId = entryNodeId(sensorEntryId);
      const buildDeviceNode = (
        deviceType: string,
        description: string,
        online: boolean,
      ) =>
        buildSampleTopologyLayout(SAMPLE_TOPOLOGY_WORKERS, [
          {
            id: sensorEntryId,
            device: {
              device_id: sensorEntryId,
              device_type: deviceType,
              description,
              online,
              actions: [],
              last_status: null,
            },
          },
        ]).nodeById.get(sensorNodeId)!;
      const buildCameraNode = (description: string) =>
        buildSampleTopologyLayout(SAMPLE_TOPOLOGY_WORKERS, [
          { id: sensorEntryId, camera: { id: sensorEntryId, description } },
        ]).nodeById.get(sensorNodeId)!;

      const initialNode = buildDeviceNode(
        "custom.sensor_alpha",
        "Bench Sensor Alpha",
        true,
      );
      store.rebuild([initialNode], buildVisualContext(darkPalette), null);

      const sensorGroup = findNodeGroup(store.group, sensorNodeId);
      const fallbackTexture = findSpriteByRole(sensorGroup, "entry-icon")
        .material.map!;
      const labelTexture = findSpriteByRole(sensorGroup, "entry-label").material
        .map!;
      const initialFallbackVersion = fallbackTexture.version;
      const initialLabelVersion = labelTexture.version;
      const expectUpdateInPlace = (
        node: ReturnType<typeof buildDeviceNode>,
        context: TopologyNodeVisualContext,
      ) => expect(store.updateInPlace([node], context, null)).toBe(true);

      const renamedNode = buildDeviceNode(
        "custom.sensor_beta",
        "Bench Sensor Beta",
        true,
      );
      expectUpdateInPlace(renamedNode, buildVisualContext(darkPalette));
      expect(labelTexture.version).toBeGreaterThan(initialLabelVersion);
      expect(fallbackTexture.version).toBe(initialFallbackVersion);

      const labelVersionBeforeCompact = labelTexture.version;
      expectUpdateInPlace(
        renamedNode,
        buildVisualContext(darkPalette, { compact: true }),
      );
      expect(labelTexture.version).toBeGreaterThan(labelVersionBeforeCompact);
      expect(fallbackTexture.version).toBe(initialFallbackVersion);

      const offlineNode = buildDeviceNode(
        "custom.sensor_beta",
        "Bench Sensor Beta",
        false,
      );
      expectUpdateInPlace(
        offlineNode,
        buildVisualContext(darkPalette, { compact: true }),
      );
      expect(fallbackTexture.version).toBeGreaterThan(initialFallbackVersion);
      const versionAfterOffline = fallbackTexture.version;

      expectUpdateInPlace(
        offlineNode,
        buildVisualContext(lightPalette, { compact: true }),
      );
      expect(fallbackTexture.version).toBeGreaterThan(versionAfterOffline);
      const versionAfterTheme = fallbackTexture.version;

      const manufacturerNode = buildDeviceNode(
        "elite.es66",
        "Elite ES66",
        false,
      );
      expectUpdateInPlace(
        manufacturerNode,
        buildVisualContext(lightPalette, { compact: true }),
      );
      expect(fallbackTexture.version).toBeGreaterThan(versionAfterTheme);
      const versionAfterIdentity = fallbackTexture.version;

      expectUpdateInPlace(
        buildCameraNode("Converted Camera"),
        buildVisualContext(lightPalette, { compact: true }),
      );
      expect(fallbackTexture.version).toBeGreaterThan(versionAfterIdentity);
    } finally {
      store.dispose();
      mockImage.restore();
    }
  });
});
