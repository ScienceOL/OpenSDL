// @vitest-environment jsdom
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  entryNodeId,
  resolveTopologyLineage,
  workerNodeId,
} from "../laboratoryTopologyLayout";
import { buildRadarPointCloudBaseplate } from "./radarPointCloud";
import {
  createTopologyLinksStore,
  type OpticalLinkUniforms,
} from "./topologyLinks";
import { createDisposableRegistry } from "./topologyResources";
import {
  buildSampleTopologyLayout,
  createFakeCanvasContext,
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

function collectTubeMeshes(group: THREE.Group): THREE.Mesh[] {
  return group.children.filter(
    (child): child is THREE.Mesh => child instanceof THREE.Mesh,
  );
}

function readOpticalUniforms(mesh: THREE.Mesh): OpticalLinkUniforms {
  expect(mesh.material).toBeInstanceOf(THREE.ShaderMaterial);
  return (mesh.material as THREE.ShaderMaterial)
    .uniforms as OpticalLinkUniforms;
}

function formatColorHex(color: THREE.Color): string {
  return `#${color.getHexString()}`;
}

function spyUniformValueWrites(uniform: THREE.IUniform<number>) {
  let currentValue = uniform.value;
  const writeSpy = vi.fn((nextValue: number) => {
    currentValue = nextValue;
  });
  Object.defineProperty(uniform, "value", {
    configurable: true,
    enumerable: true,
    get() {
      return currentValue;
    },
    set(nextValue: number) {
      writeSpy(nextValue);
    },
  });
  return writeSpy;
}

describe("radarPointCloud", () => {
  it("builds the dark physical baseplate with an SRGB soft-dot texture, advances rotation via tick, and disposes cleanly", () => {
    const layout = buildSampleTopologyLayout();
    const palette = resolveTopologyThemePalette(true, "physical");
    const registry = createDisposableRegistry();
    const result = buildRadarPointCloudBaseplate(
      layout.rings,
      palette,
      registry,
    );

    expect(result.pointCount).toBeGreaterThan(3000);
    const points = result.group.children.find(
      (child): child is THREE.Points => child instanceof THREE.Points,
    )!;
    const pointMaterial = points.material as THREE.PointsMaterial;
    const ringLoops = result.group.children.filter(
      (child): child is THREE.LineLoop => child instanceof THREE.LineLoop,
    );
    expect(points).toBeDefined();
    expect(pointMaterial.blending).toBe(THREE.AdditiveBlending);
    expect(ringLoops).toHaveLength(4);
    expect(registry.textures).toHaveLength(1);
    expect(registry.textures[0].colorSpace).toBe(THREE.SRGBColorSpace);
    expect(pointMaterial.map).toBe(registry.textures[0]);

    const initialRotationY = points.rotation.y;
    result.tick(0);
    result.tick(-1);
    expect(points.rotation.y).toBe(initialRotationY);

    result.tick(0.04);
    expect(points.rotation.y).toBeGreaterThan(initialRotationY);

    const disposeSpies = [
      ...registry.geometries.map((geometry) => vi.spyOn(geometry, "dispose")),
      ...registry.materials.map((material) => vi.spyOn(material, "dispose")),
      ...registry.textures.map((texture) => vi.spyOn(texture, "dispose")),
    ];
    registry.disposeAll();
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    expect(registry.geometries).toHaveLength(0);
    expect(registry.materials).toHaveLength(0);
    expect(registry.textures).toHaveLength(0);
  });

  it("builds light and virtual baseplates with matching blending and ring colors, and tolerates missing 2D canvas", () => {
    const layout = buildSampleTopologyLayout();
    const lightVirtualPalette = resolveTopologyThemePalette(false, "virtual");
    const lightRegistry = createDisposableRegistry();
    const lightResult = buildRadarPointCloudBaseplate(
      layout.rings,
      lightVirtualPalette,
      lightRegistry,
    );
    const lightPoints = lightResult.group.children.find(
      (child): child is THREE.Points => child instanceof THREE.Points,
    )!;
    const lightMaterial = lightPoints.material as THREE.PointsMaterial;
    const lightLoops = lightResult.group.children.filter(
      (child): child is THREE.LineLoop => child instanceof THREE.LineLoop,
    );
    expect(lightMaterial.blending).toBe(THREE.NormalBlending);
    expect(lightMaterial.opacity).toBeCloseTo(0.76, 4);
    expect(lightMaterial.size).toBeCloseTo(2.6, 4);
    expect(lightRegistry.textures[0].colorSpace).toBe(THREE.SRGBColorSpace);
    expect(
      (lightLoops[0].material as THREE.LineBasicMaterial).color.getHex(),
    ).toBe(lightVirtualPalette.ringColors[0]);
    lightRegistry.disposeAll();

    const darkVirtualPalette = resolveTopologyThemePalette(true, "virtual");
    const darkVirtualRegistry = createDisposableRegistry();
    const darkVirtualResult = buildRadarPointCloudBaseplate(
      layout.rings,
      darkVirtualPalette,
      darkVirtualRegistry,
    );
    const darkVirtualLoops = darkVirtualResult.group.children.filter(
      (child): child is THREE.LineLoop => child instanceof THREE.LineLoop,
    );
    expect(
      (darkVirtualLoops[0].material as THREE.LineBasicMaterial).color.getHex(),
    ).toBe(darkVirtualPalette.ringColors[0]);
    darkVirtualRegistry.disposeAll();

    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => null,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const noCanvasRegistry = createDisposableRegistry();
    const noCanvasResult = buildRadarPointCloudBaseplate(
      layout.rings,
      lightVirtualPalette,
      noCanvasRegistry,
    );
    const noCanvasPoints = noCanvasResult.group.children.find(
      (child): child is THREE.Points => child instanceof THREE.Points,
    )!;
    expect(noCanvasRegistry.textures).toHaveLength(0);
    expect((noCanvasPoints.material as THREE.PointsMaterial).map).toBeNull();
    noCanvasRegistry.disposeAll();
  });
});

describe("topologyLinks", () => {
  it("builds optical-fiber ShaderMaterial arcs with semantic gradients, deterministic phases, and zero InstancedMesh particles", () => {
    const store = createTopologyLinksStore();
    try {
      const layout = buildSampleTopologyLayout();
      const palette = resolveTopologyThemePalette(true, "physical");
      store.rebuild(layout.nodeById, layout.links, palette, null, true);

      expect(
        store.group.children.some(
          (child) => child instanceof THREE.InstancedMesh,
        ),
      ).toBe(false);
      const tubeMeshes = collectTubeMeshes(store.group);
      expect(tubeMeshes).toHaveLength(layout.links.length);

      const gammaWorkerIndex = layout.links.findIndex(
        (link) => link.target === workerNodeId("gamma"),
      );
      const robotArmIndex = layout.links.findIndex(
        (link) => link.target === entryNodeId("gamma:robot-arm"),
      );
      const cameraIndex = layout.links.findIndex(
        (link) => link.target === entryNodeId("cam131"),
      );
      const offlineWorkerIndex = layout.links.findIndex(
        (link) => link.target === workerNodeId("lab-ctl"),
      );

      const gammaGeometry = tubeMeshes[gammaWorkerIndex]
        .geometry as THREE.TubeGeometry;
      expect(gammaGeometry.parameters.tubularSegments).toBe(36);
      expect(gammaGeometry.parameters.radialSegments).toBe(8);
      expect(gammaGeometry.parameters.radius).toBeCloseTo(0.78, 4);

      const robotGeometry = tubeMeshes[robotArmIndex]
        .geometry as THREE.TubeGeometry;
      expect(robotGeometry.parameters.radius).toBeCloseTo(0.54, 4);

      const gammaMaterial = tubeMeshes[gammaWorkerIndex]
        .material as THREE.ShaderMaterial;
      expect(gammaMaterial.transparent).toBe(true);
      expect(gammaMaterial.depthWrite).toBe(false);
      expect(gammaMaterial.side).toBe(THREE.FrontSide);
      expect(gammaMaterial.blending).toBe(THREE.NormalBlending);

      const gammaUniforms = readOpticalUniforms(tubeMeshes[gammaWorkerIndex]);
      expect(formatColorHex(gammaUniforms.uStartColor.value)).toBe(
        palette.hubAccent,
      );
      expect(formatColorHex(gammaUniforms.uEndColor.value)).toBe(
        resolveWorkerOsAccent("ubuntu", palette),
      );
      expect(formatColorHex(gammaUniforms.uCoreColor.value)).toBe("#ffffff");
      expect(gammaUniforms.uPulseCount.value).toBe(2);
      expect("uTime" in gammaUniforms).toBe(false);
      expect("uPulseSpeed" in gammaUniforms).toBe(false);
      expect(gammaUniforms.uPulseIntensity.value).toBeGreaterThan(0);
      expect(gammaUniforms.uOnline.value).toBe(1);
      expect(gammaUniforms.uHighlighted.value).toBe(0);
      expect(gammaUniforms.uDark.value).toBe(1);

      const robotUniforms = readOpticalUniforms(tubeMeshes[robotArmIndex]);
      expect(formatColorHex(robotUniforms.uStartColor.value)).toBe(
        resolveWorkerOsAccent("ubuntu", palette),
      );
      expect(formatColorHex(robotUniforms.uEndColor.value)).toBe(
        palette.deviceLinkColor,
      );
      expect(robotUniforms.uPulseCount.value).toBe(1);

      const cameraUniforms = readOpticalUniforms(tubeMeshes[cameraIndex]);
      expect(formatColorHex(cameraUniforms.uStartColor.value)).toBe(
        palette.hubAccent,
      );
      expect(formatColorHex(cameraUniforms.uEndColor.value)).toBe(
        palette.cameraLinkColor,
      );

      const offlineUniforms = readOpticalUniforms(
        tubeMeshes[offlineWorkerIndex],
      );
      expect(formatColorHex(offlineUniforms.uStartColor.value)).toBe(
        palette.offlineLinkColor,
      );
      expect(formatColorHex(offlineUniforms.uEndColor.value)).toBe(
        palette.offlineLinkColor,
      );
      expect(formatColorHex(offlineUniforms.uCoreColor.value)).toBe("#cbd5e1");
      expect(offlineUniforms.uOnline.value).toBe(0);
      expect(offlineUniforms.uPulseIntensity.value).toBe(0);

      const firstPhases = tubeMeshes.map(
        (mesh) => readOpticalUniforms(mesh).uPulsePhase.value,
      );
      expect(new Set(firstPhases).size).toBe(firstPhases.length);
      for (const phase of firstPhases) {
        expect(phase).toBeGreaterThanOrEqual(0);
        expect(phase).toBeLessThan(1);
      }

      store.rebuild(layout.nodeById, layout.links, palette, null, true);
      const secondPhases = collectTubeMeshes(store.group).map(
        (mesh) => readOpticalUniforms(mesh).uPulsePhase.value,
      );
      expect(secondPhases).toEqual(firstPhases);
    } finally {
      store.dispose();
    }
  });

  it("updates hover lineage, online status, targetKind, and worker OS in place without rebuilding TubeGeometry", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = createTopologyLinksStore();
    try {
      const layout = buildSampleTopologyLayout();
      const palette = resolveTopologyThemePalette(true, "physical");
      store.rebuild(layout.nodeById, layout.links, palette, null, true);

      const tubeMeshesBefore = collectTubeMeshes(store.group);
      expect(tubeMeshesBefore).toHaveLength(layout.links.length);
      const geometriesBefore = tubeMeshesBefore.map((mesh) => mesh.geometry);

      const gammaLinkIndex = layout.links.findIndex(
        (link) => link.target === workerNodeId("gamma"),
      );
      const robotLinkIndex = layout.links.findIndex(
        (link) => link.target === entryNodeId("gamma:robot-arm"),
      );
      const cameraLinkIndex = layout.links.findIndex(
        (link) => link.target === entryNodeId("cam131"),
      );
      const qpcrLinkIndex = layout.links.findIndex(
        (link) => link.target === entryNodeId("lab-ctl:qpcr"),
      );

      const lineage = resolveTopologyLineage(
        workerNodeId("gamma"),
        layout.links,
      );
      expect(
        store.sync(layout.nodeById, layout.links, palette, lineage, true),
      ).toBe(true);
      expect(
        store.sync(layout.nodeById, layout.links, palette, lineage, true),
      ).toBe(false);

      const tubeMeshesAfter = collectTubeMeshes(store.group);
      expect(tubeMeshesAfter.map((mesh) => mesh.geometry)).toEqual(
        geometriesBefore,
      );
      const gammaUniforms = readOpticalUniforms(
        tubeMeshesAfter[gammaLinkIndex],
      );
      const robotUniforms = readOpticalUniforms(
        tubeMeshesAfter[robotLinkIndex],
      );
      const cameraUniforms = readOpticalUniforms(
        tubeMeshesAfter[cameraLinkIndex],
      );
      const offlineWorkerIndex = layout.links.findIndex(
        (link) => link.target === workerNodeId("lab-ctl"),
      );
      const offlineWorkerUniforms = readOpticalUniforms(
        tubeMeshesAfter[offlineWorkerIndex],
      );

      expect(gammaUniforms.uHighlighted.value).toBe(1);
      expect(gammaUniforms.uOpacity.value).toBeGreaterThan(0.9);
      expect(gammaUniforms.uPulseIntensity.value).toBeCloseTo(1.0, 4);
      expect(robotUniforms.uHighlighted.value).toBe(1);

      expect(cameraUniforms.uHighlighted.value).toBe(0);
      expect(cameraUniforms.uOpacity.value).toBeLessThan(0.3);
      expect(cameraUniforms.uPulseIntensity.value).toBe(0);
      expect(formatColorHex(cameraUniforms.uStartColor.value)).toBe(
        palette.dimmedLinkColor,
      );
      expect(formatColorHex(cameraUniforms.uEndColor.value)).toBe(
        palette.dimmedLinkColor,
      );

      const offlineLineage = resolveTopologyLineage(
        workerNodeId("lab-ctl"),
        layout.links,
      );
      expect(
        store.sync(
          layout.nodeById,
          layout.links,
          palette,
          offlineLineage,
          true,
        ),
      ).toBe(true);
      expect(offlineWorkerUniforms.uHighlighted.value).toBe(1);
      expect(offlineWorkerUniforms.uOpacity.value).toBeCloseTo(0.68, 4);
      expect(offlineWorkerUniforms.uPulseIntensity.value).toBe(0);
      const offlinePhaseBefore = offlineWorkerUniforms.uPulsePhase.value;
      store.tick(0.03, true);
      expect(offlineWorkerUniforms.uPulsePhase.value).toBe(offlinePhaseBefore);

      const flippedLinks = layout.links.map((link) =>
        link.target === entryNodeId("gamma:robot-arm")
          ? { ...link, targetKind: "camera" as const }
          : link,
      );
      expect(
        store.sync(layout.nodeById, flippedLinks, palette, null, true),
      ).toBe(true);
      expect(
        collectTubeMeshes(store.group).map((mesh) => mesh.geometry),
      ).toEqual(geometriesBefore);
      expect(formatColorHex(robotUniforms.uEndColor.value)).toBe(
        palette.cameraLinkColor,
      );

      expect(
        store.sync(layout.nodeById, layout.links, palette, null, true),
      ).toBe(true);
      expect(formatColorHex(robotUniforms.uEndColor.value)).toBe(
        palette.deviceLinkColor,
      );

      const windowsLayout = buildSampleTopologyLayout([
        { ...SAMPLE_TOPOLOGY_WORKERS[0], os: "windows" },
        SAMPLE_TOPOLOGY_WORKERS[1],
      ]);
      expect(
        store.sync(
          windowsLayout.nodeById,
          windowsLayout.links,
          palette,
          null,
          true,
        ),
      ).toBe(true);
      expect(
        store.sync(
          windowsLayout.nodeById,
          windowsLayout.links,
          palette,
          null,
          true,
        ),
      ).toBe(false);
      expect(
        collectTubeMeshes(store.group).map((mesh) => mesh.geometry),
      ).toEqual(geometriesBefore);
      expect(formatColorHex(gammaUniforms.uEndColor.value)).toBe(
        resolveWorkerOsAccent("windows", palette),
      );
      expect(formatColorHex(robotUniforms.uStartColor.value)).toBe(
        resolveWorkerOsAccent("windows", palette),
      );

      const updatedLinks = layout.links.map((link) =>
        link.target === entryNodeId("lab-ctl:qpcr")
          ? { ...link, online: true }
          : link,
      );
      expect(
        store.sync(layout.nodeById, updatedLinks, palette, null, false),
      ).toBe(true);
      expect(
        store.sync(layout.nodeById, updatedLinks, palette, null, false),
      ).toBe(false);
      const qpcrUniforms = readOpticalUniforms(tubeMeshesAfter[qpcrLinkIndex]);
      expect(qpcrUniforms.uOnline.value).toBe(1);
      expect(qpcrUniforms.uPulseIntensity.value).toBe(0);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      store.dispose();
      warnSpy.mockRestore();
    }
  });

  it("accumulates bounded C0-continuous uPulsePhase on active links, supports pause-to-resume, clamps delta, and recolors on theme switch", () => {
    const store = createTopologyLinksStore();
    try {
      const layout = buildSampleTopologyLayout();
      const darkPalette = resolveTopologyThemePalette(true, "physical");
      const lightPalette = resolveTopologyThemePalette(false, "physical");
      store.rebuild(layout.nodeById, layout.links, darkPalette, null, true);

      const tubeMeshes = collectTubeMeshes(store.group);
      const gammaLinkIndex = layout.links.findIndex(
        (link) => link.target === workerNodeId("gamma"),
      );
      const robotLinkIndex = layout.links.findIndex(
        (link) => link.target === entryNodeId("gamma:robot-arm"),
      );
      const cameraLinkIndex = layout.links.findIndex(
        (link) => link.target === entryNodeId("cam131"),
      );
      const offlineLinkIndex = layout.links.findIndex(
        (link) => link.target === workerNodeId("lab-ctl"),
      );
      const gammaUniforms = readOpticalUniforms(tubeMeshes[gammaLinkIndex]);
      const robotUniforms = readOpticalUniforms(tubeMeshes[robotLinkIndex]);
      const cameraUniforms = readOpticalUniforms(tubeMeshes[cameraLinkIndex]);
      const offlineUniforms = readOpticalUniforms(tubeMeshes[offlineLinkIndex]);
      const phaseWriteSpies = tubeMeshes.map((mesh) =>
        spyUniformValueWrites(readOpticalUniforms(mesh).uPulsePhase),
      );

      const gammaInitialPhase = gammaUniforms.uPulsePhase.value;
      const robotInitialPhase = robotUniforms.uPulsePhase.value;
      const offlineInitialPhase = offlineUniforms.uPulsePhase.value;

      store.tick(0.03, true);
      expect(gammaUniforms.uPulsePhase.value).toBeCloseTo(
        (gammaInitialPhase + 0.03 * 0.38 * 2) % 1,
        6,
      );
      expect(robotUniforms.uPulsePhase.value).toBeCloseTo(
        (robotInitialPhase + 0.03 * 0.28 * 1) % 1,
        6,
      );
      expect(offlineUniforms.uPulsePhase.value).toBe(offlineInitialPhase);
      expect(phaseWriteSpies[offlineLinkIndex]).not.toHaveBeenCalled();

      const phaseBeforeHover = gammaUniforms.uPulsePhase.value;
      const gammaLineage = resolveTopologyLineage(
        workerNodeId("gamma"),
        layout.links,
      );
      expect(
        store.sync(
          layout.nodeById,
          layout.links,
          darkPalette,
          gammaLineage,
          true,
        ),
      ).toBe(true);
      expect(gammaUniforms.uPulsePhase.value).toBe(phaseBeforeHover);

      for (const spy of phaseWriteSpies) {
        spy.mockClear();
      }
      const cameraPhaseBeforeDimTick = cameraUniforms.uPulsePhase.value;
      store.tick(0.03, true);
      expect(gammaUniforms.uPulsePhase.value).toBeCloseTo(
        (phaseBeforeHover + 0.03 * 0.38 * 1.32 * 2) % 1,
        6,
      );
      expect(cameraUniforms.uPulsePhase.value).toBe(cameraPhaseBeforeDimTick);
      expect(phaseWriteSpies[cameraLinkIndex]).not.toHaveBeenCalled();
      expect(phaseWriteSpies[offlineLinkIndex]).not.toHaveBeenCalled();

      const phaseBeforeInvalidTicks = gammaUniforms.uPulsePhase.value;
      for (const spy of phaseWriteSpies) {
        spy.mockClear();
      }
      store.tick(0, true);
      store.tick(-0.1, true);
      store.tick(Number.NaN, true);
      for (const spy of phaseWriteSpies) {
        expect(spy).not.toHaveBeenCalled();
      }
      expect(Number.isFinite(gammaUniforms.uPulsePhase.value)).toBe(true);
      expect(gammaUniforms.uPulsePhase.value).toBe(phaseBeforeInvalidTicks);

      const phaseBeforeClamped = gammaUniforms.uPulsePhase.value;
      store.tick(10, true);
      expect(gammaUniforms.uPulsePhase.value).toBeCloseTo(
        (phaseBeforeClamped + 0.05 * 0.38 * 1.32 * 2) % 1,
        6,
      );

      for (let stepIndex = 0; stepIndex < 30; stepIndex += 1) {
        store.tick(0.05, true);
      }
      expect(gammaUniforms.uPulsePhase.value).toBeGreaterThanOrEqual(0);
      expect(gammaUniforms.uPulsePhase.value).toBeLessThan(1);

      for (const spy of phaseWriteSpies) {
        spy.mockClear();
      }
      store.tick(0.03, false);
      store.tick(0.03, false);
      expect(gammaUniforms.uPulseIntensity.value).toBe(0);
      expect(robotUniforms.uPulseIntensity.value).toBe(0);
      for (const spy of phaseWriteSpies) {
        expect(spy).not.toHaveBeenCalled();
      }

      const phaseBeforeResume = gammaUniforms.uPulsePhase.value;
      store.tick(0.03, true);
      expect(gammaUniforms.uPulseIntensity.value).toBeCloseTo(1.0, 4);
      expect(robotUniforms.uPulseIntensity.value).toBeCloseTo(1.0, 4);
      expect(gammaUniforms.uPulsePhase.value).toBeCloseTo(
        (phaseBeforeResume + 0.03 * 0.38 * 1.32 * 2) % 1,
        6,
      );

      const allOfflineLinks = layout.links.map((link) => ({
        ...link,
        online: false,
      }));
      expect(
        store.sync(layout.nodeById, allOfflineLinks, darkPalette, null, true),
      ).toBe(true);
      for (const mesh of tubeMeshes) {
        const uniforms = readOpticalUniforms(mesh);
        expect(uniforms.uOnline.value).toBe(0);
        expect(uniforms.uPulseIntensity.value).toBe(0);
      }

      for (const spy of phaseWriteSpies) {
        spy.mockClear();
      }
      store.tick(0.03, true);
      store.tick(0.03, true);
      for (const spy of phaseWriteSpies) {
        expect(spy).not.toHaveBeenCalled();
      }

      const geometriesBeforeTheme = tubeMeshes.map((mesh) => mesh.geometry);
      expect(
        store.sync(layout.nodeById, layout.links, lightPalette, null, true),
      ).toBe(true);
      expect(
        collectTubeMeshes(store.group).map((mesh) => mesh.geometry),
      ).toEqual(geometriesBeforeTheme);
      expect(gammaUniforms.uDark.value).toBe(0);
      expect(formatColorHex(gammaUniforms.uStartColor.value)).toBe(
        lightPalette.hubAccent,
      );
      expect(formatColorHex(gammaUniforms.uEndColor.value)).toBe(
        resolveWorkerOsAccent("ubuntu", lightPalette),
      );
      expect(formatColorHex(gammaUniforms.uCoreColor.value)).toBe("#f8fafc");
      expect(formatColorHex(robotUniforms.uStartColor.value)).toBe(
        resolveWorkerOsAccent("ubuntu", lightPalette),
      );
      expect(formatColorHex(robotUniforms.uEndColor.value)).toBe(
        lightPalette.deviceLinkColor,
      );
      expect(formatColorHex(offlineUniforms.uCoreColor.value)).toBe("#e2e8f0");
    } finally {
      store.dispose();
    }
  });

  it("disposes every TubeGeometry and ShaderMaterial cleanly across repeated rebuild and dispose", () => {
    const store = createTopologyLinksStore();
    const layout = buildSampleTopologyLayout();
    const palette = resolveTopologyThemePalette(true, "physical");
    store.rebuild(layout.nodeById, layout.links, palette, null, true);

    const firstTubes = collectTubeMeshes(store.group);
    const firstTubeDisposeSpies = firstTubes.flatMap((mesh) => [
      vi.spyOn(mesh.geometry, "dispose"),
      vi.spyOn(mesh.material as THREE.Material, "dispose"),
    ]);

    store.rebuild(layout.nodeById, layout.links, palette, null, true);
    for (const spy of firstTubeDisposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    const secondTubes = collectTubeMeshes(store.group);
    expect(secondTubes).toHaveLength(layout.links.length);
    const secondTubeDisposeSpies = secondTubes.flatMap((mesh) => [
      vi.spyOn(mesh.geometry, "dispose"),
      vi.spyOn(mesh.material as THREE.Material, "dispose"),
    ]);

    store.dispose();
    expect(store.group.children).toHaveLength(0);
    for (const spy of secondTubeDisposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    store.dispose();
    for (const spy of secondTubeDisposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });

  it("tints co-hosted hub-to-entry links by control-plane OS accent and updates OS changes in place", () => {
    const store = createTopologyLinksStore();
    const darkPalette = resolveTopologyThemePalette(true, "physical");
    const coHostedUbuntuLayout = buildSampleTopologyLayout(
      [
        {
          id: "gamma",
          available: true,
          os: "ubuntu",
          control_plane: true,
          cpu_percent: 25,
        },
        {
          id: "lab-ctl",
          available: true,
          os: "windows",
          control_plane: false,
        },
      ],
      SAMPLE_TOPOLOGY_ENTRIES,
      "physical",
    );

    try {
      store.rebuild(
        coHostedUbuntuLayout.nodeById,
        coHostedUbuntuLayout.links,
        darkPalette,
        null,
        true,
      );
      const tubeMeshes = collectTubeMeshes(store.group);
      const geometriesBefore = tubeMeshes.map((mesh) => mesh.geometry);

      const hubToWorkerIndex = coHostedUbuntuLayout.links.findIndex(
        (link) => link.connectionKind === "hub-to-worker",
      );
      const hubToEntryIndex = coHostedUbuntuLayout.links.findIndex(
        (link) =>
          link.connectionKind === "hub-to-entry" &&
          link.target === entryNodeId("gamma:robot-arm"),
      );
      expect(hubToWorkerIndex).toBeGreaterThanOrEqual(0);
      expect(hubToEntryIndex).toBeGreaterThanOrEqual(0);

      const hubToWorkerUniforms = readOpticalUniforms(
        tubeMeshes[hubToWorkerIndex],
      );
      const hubToEntryUniforms = readOpticalUniforms(
        tubeMeshes[hubToEntryIndex],
      );
      expect(formatColorHex(hubToWorkerUniforms.uStartColor.value)).toBe(
        darkPalette.hubAccent,
      );
      expect(formatColorHex(hubToEntryUniforms.uStartColor.value)).toBe(
        resolveWorkerOsAccent("ubuntu", darkPalette),
      );

      const coHostedMacLayout = buildSampleTopologyLayout(
        [
          {
            id: "gamma",
            available: true,
            os: "macos",
            control_plane: true,
            cpu_percent: 25,
          },
          {
            id: "lab-ctl",
            available: true,
            os: "windows",
            control_plane: false,
          },
        ],
        SAMPLE_TOPOLOGY_ENTRIES,
        "physical",
      );
      expect(coHostedMacLayout.structureSignature).toBe(
        coHostedUbuntuLayout.structureSignature,
      );
      expect(
        store.sync(
          coHostedMacLayout.nodeById,
          coHostedMacLayout.links,
          darkPalette,
          null,
          true,
        ),
      ).toBe(true);
      expect(collectTubeMeshes(store.group).map((mesh) => mesh.geometry)).toEqual(
        geometriesBefore,
      );
      expect(formatColorHex(hubToWorkerUniforms.uStartColor.value)).toBe(
        darkPalette.hubAccent,
      );
      expect(formatColorHex(hubToEntryUniforms.uStartColor.value)).toBe(
        resolveWorkerOsAccent("macos", darkPalette),
      );

      const dedicatedLayout = buildSampleTopologyLayout(
        SAMPLE_TOPOLOGY_WORKERS,
        SAMPLE_TOPOLOGY_ENTRIES,
        "physical",
      );
      store.rebuild(
        dedicatedLayout.nodeById,
        dedicatedLayout.links,
        darkPalette,
        null,
        true,
      );
      const dedicatedTubes = collectTubeMeshes(store.group);
      const directCameraIndex = dedicatedLayout.links.findIndex(
        (link) =>
          link.connectionKind === "hub-to-entry" &&
          link.target === entryNodeId("cam131"),
      );
      expect(directCameraIndex).toBeGreaterThanOrEqual(0);
      expect(
        formatColorHex(
          readOpticalUniforms(dedicatedTubes[directCameraIndex]).uStartColor
            .value,
        ),
      ).toBe(darkPalette.hubAccent);
    } finally {
      store.dispose();
    }
  });
});
