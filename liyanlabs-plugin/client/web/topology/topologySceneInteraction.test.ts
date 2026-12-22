// @vitest-environment jsdom
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OsdlWorkerStatus } from "../../shared/contract";
import type { LaboratoryEntry } from "../../shared/core/laboratoryDevices";
import { entryNodeId, workerNodeId } from "../laboratoryTopologyLayout";
import { computePresetCameraPose } from "./topologyCamera";
import { mountTopologyScene } from "./topologySceneController";
import {
  buildSampleTopologyLayout,
  buildTopologySyncState,
  createFakeCanvasContext,
  dispatchPointer,
  findNodeGroup,
  findSpriteByRole,
  induceOrbitMomentum,
  installMockImage,
  installRafHarness,
  projectWorldToClient,
  SAMPLE_TOPOLOGY_ENTRIES,
  SAMPLE_TOPOLOGY_WORKERS,
  stubCanvasRect,
  withContainer,
  type FakeWebGLRendererRecord,
  type RafHarness,
} from "./topologyTestFixtures";

const rendererState = vi.hoisted(() => ({
  records: [] as FakeWebGLRendererRecord[],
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

function buildDenseTopologyLayout() {
  const denseWorkers: OsdlWorkerStatus[] = Array.from(
    { length: 6 },
    (_unused, index) => ({
      id: `node-${index + 1}`,
      available: true,
      os: "linux",
    }),
  );
  const denseEntries: LaboratoryEntry[] = Array.from(
    { length: 24 },
    (_unused, index) => ({
      id: `node-${(index % 6) + 1}:dev-${index + 1}`,
      device: {
        device_id: `node-${(index % 6) + 1}:dev-${index + 1}`,
        device_type: "generic.instrument",
        description: `Device ${index + 1}`,
        online: true,
        actions: [],
        last_status: null,
      },
    }),
  );
  return buildSampleTopologyLayout(denseWorkers, denseEntries, "physical");
}

describe("topologySceneController pointer, raycast, and camera interactions", () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalWebGLRenderingContext = globalThis.WebGLRenderingContext;
  let raf: RafHarness | null = null;

  beforeEach(() => {
    rendererState.records.length = 0;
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

  it("hovers clickable entries, clears hover on pointerleave, and suppresses hover raycasting during orbit and pan drags", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const onSelectEntry = vi.fn();
      const onHoverNode = vi.fn();
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({ reducedMotion: false, animationActive: true }),
        { onSelectEntry, onHoverNode },
        "oblique",
        { width: 800, height: 420 },
      )!;
      const record = rendererState.records[0];
      const canvas = record.domElement;
      stubCanvasRect(canvas);
      const robotIcon = findSpriteByRole(
        findNodeGroup(record.lastScene!, entryNodeId("gamma:robot-arm")),
        "entry-icon",
      );
      const intersectSpy = vi
        .spyOn(THREE.Raycaster.prototype, "intersectObjects")
        .mockReturnValue([
          {
            distance: 10,
            point: new THREE.Vector3(),
            object: robotIcon,
          } as THREE.Intersection,
        ]);
      const controlsDisposeSpy = vi.spyOn(OrbitControls.prototype, "dispose");
      try {
        dispatchPointer(canvas, "pointermove", { clientX: 200, clientY: 160 });
        expect(onHoverNode).toHaveBeenCalledWith(
          entryNodeId("gamma:robot-arm"),
        );
        expect(canvas.style.cursor).toBe("pointer");

        onHoverNode.mockClear();
        dispatchPointer(canvas, "pointerleave", { clientX: 200, clientY: 160 });
        expect(onHoverNode).toHaveBeenCalledWith(null);
        expect(canvas.style.cursor).toBe("");

        onHoverNode.mockClear();
        dispatchPointer(canvas, "pointermove", { clientX: 200, clientY: 160 });
        expect(onHoverNode).toHaveBeenCalledWith(
          entryNodeId("gamma:robot-arm"),
        );

        dispatchPointer(canvas, "pointerdown", {
          pointerId: 1,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        const intersectsBeforeDrag = intersectSpy.mock.calls.length;
        onHoverNode.mockClear();
        dispatchPointer(canvas, "pointermove", {
          pointerId: 1,
          clientX: 225,
          clientY: 160,
        });
        dispatchPointer(canvas, "pointermove", {
          pointerId: 1,
          clientX: 245,
          clientY: 160,
        });
        expect(intersectSpy.mock.calls.length).toBe(intersectsBeforeDrag);
        expect(onHoverNode).toHaveBeenCalledWith(null);
        expect(canvas.style.cursor).toBe("");

        dispatchPointer(canvas, "pointercancel", { pointerId: 1 });
        const baseTime = performance.now() + 2000;
        raf!.flushOne(baseTime);
        const rendersAfterTick1 = record.render.mock.calls.length;
        raf!.flushOne(baseTime + 8);
        expect(record.render.mock.calls.length).toBe(rendersAfterTick1);

        onHoverNode.mockClear();
        dispatchPointer(canvas, "pointermove", {
          pointerId: 1,
          clientX: 200,
          clientY: 160,
        });
        expect(onHoverNode).toHaveBeenCalledWith(
          entryNodeId("gamma:robot-arm"),
        );
        onHoverNode.mockClear();
        dispatchPointer(canvas, "pointerdown", {
          pointerId: 1,
          button: 2,
          clientX: 200,
          clientY: 160,
        });
        const intersectsBeforePan = intersectSpy.mock.calls.length;
        dispatchPointer(canvas, "pointermove", {
          pointerId: 1,
          clientX: 240,
          clientY: 185,
        });
        expect(intersectSpy.mock.calls.length).toBe(intersectsBeforePan);
        expect(onHoverNode).toHaveBeenCalledWith(null);
        expect(canvas.style.cursor).toBe("");

        dispatchPointer(canvas, "pointerup", {
          pointerId: 1,
          button: 2,
          clientX: 240,
          clientY: 185,
        });
        onHoverNode.mockClear();
        dispatchPointer(canvas, "pointermove", {
          pointerId: 1,
          clientX: 200,
          clientY: 160,
        });
        expect(onHoverNode).toHaveBeenCalledWith(
          entryNodeId("gamma:robot-arm"),
        );
      } finally {
        controller.dispose();
        expect(raf!.pendingCount()).toBe(0);
        expect(controlsDisposeSpy).toHaveBeenCalledTimes(1);
        controlsDisposeSpy.mockRestore();
        intersectSpy.mockRestore();
      }
    });
  });

  it("enforces tap distance threshold, non-entry clicks, empty-canvas hover clear, and clickableEntries gating", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const onSelectEntry = vi.fn();
      const onHoverNode = vi.fn();
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          reducedMotion: true,
          animationActive: false,
          clickableEntries: true,
        }),
        { onSelectEntry, onHoverNode },
        "oblique",
        { width: 800, height: 420 },
      )!;
      const record = rendererState.records[0];
      const canvas = record.domElement;
      stubCanvasRect(canvas);
      const scene = record.lastScene!;
      const robotIcon = findSpriteByRole(
        findNodeGroup(scene, entryNodeId("gamma:robot-arm")),
        "entry-icon",
      );
      const workerBadge = findSpriteByRole(
        findNodeGroup(scene, workerNodeId("gamma")),
        "worker-badge",
      );
      const hubLabel = findSpriteByRole(
        findNodeGroup(scene, "hub"),
        "hub-label",
      );
      let currentHitObject: THREE.Object3D | null = robotIcon;
      const intersectSpy = vi
        .spyOn(THREE.Raycaster.prototype, "intersectObjects")
        .mockImplementation(() =>
          currentHitObject
            ? [
                {
                  distance: 10,
                  point: new THREE.Vector3(),
                  object: currentHitObject,
                } as THREE.Intersection,
              ]
            : [],
        );
      try {
        dispatchPointer(canvas, "pointerdown", {
          pointerId: 1,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        dispatchPointer(canvas, "pointermove", {
          pointerId: 1,
          clientX: 204,
          clientY: 163,
        });
        dispatchPointer(canvas, "pointerup", {
          pointerId: 1,
          button: 0,
          clientX: 204,
          clientY: 163,
        });
        expect(onSelectEntry).toHaveBeenCalledTimes(1);
        expect(onSelectEntry).toHaveBeenCalledWith("gamma:robot-arm");

        onSelectEntry.mockClear();
        dispatchPointer(canvas, "pointerdown", {
          pointerId: 2,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        dispatchPointer(canvas, "pointerup", {
          pointerId: 2,
          button: 0,
          clientX: 208,
          clientY: 160,
        });
        expect(onSelectEntry).not.toHaveBeenCalled();

        currentHitObject = hubLabel;
        dispatchPointer(canvas, "pointerdown", {
          pointerId: 3,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        dispatchPointer(canvas, "pointerup", {
          pointerId: 3,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        expect(onSelectEntry).not.toHaveBeenCalled();

        currentHitObject = workerBadge;
        dispatchPointer(canvas, "pointerdown", {
          pointerId: 4,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        dispatchPointer(canvas, "pointerup", {
          pointerId: 4,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        expect(onSelectEntry).not.toHaveBeenCalled();

        currentHitObject = robotIcon;
        dispatchPointer(canvas, "pointermove", { clientX: 200, clientY: 160 });
        expect(onHoverNode).toHaveBeenLastCalledWith(
          entryNodeId("gamma:robot-arm"),
        );
        onHoverNode.mockClear();
        currentHitObject = null;
        dispatchPointer(canvas, "pointerdown", {
          pointerId: 5,
          button: 0,
          clientX: 40,
          clientY: 40,
        });
        dispatchPointer(canvas, "pointerup", {
          pointerId: 5,
          button: 0,
          clientX: 40,
          clientY: 40,
        });
        expect(onHoverNode).toHaveBeenCalledWith(null);
        expect(onSelectEntry).not.toHaveBeenCalled();

        currentHitObject = robotIcon;
        controller.sync(
          buildTopologySyncState({
            reducedMotion: true,
            animationActive: false,
            clickableEntries: false,
          }),
        );
        dispatchPointer(canvas, "pointermove", { clientX: 200, clientY: 160 });
        expect(canvas.style.cursor).toBe("");
        dispatchPointer(canvas, "pointerdown", {
          pointerId: 6,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        dispatchPointer(canvas, "pointerup", {
          pointerId: 6,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        expect(onSelectEntry).not.toHaveBeenCalled();
      } finally {
        controller.dispose();
        intersectSpy.mockRestore();
      }
    });
  });

  it("uses unmocked Raycaster against interactive pickTargets so rear workers behind the Hub halo remain pickable", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const onHoverNode = vi.fn();
      const layout = buildSampleTopologyLayout(
        SAMPLE_TOPOLOGY_WORKERS,
        SAMPLE_TOPOLOGY_ENTRIES.slice(0, 3),
        "virtual",
      );
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({
          layout,
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode },
        "oblique",
        { width: 800, height: 420 },
      )!;
      try {
        const record = rendererState.records[0];
        const canvas = record.domElement;
        stubCanvasRect(canvas, 800, 420);
        const scene = record.lastScene!;
        const camera = record.lastCamera!;
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld();

        const hubHalo = findSpriteByRole(
          findNodeGroup(scene, "hub"),
          "hub-halo",
        );
        const rearWorkerNode = layout.nodeById.get(workerNodeId("lab-ctl"))!;
        expect(rearWorkerNode.z).toBeLessThan(0);
        const rearWorkerHost = findSpriteByRole(
          findNodeGroup(scene, workerNodeId("lab-ctl")),
          "worker-host",
        );

        const hostWorldPosition = new THREE.Vector3();
        rearWorkerHost.getWorldPosition(hostWorldPosition);
        const targetSample = hostWorldPosition
          .clone()
          .add(new THREE.Vector3(0, 5, 0));
        const { clientX, clientY } = projectWorldToClient(
          targetSample,
          camera,
          800,
          420,
        );
        const ndc = new THREE.Vector2(
          (clientX / 800) * 2 - 1,
          -(clientY / 420) * 2 + 1,
        );
        const probeRaycaster = new THREE.Raycaster();
        probeRaycaster.setFromCamera(ndc, camera);
        const haloHits = probeRaycaster.intersectObject(hubHalo, false);
        const hostHits = probeRaycaster.intersectObject(
          rearWorkerHost,
          false,
        );
        expect(haloHits.length).toBeGreaterThan(0);
        expect(hostHits.length).toBeGreaterThan(0);
        expect(haloHits[0].distance).toBeLessThan(hostHits[0].distance);

        dispatchPointer(canvas, "pointermove", {
          pointerId: 1,
          clientX,
          clientY,
        });
        expect(onHoverNode).toHaveBeenCalledWith(workerNodeId("lab-ctl"));
      } finally {
        controller.dispose();
      }
    });
  });

  it("skips invisible Hub icon sprite during unmocked raycasting until image onload makes it visible", () => {
    const mockImage = installMockImage();
    raf = installRafHarness();
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => null,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      withContainer((container) => {
        const onHoverNode = vi.fn();
        const emptyPhysicalLayout = buildSampleTopologyLayout(
          [],
          [],
          "physical",
        );
        const hubThumbUrl = "data:image/png;base64,control-plane-server";
        const controller = mountTopologyScene(
          container,
          buildTopologySyncState({
            layout: emptyPhysicalLayout,
            thumbnails: new Map([["hub", hubThumbUrl]]),
            reducedMotion: true,
            animationActive: false,
          }),
          { onSelectEntry: vi.fn(), onHoverNode },
          "oblique",
          { width: 800, height: 420 },
        )!;
        try {
          const record = rendererState.records[0];
          const canvas = record.domElement;
          stubCanvasRect(canvas, 800, 420);
          const scene = record.lastScene!;
          const camera = record.lastCamera!;
          scene.updateMatrixWorld(true);
          camera.updateMatrixWorld();
          const hubIcon = findSpriteByRole(
            findNodeGroup(scene, "hub"),
            "hub-icon",
          );
          expect(hubIcon.visible).toBe(false);
          const hubIconWorld = new THREE.Vector3();
          hubIcon.getWorldPosition(hubIconWorld);
          const iconPoint = projectWorldToClient(
            hubIconWorld,
            camera,
            800,
            420,
          );
          const iconNdc = new THREE.Vector2(
            (iconPoint.clientX / 800) * 2 - 1,
            -(iconPoint.clientY / 420) * 2 + 1,
          );
          const probeRaycaster = new THREE.Raycaster();
          probeRaycaster.setFromCamera(iconNdc, camera);
          expect(
            probeRaycaster.intersectObject(hubIcon, false).length,
          ).toBeGreaterThan(0);

          dispatchPointer(canvas, "pointermove", {
            pointerId: 1,
            clientX: iconPoint.clientX,
            clientY: iconPoint.clientY,
          });
          expect(onHoverNode).not.toHaveBeenCalled();

          mockImage.createdImages[
            mockImage.createdImages.length - 1
          ].onload?.();
          expect(hubIcon.visible).toBe(true);
          dispatchPointer(canvas, "pointermove", {
            pointerId: 1,
            clientX: iconPoint.clientX,
            clientY: iconPoint.clientY,
          });
          expect(onHoverNode).toHaveBeenCalledWith("hub");
        } finally {
          controller.dispose();
        }
      });
    } finally {
      mockImage.restore();
    }
  });

  it("never fires onSelectEntry during multi-touch pinch interactions regardless of finger lift order", () => {
    raf = installRafHarness();
    withContainer((container) => {
      const onSelectEntry = vi.fn();
      const controller = mountTopologyScene(
        container,
        buildTopologySyncState({ reducedMotion: true, animationActive: false }),
        { onSelectEntry, onHoverNode: vi.fn() },
        "oblique",
        { width: 800, height: 420 },
      )!;
      const record = rendererState.records[0];
      const canvas = record.domElement;
      stubCanvasRect(canvas);
      const robotIcon = findSpriteByRole(
        findNodeGroup(record.lastScene!, entryNodeId("gamma:robot-arm")),
        "entry-icon",
      );
      const intersectSpy = vi
        .spyOn(THREE.Raycaster.prototype, "intersectObjects")
        .mockReturnValue([
          {
            distance: 10,
            point: new THREE.Vector3(),
            object: robotIcon,
          } as THREE.Intersection,
        ]);
      try {
        const touchPrimary = {
          pointerId: 1,
          pointerType: "touch" as const,
          button: 0,
          clientX: 200,
          clientY: 160,
        };
        const touchSecondary = {
          pointerId: 2,
          pointerType: "touch" as const,
          button: 0,
          clientX: 260,
          clientY: 160,
        };
        dispatchPointer(canvas, "pointerdown", touchPrimary);
        dispatchPointer(canvas, "pointerdown", touchSecondary);
        dispatchPointer(canvas, "pointerup", touchSecondary);
        dispatchPointer(canvas, "pointerup", touchPrimary);
        expect(onSelectEntry).not.toHaveBeenCalled();

        dispatchPointer(canvas, "pointerdown", touchPrimary);
        dispatchPointer(canvas, "pointerdown", touchSecondary);
        dispatchPointer(canvas, "pointerup", touchPrimary);
        dispatchPointer(canvas, "pointerup", touchSecondary);
        expect(onSelectEntry).not.toHaveBeenCalled();

        dispatchPointer(canvas, "pointerdown", {
          pointerId: 3,
          button: 0,
          clientX: 200,
          clientY: 160,
        });
        dispatchPointer(canvas, "pointerup", {
          pointerId: 3,
          button: 0,
          clientX: 201,
          clientY: 161,
        });
        expect(onSelectEntry).toHaveBeenCalledTimes(1);
        expect(onSelectEntry).toHaveBeenCalledWith("gamma:robot-arm");
      } finally {
        controller.dispose();
        intersectSpy.mockRestore();
      }
    });
  });

  it("auto-reframes when rings grow before user interaction and preserves camera after user orbit", () => {
    raf = installRafHarness();
    const denseLayout = buildDenseTopologyLayout();
    const compactLayout = buildSampleTopologyLayout();
    expect(denseLayout.rings.outerRadius).toBeGreaterThan(
      compactLayout.rings.outerRadius,
    );
    const expectedDensePose = computePresetCameraPose(
      denseLayout.rings,
      "oblique",
      800,
      420,
    );
    withContainer((container) => {
      const autoController = mountTopologyScene(
        container,
        buildTopologySyncState({
          layout: compactLayout,
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
        { width: 800, height: 420 },
      )!;
      try {
        const autoRecord = rendererState.records[0];
        autoController.sync(
          buildTopologySyncState({
            layout: denseLayout,
            reducedMotion: true,
            animationActive: false,
          }),
        );
        expect(
          autoRecord.lastCamera!.position.distanceTo(
            expectedDensePose.position,
          ),
        ).toBeLessThan(0.01);
      } finally {
        autoController.dispose();
      }

      const userController = mountTopologyScene(
        container,
        buildTopologySyncState({
          layout: compactLayout,
          reducedMotion: true,
          animationActive: false,
        }),
        { onSelectEntry: vi.fn(), onHoverNode: vi.fn() },
        "oblique",
        { width: 800, height: 420 },
      )!;
      try {
        const userRecord = rendererState.records[1];
        const canvas = userRecord.domElement;
        stubCanvasRect(canvas);
        induceOrbitMomentum(canvas, () => raf!.flushOne(16));
        const positionAfterOrbit = userRecord.lastCamera!.position.clone();
        userController.sync(
          buildTopologySyncState({
            layout: denseLayout,
            reducedMotion: true,
            animationActive: false,
          }),
        );
        raf!.flushOne(32);
        expect(
          userRecord.lastCamera!.position.distanceTo(positionAfterOrbit),
        ).toBeLessThan(0.01);
        expect(
          userRecord.lastCamera!.position.distanceTo(
            expectedDensePose.position,
          ),
        ).toBeGreaterThan(5);
      } finally {
        userController.dispose();
      }
    });
  });

  it("flushes live orbit damping on controller setViewPreset, fitView, and zoomBy snaps", () => {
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
          const expectedTopPose = computePresetCameraPose(
            layout.rings,
            "top",
            800,
            420,
          );
          fakeNowMs = 10050;
          induceOrbitMomentum(canvas, () => raf!.flushOne(10060));
          controller.setViewPreset("top", false);
          expect(
            record.lastCamera!.position.distanceTo(expectedTopPose.position),
          ).toBeLessThan(0.01);
          raf!.flushOne(10092);
          expect(
            record.lastCamera!.position.distanceTo(expectedTopPose.position),
          ).toBeLessThan(0.01);

          induceOrbitMomentum(canvas, () => raf!.flushOne(10130));
          controller.fitView(false);
          expect(
            record.lastCamera!.position.distanceTo(expectedTopPose.position),
          ).toBeLessThan(0.01);

          const distanceBeforeZoom = record.lastCamera!.position.length();
          fakeNowMs = 10180;
          controller.zoomBy(0.8, false);
          const snappedPosition = record.lastCamera!.position.clone();
          expect(snappedPosition.length()).toBeLessThan(
            distanceBeforeZoom * 0.85,
          );
          raf!.flushOne(10220);
          expect(
            record.lastCamera!.position.distanceTo(snappedPosition),
          ).toBeLessThan(0.01);
        } finally {
          controller.dispose();
        }
      });
    } finally {
      nowSpy.mockRestore();
    }
  });
});
