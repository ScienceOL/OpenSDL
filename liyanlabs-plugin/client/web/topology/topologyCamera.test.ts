// @vitest-environment jsdom
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { describe, expect, it, vi } from "vitest";
import type { LaboratoryEntry } from "../../shared/core/laboratoryDevices";
import {
  computeMaxCameraDistance,
  computePresetCameraPose,
  createTopologyCameraRig,
} from "./topologyCamera";
import {
  buildSampleTopologyLayout,
  dispatchPointer,
  induceOrbitMomentum,
  SAMPLE_TOPOLOGY_WORKERS,
  stubCanvasRect,
} from "./topologyTestFixtures";

function createMountedCanvas(width = 800, height = 420): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  stubCanvasRect(canvas, width, height);
  return canvas;
}

describe("topologyCamera", () => {
  it("keeps top-view polar angle above OrbitControls minPolarAngle and scales maxDistance for dense topologies", () => {
    const canvas = createMountedCanvas(440, 640);
    const denseEntries: LaboratoryEntry[] = [];
    for (let index = 0; index < 28; index += 1) {
      denseEntries.push({
        id: `gamma:dev-${index}`,
        device: {
          device_id: `gamma:dev-${index}`,
          device_type: "custom.sensor",
          description: `Sensor ${index}`,
          online: true,
          actions: [],
          last_status: null,
        },
      });
    }
    const denseLayout = buildSampleTopologyLayout(
      SAMPLE_TOPOLOGY_WORKERS,
      denseEntries,
    );
    const rig = createTopologyCameraRig({
      canvas,
      initialRings: denseLayout.rings,
      initialShouldAnimate: false,
      callbacks: {
        onInteractionStart: vi.fn(),
        onInteractionEnd: vi.fn(),
        onUserControlChange: vi.fn(),
      },
    });
    try {
      rig.resize(440, 640);
      rig.applyPreset(denseLayout.rings, "top", 440, 640, false, false);
      const offset = rig.camera.position.clone().sub(rig.controls.target);
      const polarAngle = Math.atan2(
        Math.hypot(offset.x, offset.z),
        Math.max(1e-6, offset.y),
      );
      expect(polarAngle).toBeGreaterThan(rig.controls.minPolarAngle);
      expect(rig.controls.maxDistance).toBeGreaterThan(offset.length());
      expect(rig.camera.far).toBeGreaterThan(rig.controls.maxDistance * 2);
    } finally {
      rig.dispose();
      canvas.remove();
    }
  });

  it("flushes residual OrbitControls damping momentum on animated transitions and on non-animated preset and zoom snaps", () => {
    let fakeNowMs = 5000;
    const nowSpy = vi
      .spyOn(performance, "now")
      .mockImplementation(() => fakeNowMs);
    const canvas = createMountedCanvas(800, 420);
    const layout = buildSampleTopologyLayout();
    const rig = createTopologyCameraRig({
      canvas,
      initialRings: layout.rings,
      initialShouldAnimate: true,
      callbacks: {
        onInteractionStart: vi.fn(),
        onInteractionEnd: vi.fn(),
        onUserControlChange: vi.fn(),
      },
    });
    try {
      rig.resize(800, 420);
      rig.applyPreset(layout.rings, "oblique", 800, 420, false, true);

      const initialPos = rig.camera.position.clone();
      induceOrbitMomentum(canvas, () => rig.stepTransition(5016));
      expect(rig.camera.position.distanceTo(initialPos)).toBeGreaterThan(1);

      const startPos = rig.camera.position.clone();
      const target = rig.controls.target.clone();
      const startDirection = startPos.clone().sub(target).normalize();
      fakeNowMs = 5050;
      expect(rig.zoomBy(0.8, layout.rings, true, true)).toBe(false);
      rig.stepTransition(5066);
      expect(
        rig.camera.position
          .clone()
          .sub(target)
          .normalize()
          .distanceTo(startDirection),
      ).toBeLessThan(0.01);
      rig.stepTransition(5400);
      expect(
        rig.camera.position
          .clone()
          .sub(target)
          .normalize()
          .distanceTo(startDirection),
      ).toBeLessThan(0.01);

      induceOrbitMomentum(canvas, () => rig.stepTransition(5420));
      const expectedTopPose = computePresetCameraPose(
        layout.rings,
        "top",
        800,
        420,
      );
      expect(rig.applyPreset(layout.rings, "top", 800, 420, false, true)).toBe(
        true,
      );
      expect(
        rig.camera.position.distanceTo(expectedTopPose.position),
      ).toBeLessThan(0.01);
      rig.stepTransition(5452);
      rig.stepTransition(5484);
      expect(
        rig.camera.position.distanceTo(expectedTopPose.position),
      ).toBeLessThan(0.01);

      rig.applyPreset(layout.rings, "oblique", 800, 420, false, true);
      induceOrbitMomentum(canvas, () => rig.stepTransition(5516));
      const zoomTarget = rig.controls.target.clone();
      const expectedZoomPos = zoomTarget
        .clone()
        .add(rig.camera.position.clone().sub(zoomTarget).multiplyScalar(0.8));
      expect(rig.zoomBy(0.8, layout.rings, false, true)).toBe(true);
      expect(rig.camera.position.distanceTo(expectedZoomPos)).toBeLessThan(
        0.01,
      );
      rig.stepTransition(5548);
      rig.stepTransition(5580);
      expect(rig.camera.position.distanceTo(expectedZoomPos)).toBeLessThan(
        0.01,
      );
    } finally {
      rig.dispose();
      nowSpy.mockRestore();
      canvas.remove();
    }
  });

  it("orbits smoothly via spherical interpolation on -Z to +Z transitions, chains zoomBy across early vsync, and flushes momentum on pause", () => {
    let fakeNowMs = 20000;
    const nowSpy = vi
      .spyOn(performance, "now")
      .mockImplementation(() => fakeNowMs);
    const canvas = createMountedCanvas(800, 420);
    const layout = buildSampleTopologyLayout();
    const rig = createTopologyCameraRig({
      canvas,
      initialRings: layout.rings,
      initialShouldAnimate: true,
      callbacks: {
        onInteractionStart: vi.fn(),
        onInteractionEnd: vi.fn(),
        onUserControlChange: vi.fn(),
      },
    });
    const disposeSpy = vi.spyOn(OrbitControls.prototype, "dispose");
    try {
      rig.resize(800, 420);
      rig.applyPreset(layout.rings, "oblique", 800, 420, false, true);
      const targetObliquePos = rig.camera.position.clone();

      rig.snapPose(
        new THREE.Vector3(0, targetObliquePos.y, -targetObliquePos.z),
        rig.controls.target.clone(),
      );
      fakeNowMs = 20100;
      rig.applyPreset(layout.rings, "oblique", 800, 420, true, true);
      rig.stepTransition(20204);
      const midOffset = rig.camera.position.clone().sub(rig.controls.target);
      const midPolarAngle = Math.atan2(
        Math.hypot(midOffset.x, midOffset.z),
        Math.max(1e-6, midOffset.y),
      );
      expect(midPolarAngle).toBeGreaterThan(0.5);
      expect(Math.abs(midOffset.x)).toBeGreaterThan(200);
      rig.stepTransition(20700);
      expect(rig.camera.position.distanceTo(targetObliquePos)).toBeLessThan(
        0.01,
      );

      const distanceBeforeZoom = rig.camera.position.length();
      fakeNowMs = 21000;
      rig.zoomBy(0.85, layout.rings, true, true);
      rig.zoomBy(0.85, layout.rings, true, true);
      rig.stepTransition(20995);
      expect(
        Math.abs(rig.camera.position.length() - distanceBeforeZoom),
      ).toBeLessThan(0.01);
      rig.stepTransition(21320);
      expect(rig.camera.position.length()).toBeLessThan(
        distanceBeforeZoom * 0.78,
      );

      induceOrbitMomentum(canvas, () => rig.stepTransition(21340));
      const poseBeforePause = rig.camera.position.clone();
      rig.setAnimationMode(false);
      expect(rig.controls.enableDamping).toBe(false);
      expect(rig.camera.position.distanceTo(poseBeforePause)).toBeLessThan(
        0.01,
      );
      rig.setAnimationMode(true);
      rig.stepTransition(21380);
      rig.stepTransition(21420);
      expect(rig.camera.position.distanceTo(poseBeforePause)).toBeLessThan(
        0.01,
      );

      rig.setEnabled(false);
      expect(rig.controls.enabled).toBe(false);
      expect(rig.applyPreset(layout.rings, "top", 800, 420, true, false)).toBe(
        true,
      );
      const expectedTopPose = computePresetCameraPose(
        layout.rings,
        "top",
        800,
        420,
      );
      expect(
        rig.camera.position.distanceTo(expectedTopPose.position),
      ).toBeLessThan(0.01);

      rig.dispose();
      expect(disposeSpy).toHaveBeenCalledTimes(1);
    } finally {
      disposeSpy.mockRestore();
      nowSpy.mockRestore();
      canvas.remove();
    }
  });

  it("clamps zoomBy between MIN_CAMERA_DISTANCE and maxDistance and rejects non-positive factors", () => {
    const canvas = createMountedCanvas(800, 420);
    const layout = buildSampleTopologyLayout();
    const rig = createTopologyCameraRig({
      canvas,
      initialRings: layout.rings,
      initialShouldAnimate: false,
      callbacks: {
        onInteractionStart: vi.fn(),
        onInteractionEnd: vi.fn(),
        onUserControlChange: vi.fn(),
      },
    });
    try {
      rig.resize(800, 420);
      rig.applyPreset(layout.rings, "oblique", 800, 420, false, false);
      const positionBeforeInvalid = rig.camera.position.clone();

      expect(rig.zoomBy(0, layout.rings, false, false)).toBe(false);
      expect(rig.zoomBy(-0.5, layout.rings, false, false)).toBe(false);
      expect(
        rig.camera.position.distanceTo(positionBeforeInvalid),
      ).toBeLessThan(0.001);

      expect(rig.zoomBy(0.01, layout.rings, false, false)).toBe(true);
      expect(rig.camera.position.distanceTo(rig.controls.target)).toBeCloseTo(
        85,
        2,
      );

      const expectedMaxDistance = computeMaxCameraDistance(layout.rings);
      expect(rig.zoomBy(100, layout.rings, false, false)).toBe(true);
      expect(rig.camera.position.distanceTo(rig.controls.target)).toBeCloseTo(
        expectedMaxDistance,
        2,
      );
    } finally {
      rig.dispose();
      canvas.remove();
    }
  });

  it("snaps an active mid-flight transition to its destination when setAnimationMode(false) is called", () => {
    let fakeNowMs = 30000;
    const nowSpy = vi
      .spyOn(performance, "now")
      .mockImplementation(() => fakeNowMs);
    const canvas = createMountedCanvas(800, 420);
    const layout = buildSampleTopologyLayout();
    const rig = createTopologyCameraRig({
      canvas,
      initialRings: layout.rings,
      initialShouldAnimate: true,
      callbacks: {
        onInteractionStart: vi.fn(),
        onInteractionEnd: vi.fn(),
        onUserControlChange: vi.fn(),
      },
    });
    try {
      rig.resize(800, 420);
      rig.applyPreset(layout.rings, "oblique", 800, 420, false, true);
      const expectedTopPose = computePresetCameraPose(
        layout.rings,
        "top",
        800,
        420,
      );

      fakeNowMs = 30100;
      expect(rig.applyPreset(layout.rings, "top", 800, 420, true, true)).toBe(
        false,
      );
      expect(rig.hasActiveTransition).toBe(true);
      rig.stepTransition(30220);
      expect(rig.hasActiveTransition).toBe(true);
      expect(
        rig.camera.position.distanceTo(expectedTopPose.position),
      ).toBeGreaterThan(10);

      rig.setAnimationMode(false);
      expect(rig.hasActiveTransition).toBe(false);
      expect(rig.controls.enableDamping).toBe(false);
      expect(
        rig.camera.position.distanceTo(expectedTopPose.position),
      ).toBeLessThan(0.01);
      expect(
        rig.controls.target.distanceTo(expectedTopPose.target),
      ).toBeLessThan(0.01);
    } finally {
      rig.dispose();
      nowSpy.mockRestore();
      canvas.remove();
    }
  });

  it("updates controls.maxDistance and camera.far via syncBounds only when bounds expand", () => {
    const canvas = createMountedCanvas(800, 420);
    const layout = buildSampleTopologyLayout();
    const rig = createTopologyCameraRig({
      canvas,
      initialRings: layout.rings,
      initialShouldAnimate: false,
      callbacks: {
        onInteractionStart: vi.fn(),
        onInteractionEnd: vi.fn(),
        onUserControlChange: vi.fn(),
      },
    });
    try {
      const projectionSpy = vi.spyOn(rig.camera, "updateProjectionMatrix");
      rig.syncBounds(layout.rings);
      expect(projectionSpy).not.toHaveBeenCalled();

      const expandedRings = {
        workerRadius: 150,
        deviceRadius: 310,
        outerRadius: 400,
      };
      const expectedMaxDistance = computeMaxCameraDistance(expandedRings);
      rig.syncBounds(expandedRings);
      expect(rig.controls.maxDistance).toBe(expectedMaxDistance);
      expect(rig.camera.far).toBe(expectedMaxDistance * 2.5);
      expect(projectionSpy).toHaveBeenCalledTimes(1);

      rig.syncBounds(expandedRings);
      expect(projectionSpy).toHaveBeenCalledTimes(1);
    } finally {
      rig.dispose();
      canvas.remove();
    }
  });

  it("keeps programmatic updates silent and emits interaction callbacks while cancelling transitions on user orbit", () => {
    let fakeNowMs = 40000;
    const nowSpy = vi
      .spyOn(performance, "now")
      .mockImplementation(() => fakeNowMs);
    const canvas = createMountedCanvas(800, 420);
    const layout = buildSampleTopologyLayout();
    const onInteractionStart = vi.fn();
    const onInteractionEnd = vi.fn();
    const onUserControlChange = vi.fn();
    const rig = createTopologyCameraRig({
      canvas,
      initialRings: layout.rings,
      initialShouldAnimate: true,
      callbacks: {
        onInteractionStart,
        onInteractionEnd,
        onUserControlChange,
      },
    });
    try {
      rig.resize(800, 420);
      rig.applyPreset(layout.rings, "oblique", 800, 420, false, true);
      rig.snapPose(
        rig.camera.position.clone().add(new THREE.Vector3(10, 0, 0)),
        rig.controls.target.clone(),
      );
      rig.zoomBy(0.9, layout.rings, false, true);

      fakeNowMs = 40100;
      rig.applyPreset(layout.rings, "top", 800, 420, true, true);
      rig.stepTransition(40200);
      expect(rig.hasActiveTransition).toBe(true);
      expect(onInteractionStart).not.toHaveBeenCalled();
      expect(onInteractionEnd).not.toHaveBeenCalled();
      expect(onUserControlChange).not.toHaveBeenCalled();

      dispatchPointer(canvas, "pointerdown", {
        pointerId: 1,
        button: 0,
        clientX: 300,
        clientY: 200,
      });
      expect(onInteractionStart).toHaveBeenCalledTimes(1);
      expect(rig.hasActiveTransition).toBe(false);

      dispatchPointer(canvas, "pointermove", {
        pointerId: 1,
        clientX: 380,
        clientY: 200,
      });
      rig.stepTransition(40216);
      expect(onUserControlChange).toHaveBeenCalled();

      dispatchPointer(canvas, "pointerup", {
        pointerId: 1,
        button: 0,
        clientX: 380,
        clientY: 200,
      });
      expect(onInteractionEnd).toHaveBeenCalledTimes(1);
    } finally {
      rig.dispose();
      nowSpy.mockRestore();
      canvas.remove();
    }
  });
});
