// @vitest-environment jsdom
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { entryNodeId, workerNodeId } from "../laboratoryTopologyLayout";
import { computePresetCameraPose } from "./topologyCamera";
import { mountTopologyScene } from "./topologySceneController";
import {
  buildSampleTopologyLayout,
  buildTopologySyncState,
  collectDisposableObjects,
  collectLinkTubeGeometries,
  createFakeCanvasContext,
  dispatchPointer,
  findHaloSprites,
  findLineByRole,
  findNodeGroup,
  findSpriteByRole,
  induceOrbitMomentum,
  installRafHarness,
  SAMPLE_TOPOLOGY_ENTRIES,
  SAMPLE_TOPOLOGY_WORKERS,
  stubCanvasRect,
  withContainer,
  type FakeWebGLRendererRecord,
  type RafHarness,
} from "./topologyTestFixtures";
import {
  resolveTopologyThemePalette,
  resolveWorkerOsAccent,
} from "./topologyTheme";

const rendererState = vi.hoisted(() => ({
  records: [] as FakeWebGLRendererRecord[],
  shouldThrow: false,
}));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  class FakeWebGLRenderer {
    readonly domElement = document.createElement("canvas");
    readonly capabilities = {
      getMaxAnisotropy: () => 4,
    };
    readonly render = vi.fn((scene: THREE.Scene, camera: THREE.Camera) => {
      this.record.lastScene = scene;
      this.record.lastCamera = camera as THREE.PerspectiveCamera;
    });
    readonly setSize = vi.fn();
    readonly setPixelRatio = vi.fn();
    readonly dispose = vi.fn();
    readonly forceContextLoss = vi.fn();
    private readonly record: FakeWebGLRendererRecord;

    constructor() {
      if (rendererState.shouldThrow) {
        throw new Error("WebGL context creation failed");
      }
      this.record = {
        domElement: this.domElement,
        render: this.render,
        setSize: this.setSize,
        setPixelRatio: this.setPixelRatio,
        dispose: this.dispose,
        forceContextLoss: this.forceContextLoss,
        lastScene: null,
        lastCamera: null,
      };
      rendererState.records.push(this.record);
    }
  }
  return {
    ...actual,
    WebGLRenderer: FakeWebGLRenderer,
  };
});

describe("mountTopologyScene lifecycle, sync, context loss, and disposal", () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalWebGLRenderingContext = globalThis.WebGLRenderingContext;
  let raf: RafHarness | null = null;

  beforeEach(() => {
    rendererState.records.length = 0;
    rendererState.shouldThrow = false;
    HTMLCanvasElement.prototype.getContext = vi.fn(() =>
      createFakeCanvasContext(),
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    globalThis.WebGLRenderingContext =
      function MockWebGLRenderingContext() {} as unknown as typeof WebGLRenderingContext;
  });

  afterEach(() => {
    raf?.restore();
    raf = null;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    globalThis.WebGLRenderingContext = originalWebGLRenderingContext;
  });

  it("returns null when WebGLRenderingContext is unavailable or WebGLRenderer construction throws", () => {
    raf = installRafHarness();
    withContainer((container) => {
      globalThis.WebGLRenderingContext =
        undefined as unknown as typeof WebGLRenderingContext;
      expect(
        mountTopologyScene(
          container,
          buildTopologySyncState(),
          { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
          "oblique",
          { width: 800, height: 420 },
        ),
      ).toBeNull();

      globalThis.WebGLRenderingContext =
        function MockWebGLRenderingContext() {} as unknown as typeof WebGLRenderingContext;
      const sentinel = document.createElement("span");
      container.appendChild(sentinel);
      rendererState.shouldThrow = true;
      expect(
        mountTopologyScene(
          container,
          buildTopologySyncState(),
          { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
          "oblique",
          { width: 800, height: 420 },
        ),
      ).toBeNull();
      expect(container.childElementCount).toBe(0);
      expect(rendererState.records.length).toBe(0);
      expect(raf!.pendingCount()).toBe(0);
    });
  });

  it("sizes once on mount with initialSize, keeps zero rAF when paused, and makes dispose idempotent", () => {
    raf = installRafHarness();
    const observedDamping: boolean[] = [];
    const originalUpdate = OrbitControls.prototype.update;
    const updateSpy = vi
      .spyOn(OrbitControls.prototype, "update")
      .mockImplementation(function (
        this: OrbitControls,
        deltaTime?: number | null,
      ) {
        observedDamping.push(this.enableDamping);
        return originalUpdate.call(this, deltaTime);
      });
    try {
      withContainer((container) => {
        const controller = mountTopologyScene(
          container,
          buildTopologySyncState({
            reducedMotion: true,
            animationActive: false,
          }),
          { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
          "oblique",
          { width: 800, height: 420 },
        )!;
        const record = rendererState.records[0];
        try {
          expect(record.setSize).toHaveBeenCalledTimes(1);
          expect(record.setSize).toHaveBeenCalledWith(800, 420, false);
          expect(record.render).toHaveBeenCalledTimes(1);
          expect(raf!.pendingCount()).toBe(0);
          expect(observedDamping.every((damping) => damping === false)).toBe(
            true,
          );

          controller.resize(800, 420);
          expect(record.render).toHaveBeenCalledTimes(1);
        } finally {
          controller.dispose();
        }
        expect(record.forceContextLoss).toHaveBeenCalledTimes(1);
        expect(record.dispose).toHaveBeenCalledTimes(1);
        expect(container.childElementCount).toBe(0);

        controller.dispose();
        controller.sync(buildTopologySyncState({ dark: false }));
        controller.resize(640, 360);
        controller.setViewPreset("top", false);
        controller.zoomBy(0.8, false);
        controller.fitView(false);
        expect(record.forceContextLoss).toHaveBeenCalledTimes(1);
        expect(record.dispose).toHaveBeenCalledTimes(1);
        expect(record.render).toHaveBeenCalledTimes(1);
        expect(raf!.pendingCount()).toBe(0);
      });
    } finally {
      updateSpy.mockRestore();
    }
  });

  it("defers initial rendering when initialSize is omitted until resize supplies viewport dimensions", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
      )!;
      try {
        const record = rendererState.records[0];
        expect(record.setSize).not.toHaveBeenCalled();
        expect(record.render).not.toHaveBeenCalled();

        controller.resize(800, 420);
        expect(record.setSize).toHaveBeenCalledWith(800, 420, false);
        expect(record.render).toHaveBeenCalledTimes(1);
      } finally {
        controller.dispose();
      }
    });
  });

  it("updates worker badge compact sizing in place on resize without rebuilding node objects or link TubeGeometries", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
        { width: 800, height: 420 },
      )!;
      try {
        const record = rendererState.records[0];
        const scene = record.lastScene!;
        const nodeRoot = scene.getObjectByName("opensdl-topology-nodes")!;
        const initialChildren = [...nodeRoot.children];
        const initialTubeGeometries = collectLinkTubeGeometries(scene);
        const workerGroup = findNodeGroup(scene, workerNodeId("gamma"));
        const workerBadge = findSpriteByRole(workerGroup, "worker-badge");
        const wideBadgeHeight = workerBadge.scale.y;

        controller.resize(520, 320);
        expect(nodeRoot.children).toEqual(initialChildren);
        expect(collectLinkTubeGeometries(scene)).toEqual(initialTubeGeometries);
        expect(workerBadge.scale.y).toBeLessThan(wideBadgeHeight);

        controller.resize(800, 420);
        expect(nodeRoot.children).toEqual(initialChildren);
        expect(collectLinkTubeGeometries(scene)).toEqual(initialTubeGeometries);
        expect(workerBadge.scale.y).toBe(wideBadgeHeight);
      } finally {
        controller.dispose();
      }
    });
  });

  it("syncs hover lineage, telemetry, and theme toggles in place via a single static frame and disposes replaced baseplate resources", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
        { width: 800, height: 420 },
      )!;
      try {
        const record = rendererState.records[0];
        const scene = record.lastScene!;
        const nodeRoot = scene.getObjectByName("opensdl-topology-nodes")!;
        const initialRobotGroup = findNodeGroup(
          scene,
          entryNodeId("gamma:robot-arm"),
        );
        const labCtlGroup = findNodeGroup(scene, workerNodeId("lab-ctl"));
        const labCtlHost = findSpriteByRole(labCtlGroup, "worker-host");
        const labCtlBadge = findSpriteByRole(labCtlGroup, "worker-badge");
        const robotIcon = findSpriteByRole(initialRobotGroup, "entry-icon");
        const linkGroup = scene.getObjectByName("opensdl-topology-links")!;
        const collectLinkUniforms = () =>
          linkGroup.children
            .filter((child): child is THREE.Mesh => child instanceof THREE.Mesh)
            .map((mesh) => (mesh.material as THREE.ShaderMaterial).uniforms);

        const renderCountBeforeHover = record.render.mock.calls.length;
        controller.sync(
          buildTopologySyncState({
            hoveredNodeId: entryNodeId("gamma:robot-arm"),
            reducedMotion: true,
            animationActive: false,
          }),
        );
        expect(raf!.pendingCount()).toBe(1);
        raf!.flushOne(16);
        expect(raf!.pendingCount()).toBe(0);
        expect(record.render.mock.calls.length).toBeGreaterThan(
          renderCountBeforeHover,
        );
        expect(robotIcon.material.opacity).toBeCloseTo(1, 4);
        expect(labCtlHost.material.opacity).toBeCloseTo(0.62 * 0.24, 4);
        expect(labCtlBadge.material.opacity).toBeCloseTo(0.24, 4);
        const hoveredLinkUniforms = collectLinkUniforms();
        const highlightedUniforms = hoveredLinkUniforms.filter(
          (uniforms) => uniforms.uHighlighted.value === 1,
        );
        const dimmedUniforms = hoveredLinkUniforms.filter(
          (uniforms) => uniforms.uHighlighted.value === 0,
        );
        expect(highlightedUniforms.length).toBe(2);
        expect(dimmedUniforms.length).toBe(hoveredLinkUniforms.length - 2);
        for (const uniforms of highlightedUniforms) {
          expect(uniforms.uOpacity.value).toBeGreaterThan(0.8);
        }
        for (const uniforms of dimmedUniforms) {
          expect(uniforms.uOpacity.value).toBeLessThan(0.2);
        }

        controller.sync(
          buildTopologySyncState({
            hoveredNodeId: workerNodeId("lab-ctl"),
            reducedMotion: true,
            animationActive: false,
          }),
        );
        expect(raf!.pendingCount()).toBe(1);
        raf!.flushOne(20);
        expect(raf!.pendingCount()).toBe(0);
        expect(labCtlHost.material.opacity).toBeCloseTo(0.62, 4);
        expect(robotIcon.material.opacity).toBeCloseTo(0.24, 4);

        const renderCountBeforeSameLineageHover =
          record.render.mock.calls.length;
        controller.sync(
          buildTopologySyncState({
            hoveredNodeId: entryNodeId("lab-ctl:qpcr"),
            reducedMotion: true,
            animationActive: false,
          }),
        );
        expect(raf!.pendingCount()).toBe(0);
        expect(record.render.mock.calls.length).toBe(
          renderCountBeforeSameLineageHover,
        );

        const tubeGeometriesBeforeInPlaceOsSync =
          collectLinkTubeGeometries(scene);
        const darkPalette = resolveTopologyThemePalette(true, "physical");
        const expectedMacosHex = new THREE.Color(
          resolveWorkerOsAccent("macos", darkPalette),
        ).getHexString();
        const expectedUbuntuHex = new THREE.Color(
          resolveWorkerOsAccent("ubuntu", darkPalette),
        ).getHexString();

        controller.sync(
          buildTopologySyncState({
            layout: buildSampleTopologyLayout([
              { ...SAMPLE_TOPOLOGY_WORKERS[0], os: "macos", cpu_percent: 78 },
              SAMPLE_TOPOLOGY_WORKERS[1],
            ]),
            reducedMotion: true,
            animationActive: false,
          }),
        );
        expect(raf!.pendingCount()).toBe(1);
        raf!.flushOne(32);
        expect(raf!.pendingCount()).toBe(0);
        expect(findNodeGroup(scene, entryNodeId("gamma:robot-arm"))).toBe(
          initialRobotGroup,
        );
        expect(robotIcon.material.opacity).toBeCloseTo(1, 4);
        expect(labCtlHost.material.opacity).toBeCloseTo(0.62, 4);
        expect(labCtlBadge.material.opacity).toBeCloseTo(1, 4);
        expect(collectLinkTubeGeometries(scene)).toEqual(
          tubeGeometriesBeforeInPlaceOsSync,
        );
        const clearedLinkUniforms = collectLinkUniforms();
        for (const uniforms of clearedLinkUniforms) {
          expect(uniforms.uHighlighted.value).toBe(0);
        }
        const linkEndHexes = clearedLinkUniforms.map((uniforms) =>
          (uniforms.uEndColor.value as THREE.Color).getHexString(),
        );
        const linkStartHexes = clearedLinkUniforms.map((uniforms) =>
          (uniforms.uStartColor.value as THREE.Color).getHexString(),
        );
        expect(linkEndHexes).toContain(expectedMacosHex);
        expect(linkStartHexes).toContain(expectedMacosHex);
        expect(linkEndHexes).not.toContain(expectedUbuntuHex);

        const initialBaseplate = scene.getObjectByName(
          "opensdl-radar-point-cloud",
        )!;
        const baseplateResources = collectDisposableObjects(initialBaseplate);
        const geometrySpies = [...baseplateResources.geometries].map(
          (geometry) => vi.spyOn(geometry, "dispose"),
        );
        const materialSpies = [...baseplateResources.materials].map(
          (material) => vi.spyOn(material, "dispose"),
        );
        const childrenBeforeThemeToggle = [...nodeRoot.children];
        const tubeGeometriesBeforeThemeToggle =
          collectLinkTubeGeometries(scene);
        const expectedLightPalette = resolveTopologyThemePalette(
          false,
          "physical",
        );

        controller.sync(
          buildTopologySyncState({
            dark: false,
            reducedMotion: true,
            animationActive: false,
          }),
        );
        expect(raf!.pendingCount()).toBe(1);
        raf!.flushOne(48);
        expect(raf!.pendingCount()).toBe(0);
        expect((scene.background as THREE.Color).getHexString()).toBe(
          new THREE.Color(expectedLightPalette.backgroundHex).getHexString(),
        );
        expect(nodeRoot.children).toEqual(childrenBeforeThemeToggle);
        expect(collectLinkTubeGeometries(scene)).toEqual(
          tubeGeometriesBeforeThemeToggle,
        );
        expect(geometrySpies.length).toBeGreaterThan(0);
        for (const spy of geometrySpies) {
          expect(spy).toHaveBeenCalledTimes(1);
        }
        for (const spy of materialSpies) {
          expect(spy).toHaveBeenCalledTimes(1);
        }
        const haloSprites = findHaloSprites(scene);
        expect(haloSprites.length).toBeGreaterThan(0);
        for (const sprite of haloSprites) {
          expect(sprite.material.blending).toBe(THREE.NormalBlending);
        }
      } finally {
        controller.dispose();
      }
    });
  });

  it("rebuilds with virtual palette and virtual hub icon on physical-to-virtual switch while disposing replaced graph resources", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          dark: false,
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
        { width: 800, height: 420 },
      )!;
      try {
        const record = rendererState.records[0];
        const scene = record.lastScene!;
        const initialLinkTubes = collectLinkTubeGeometries(scene);
        const tubeDisposeSpies = initialLinkTubes.map((geometry) =>
          vi.spyOn(geometry, "dispose"),
        );
        const expectedVirtualPalette = resolveTopologyThemePalette(
          false,
          "virtual",
        );
        const expectedHubAccentHex = new THREE.Color(
          expectedVirtualPalette.hubAccent,
        ).getHexString();

        controller.sync(
          buildTopologySyncState({
            layout: buildSampleTopologyLayout(
              SAMPLE_TOPOLOGY_WORKERS,
              SAMPLE_TOPOLOGY_ENTRIES,
              "virtual",
            ),
            dark: false,
            reducedMotion: true,
            animationActive: false,
          }),
        );
        expect(raf!.pendingCount()).toBe(1);
        raf!.flushOne(64);
        expect(raf!.pendingCount()).toBe(0);

        for (const spy of tubeDisposeSpies) {
          expect(spy).toHaveBeenCalledTimes(1);
        }
        const hubGroup = findNodeGroup(scene, "hub");
        const hubStem = findLineByRole(hubGroup, "drop-stem");
        expect(
          (hubStem.material as THREE.LineBasicMaterial).color.getHexString(),
        ).toBe(expectedHubAccentHex);
        const hubIcon = findSpriteByRole(hubGroup, "hub-icon");
        expect(hubIcon.visible).toBe(true);
        expect(hubIcon.material.map).toBeInstanceOf(THREE.CanvasTexture);

        const linkGroup = scene.getObjectByName("opensdl-topology-links")!;
        const shaderMaterials = linkGroup.children
          .filter((child): child is THREE.Mesh => child instanceof THREE.Mesh)
          .map((mesh) => mesh.material as THREE.ShaderMaterial);
        const startColors = shaderMaterials.map((material) =>
          (material.uniforms.uStartColor.value as THREE.Color).getHexString(),
        );
        const endColors = shaderMaterials.map((material) =>
          (material.uniforms.uEndColor.value as THREE.Color).getHexString(),
        );
        expect(startColors).toContain(expectedHubAccentHex);
        expect(endColors).toContain(
          new THREE.Color(
            resolveWorkerOsAccent("ubuntu", expectedVirtualPalette),
          ).getHexString(),
        );
        expect(endColors).toContain(
          new THREE.Color(
            expectedVirtualPalette.deviceLinkColor,
          ).getHexString(),
        );
      } finally {
        controller.dispose();
      }
    });
  });

  it("stops rAF and snaps active camera transitions when reducedMotion flips from false to true, and preserves pose across pause/resume", () => {
    raf = installRafHarness();
    let fakeNowMs = 10000;
    const nowSpy = vi
      .spyOn(performance, "now")
      .mockImplementation(() => fakeNowMs);
    try {
      withContainer((container) => {
        const layout = buildSampleTopologyLayout();
        const controller = mountTopologyScene(
          container,
          buildTopologySyncState({
            layout,
            reducedMotion: false,
            animationActive: true,
          }),
          { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
          "oblique",
          { width: 800, height: 420 },
        )!;
        try {
          const record = rendererState.records[0];
          const canvas = record.domElement;
          stubCanvasRect(canvas);
          expect(raf!.pendingCount()).toBe(1);

          const expectedTopPose = computePresetCameraPose(
            layout.rings,
            "top",
            800,
            420,
          );
          fakeNowMs = 10100;
          controller.setViewPreset("top", true);
          raf!.flushOne(10130);
          expect(
            record.lastCamera!.position.distanceTo(expectedTopPose.position),
          ).toBeGreaterThan(1);

          controller.sync(
            buildTopologySyncState({
              layout,
              reducedMotion: true,
              animationActive: true,
            }),
          );
          expect(
            record.lastCamera!.position.distanceTo(expectedTopPose.position),
          ).toBeLessThan(0.01);
          expect(raf!.pendingCount()).toBe(1);
          raf!.flushOne(10160);
          expect(raf!.pendingCount()).toBe(0);

          controller.sync(
            buildTopologySyncState({
              layout,
              reducedMotion: false,
              animationActive: true,
            }),
          );
          induceOrbitMomentum(canvas, () => raf!.flushOne(10200));
          const poseBeforePause = record.lastCamera!.position.clone();
          controller.sync(
            buildTopologySyncState({
              layout,
              reducedMotion: false,
              animationActive: false,
            }),
          );
          expect(raf!.pendingCount()).toBe(1);
          raf!.flushOne(10240);
          expect(raf!.pendingCount()).toBe(0);
          expect(
            record.lastCamera!.position.distanceTo(poseBeforePause),
          ).toBeLessThan(0.01);

          controller.sync(
            buildTopologySyncState({
              layout,
              reducedMotion: false,
              animationActive: true,
            }),
          );
          expect(raf!.pendingCount()).toBe(1);
          raf!.flushOne(10280);
          raf!.flushOne(10320);
          expect(
            record.lastCamera!.position.distanceTo(poseBeforePause),
          ).toBeLessThan(0.01);
        } finally {
          controller.dispose();
        }
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("suppresses rendering and pointer callbacks while contextLost, restores cleanly, and skips forceContextLoss when already lost", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const onSelectEntry = vi.fn();
      const onHoverNode = vi.fn();
      const onContextLost = vi.fn();
      const onContextRestored = vi.fn();
      const layout = buildSampleTopologyLayout();
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          layout,
          hoveredNodeId: entryNodeId("gamma:robot-arm"),
          reducedMotion: false,
          animationActive: true,
        }),
        {
          onSelectEntry,
          onHoverNode,
          onContextLost,
          onContextRestored,
        },
        "oblique",
        { width: 800, height: 420 },
      )!;
      const record = rendererState.records[0];
      const canvas = record.domElement;
      stubCanvasRect(canvas);
      try {
        onHoverNode.mockClear();
        const lostEvent = new Event("webglcontextlost", { cancelable: true });
        canvas.dispatchEvent(lostEvent);
        expect(lostEvent.defaultPrevented).toBe(true);
        expect(onContextLost).toHaveBeenCalledTimes(1);
        expect(onHoverNode).toHaveBeenCalledWith(null);
        expect(raf!.pendingCount()).toBe(0);

        record.render.mockClear();
        onHoverNode.mockClear();
        controller.sync(
          buildTopologySyncState({
            layout,
            dark: false,
            reducedMotion: false,
            animationActive: true,
          }),
        );
        controller.setViewPreset("top", false);
        controller.zoomBy(0.85, false);
        controller.fitView(false);
        dispatchPointer(canvas, "pointerdown", {
          pointerId: 1,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        dispatchPointer(canvas, "pointermove", {
          pointerId: 1,
          clientX: 202,
          clientY: 161,
        });
        dispatchPointer(canvas, "pointerup", {
          pointerId: 1,
          button: 0,
          clientX: 202,
          clientY: 161,
        });
        expect(record.render).not.toHaveBeenCalled();
        expect(raf!.pendingCount()).toBe(0);
        expect(onHoverNode).not.toHaveBeenCalled();
        expect(onSelectEntry).not.toHaveBeenCalled();

        canvas.dispatchEvent(new Event("webglcontextrestored"));
        expect(onContextRestored).toHaveBeenCalledTimes(1);
        expect(raf!.pendingCount()).toBe(1);

        canvas.dispatchEvent(
          new Event("webglcontextlost", { cancelable: true }),
        );
      } finally {
        controller.dispose();
      }
      expect(record.forceContextLoss).not.toHaveBeenCalled();
      expect(record.dispose).toHaveBeenCalledTimes(1);
    });
  });

  it("preserves deferred resize framing across context loss, cancels queued static frames in renderNow, and avoids rAF when onContextRestored disposes", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const layout = buildSampleTopologyLayout();
      const deferredController = mountTopologyScene(
        container,
        buildTopologySyncState({
          layout,
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
      )!;
      try {
        const deferredRecord = rendererState.records[0];
        const deferredCanvas = deferredRecord.domElement;
        deferredCanvas.dispatchEvent(
          new Event("webglcontextlost", { cancelable: true }),
        );
        deferredController.resize(800, 420);
        expect(deferredRecord.render).not.toHaveBeenCalled();

        deferredCanvas.dispatchEvent(new Event("webglcontextrestored"));
        expect(raf!.pendingCount()).toBe(1);
        raf!.flushOne(16);
        expect(deferredRecord.render).toHaveBeenCalledTimes(1);
        const expectedObliquePose = computePresetCameraPose(
          layout.rings,
          "oblique",
          800,
          420,
        );
        expect(
          deferredRecord.lastCamera!.position.distanceTo(
            expectedObliquePose.position,
          ),
        ).toBeLessThan(0.01);

        deferredRecord.render.mockClear();
        deferredController.sync(
          buildTopologySyncState({
            layout,
            hoveredNodeId: entryNodeId("gamma:robot-arm"),
            reducedMotion: true,
            animationActive: false,
          }),
        );
        expect(raf!.pendingCount()).toBe(1);
        deferredController.fitView(false);
        expect(deferredRecord.render).toHaveBeenCalledTimes(1);
        expect(raf!.pendingCount()).toBe(0);
        raf!.flushOne(32);
        expect(deferredRecord.render).toHaveBeenCalledTimes(1);
      } finally {
        deferredController.dispose();
      }

      let disposingController: ReturnType<typeof mountTopologyScene> = null;
      disposingController = mountTopologyScene(
        container,
        buildTopologySyncState({
          layout,
          reducedMotion: false,
          animationActive: true,
        }),
        {
          onSelectEntry: vi.fn(),
          onHoverNode: vi.fn(),
          onContextRestored() {
            disposingController?.dispose();
          },
        },
        "oblique",
        { width: 800, height: 420 },
      )!;
      try {
        const disposingRecord = rendererState.records[1];
        disposingRecord.domElement.dispatchEvent(
          new Event("webglcontextlost", { cancelable: true }),
        );
        expect(raf!.pendingCount()).toBe(0);
        disposingRecord.domElement.dispatchEvent(
          new Event("webglcontextrestored"),
        );
        expect(raf!.pendingCount()).toBe(0);
      } finally {
        disposingController.dispose();
      }
    });
  });

  it("disposes baseplate, link, and node GPU resources on controller.dispose()", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
        { width: 800, height: 420 },
      )!;
      const record = rendererState.records[0];
      const scene = record.lastScene!;
      const baseplateResources = collectDisposableObjects(
        scene.getObjectByName("opensdl-radar-point-cloud")!,
      );
      const linkResources = collectDisposableObjects(
        scene.getObjectByName("opensdl-topology-links")!,
      );
      const nodeResources = collectDisposableObjects(
        scene.getObjectByName("opensdl-topology-nodes")!,
      );
      const allGeometrySpies = [
        ...baseplateResources.geometries,
        ...linkResources.geometries,
        ...nodeResources.geometries,
      ].map((geometry) => vi.spyOn(geometry, "dispose"));
      const allMaterialSpies = [
        ...baseplateResources.materials,
        ...linkResources.materials,
        ...nodeResources.materials,
      ].map((material) => vi.spyOn(material, "dispose"));

      controller.dispose();
      expect(allGeometrySpies.length).toBeGreaterThan(0);
      expect(allMaterialSpies.length).toBeGreaterThan(0);
      for (const spy of allGeometrySpies) {
        expect(spy).toHaveBeenCalled();
      }
      for (const spy of allMaterialSpies) {
        expect(spy).toHaveBeenCalled();
      }
      expect(record.dispose).toHaveBeenCalledTimes(1);
    });
  });

  it("resizes co-hosted Hub label in place on compact toggle and cleanly rebuilds on control-plane promotion", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const dedicatedLayout = buildSampleTopologyLayout(
        SAMPLE_TOPOLOGY_WORKERS,
        SAMPLE_TOPOLOGY_ENTRIES,
        "physical",
      );
      const coHostedLayout = buildSampleTopologyLayout(
        [
          { ...SAMPLE_TOPOLOGY_WORKERS[0], control_plane: true },
          SAMPLE_TOPOLOGY_WORKERS[1],
        ],
        SAMPLE_TOPOLOGY_ENTRIES,
        "physical",
      );
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          layout: dedicatedLayout,
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
        { width: 800, height: 420 },
      )!;
      try {
        const record = rendererState.records[0];
        const scene = record.lastScene!;
        const dedicatedNodeResources = collectDisposableObjects(
          scene.getObjectByName("opensdl-topology-nodes")!,
        );
        const dedicatedMaterialSpies = [
          ...dedicatedNodeResources.materials,
        ].map((material) => vi.spyOn(material, "dispose"));

        controller.sync(
          buildTopologySyncState({
            layout: coHostedLayout,
            reducedMotion: true,
            animationActive: false,
          }),
        );
        for (const spy of dedicatedMaterialSpies) {
          expect(spy).toHaveBeenCalled();
        }

        const coHostedHubGroup = findNodeGroup(scene, "hub");
        const coHostedHubLabel = findSpriteByRole(
          coHostedHubGroup,
          "hub-label",
        );
        expect(coHostedHubLabel.scale.y).toBeCloseTo(18.5, 4);

        controller.resize(400, 320);
        expect(findNodeGroup(scene, "hub")).toBe(coHostedHubGroup);
        expect(coHostedHubLabel.scale.y).toBeCloseTo(17, 4);

        controller.resize(800, 420);
        expect(findNodeGroup(scene, "hub")).toBe(coHostedHubGroup);
        expect(coHostedHubLabel.scale.y).toBeCloseTo(18.5, 4);
      } finally {
        controller.dispose();
      }
    });
  });
});
