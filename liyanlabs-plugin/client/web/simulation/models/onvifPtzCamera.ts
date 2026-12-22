import {
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
} from "three";
import type { HardwareTwinTelemetry } from "../../../shared/core/liveLabSimulation";
import { buildCameraFrustum } from "./cameraFrustum";
import {
  clampRange,
  createRoundedBoxGeometry,
  ModelResourceTracker,
  sanitizeFinite,
  updateStatusLedMaterial,
  type HardwareModelInstance,
} from "./types";

const DEG_TO_RAD = Math.PI / 180;

export function createOnvifPtzCameraModel(): HardwareModelInstance {
  const tracker = new ModelResourceTracker();
  const palette = tracker.createPalette();
  const root = new Group();
  root.name = "onvif-ptz-camera";

  const basePadGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.118, 0.004, 0.118, 0.001, 2),
  );
  root.add(
    tracker.createMesh(basePadGeometry, palette.rubberMatte, {
      position: [0, 0.002, 0],
    }),
  );

  const clampBaseGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.128, 0.016, 0.128, 0.004, 3),
  );
  root.add(
    tracker.createMesh(clampBaseGeometry, palette.darkAnodized, {
      name: "ptz-weighted-base",
      position: [0, 0.011, 0],
    }),
  );

  const boltRecessGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0052, 0.0052, 0.003, 12),
  );
  const cornerBoltGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0032, 0.0032, 0.004, 6),
  );
  const baseBoltOffsets: readonly [number, number][] = [
    [-0.048, -0.048],
    [0.048, -0.048],
    [-0.048, 0.048],
    [0.048, 0.048],
  ];
  for (const [boltX, boltZ] of baseBoltOffsets) {
    root.add(
      tracker.createMesh(boltRecessGeometry, palette.recessShadow, {
        position: [boltX, 0.0185, boltZ],
        castShadow: false,
      }),
      tracker.createMesh(cornerBoltGeometry, palette.machinedSteel, {
        position: [boltX, 0.0198, boltZ],
      }),
    );
  }

  const grommetCollarGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0085, 0.01, 0.012, 14),
  );
  const cableStubGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0045, 0.0045, 0.018, 12),
  );
  root.add(
    tracker.createMesh(grommetCollarGeometry, palette.rubberMatte, {
      position: [0, 0.012, -0.066],
      rotation: [Math.PI / 2, 0, 0],
    }),
    tracker.createMesh(cableStubGeometry, palette.recessShadow, {
      position: [0, 0.012, -0.076],
      rotation: [Math.PI / 2, 0, 0],
      castShadow: false,
    }),
  );

  const clampFlangeGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.028, 0.034, 0.02, 22),
  );
  const flangeSeamGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0285, 0.0285, 0.003, 22),
  );
  root.add(
    tracker.createMesh(clampFlangeGeometry, palette.charcoalHousing, {
      position: [0, 0.029, 0],
    }),
    tracker.createMesh(flangeSeamGeometry, palette.recessShadow, {
      position: [0, 0.0395, 0],
      castShadow: false,
    }),
  );

  const thumbscrewGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0075, 0.0075, 0.024, 14),
  );
  root.add(
    tracker.createMesh(thumbscrewGeometry, palette.machinedSteel, {
      position: [0.044, 0.022, -0.042],
    }),
  );

  const poleHeight = 0.428;
  const poleGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.013, 0.013, poleHeight, 20),
  );
  root.add(
    tracker.createMesh(poleGeometry, palette.brushedAluminum, {
      name: "ptz-mount-pole",
      position: [0, 0.039 + poleHeight / 2, 0],
    }),
  );

  const clipGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0168, 0.0168, 0.012, 18),
  );
  root.add(
    tracker.createMesh(clipGeometry, palette.rubberMatte, {
      position: [0, 0.18, 0],
    }),
    tracker.createMesh(clipGeometry, palette.rubberMatte, {
      position: [0, 0.34, 0],
    }),
  );

  const topCollarGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.025, 0.019, 0.022, 20),
  );
  const panBearingSeamGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0254, 0.0254, 0.003, 20),
  );
  root.add(
    tracker.createMesh(topCollarGeometry, palette.darkAnodized, {
      position: [0, 0.474, 0],
    }),
    tracker.createMesh(panBearingSeamGeometry, palette.recessShadow, {
      position: [0, 0.484, 0],
      castShadow: false,
    }),
  );

  const panGroup = new Group();
  panGroup.name = "ptz-pan-yoke";
  panGroup.position.set(0, 0.485, 0);
  root.add(panGroup);

  const yokeBaseGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.122, 0.015, 0.036, 0.004, 3),
  );
  const yokeArmGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.015, 0.076, 0.032, 0.004, 3),
  );
  const pivotHubGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.015, 0.015, 0.008, 18),
  );
  const pivotSealGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.016, 0.016, 0.004, 18),
  );
  const pivotPinGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0045, 0.0045, 0.006, 6),
  );
  panGroup.add(
    tracker.createMesh(yokeBaseGeometry, palette.darkAnodized, {
      position: [0, 0.0075, 0],
    }),
  );
  for (const sideSign of [-1, 1]) {
    panGroup.add(
      tracker.createMesh(yokeArmGeometry, palette.darkAnodized, {
        position: [sideSign * 0.053, 0.044, 0],
      }),
      tracker.createMesh(pivotHubGeometry, palette.charcoalHousing, {
        position: [sideSign * 0.06, 0.068, 0],
        rotation: [0, 0, Math.PI / 2],
      }),
      tracker.createMesh(pivotSealGeometry, palette.recessShadow, {
        position: [sideSign * 0.044, 0.068, 0],
        rotation: [0, 0, Math.PI / 2],
        castShadow: false,
      }),
      tracker.createMesh(pivotPinGeometry, palette.machinedSteel, {
        position: [sideSign * 0.063, 0.068, 0],
        rotation: [0, 0, Math.PI / 2],
      }),
    );
  }

  const tiltGroup = new Group();
  tiltGroup.name = "ptz-tilt-camera-head";
  tiltGroup.position.set(0, 0.068, 0);
  panGroup.add(tiltGroup);

  const rearDomeGeometry = tracker.trackGeometry(
    new SphereGeometry(0.039, 24, 18),
  );
  const midBarrelGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0415, 0.039, 0.058, 26),
  );
  const headPartingRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0422, 0.0422, 0.004, 26),
  );
  tiltGroup.add(
    tracker.createMesh(rearDomeGeometry, palette.satinWhite, {
      position: [0, 0, -0.022],
    }),
    tracker.createMesh(midBarrelGeometry, palette.satinWhite, {
      name: "ptz-camera-housing",
      position: [0, 0, 0.004],
      rotation: [Math.PI / 2, 0, 0],
    }),
    tracker.createMesh(headPartingRingGeometry, palette.recessShadow, {
      position: [0, 0, 0.033],
      rotation: [Math.PI / 2, 0, 0],
      castShadow: false,
    }),
  );

  const frontShroudGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.043, 0.042, 0.03, 26),
  );
  const lensBaffleGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.037, 0.034, 0.008, 24),
  );
  const lensRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.029, 0.029, 0.008, 24),
  );
  const lensInnerRecessGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0255, 0.024, 0.009, 24),
  );
  const lensGlassGeometry = tracker.trackGeometry(
    new SphereGeometry(0.0235, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.42),
  );
  tiltGroup.add(
    tracker.createMesh(frontShroudGeometry, palette.darkAnodized, {
      position: [0, 0, 0.049],
      rotation: [Math.PI / 2, 0, 0],
    }),
    tracker.createMesh(lensBaffleGeometry, palette.recessShadow, {
      position: [0, 0, 0.0615],
      rotation: [Math.PI / 2, 0, 0],
      castShadow: false,
    }),
    tracker.createMesh(lensRingGeometry, palette.brushedAluminum, {
      position: [0, 0, 0.063],
      rotation: [Math.PI / 2, 0, 0],
    }),
    tracker.createMesh(lensInnerRecessGeometry, palette.recessShadow, {
      position: [0, 0, 0.0635],
      rotation: [Math.PI / 2, 0, 0],
      castShadow: false,
    }),
    tracker.createMesh(lensGlassGeometry, palette.lensGlass, {
      name: "ptz-optical-lens",
      position: [0, 0, 0.047],
      rotation: [Math.PI / 2, 0, 0],
      castShadow: false,
    }),
  );

  const irLedMaterial = tracker.trackMaterial(
    new MeshStandardMaterial({
      color: 0x3b0a17,
      emissive: 0x7f1d1d,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.2,
    }),
  );
  const irLedGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0026, 0.0026, 0.004, 10),
  );
  const irRingInstanced = tracker.createInstancedMesh(
    irLedGeometry,
    irLedMaterial,
    8,
    {
      name: "ptz-ir-ring",
      castShadow: false,
      receiveShadow: false,
    },
  );
  const dummyObject = new Object3D();
  for (let diodeIndex = 0; diodeIndex < 8; diodeIndex += 1) {
    const angleRad = (diodeIndex / 8) * Math.PI * 2;
    dummyObject.position.set(
      Math.cos(angleRad) * 0.034,
      Math.sin(angleRad) * 0.034,
      0.064,
    );
    dummyObject.rotation.set(Math.PI / 2, 0, 0);
    dummyObject.updateMatrix();
    irRingInstanced.setMatrixAt(diodeIndex, dummyObject.matrix);
  }
  irRingInstanced.instanceMatrix.needsUpdate = true;
  irRingInstanced.computeBoundingBox();
  irRingInstanced.computeBoundingSphere();
  tiltGroup.add(irRingInstanced);

  const statusDotGeometry = tracker.trackGeometry(
    new SphereGeometry(0.0038, 12, 12),
  );
  tiltGroup.add(
    tracker.createMesh(statusDotGeometry, palette.statusLed, {
      name: "ptz-status-led",
      position: [0, 0.034, 0.0645],
      castShadow: false,
    }),
  );

  const frustumGroup = buildCameraFrustum(
    tracker,
    0x38bdf8,
    0.58,
    0.38,
    0.24,
    0.068,
  );
  let frustumVisible = false;

  function applyPtzPose(panDeg: number, tiltDeg: number): void {
    const clampedPan = clampRange(panDeg, -170, 170);
    const clampedTilt = clampRange(tiltDeg, -75, 45);
    panGroup.rotation.y = clampedPan * DEG_TO_RAD;
    tiltGroup.rotation.x = -clampedTilt * DEG_TO_RAD;
  }

  applyPtzPose(0, -18);

  return {
    id: "onvif-ptz-camera",
    root,
    applyTelemetry(telemetry: HardwareTwinTelemetry) {
      updateStatusLedMaterial(palette.statusLed, telemetry);
      const panDeg = sanitizeFinite(telemetry.panDeg, 0);
      const tiltDeg = sanitizeFinite(telemetry.tiltDeg, -18);
      applyPtzPose(panDeg, tiltDeg);
    },
    setShowFrustum(visible: boolean) {
      if (visible === frustumVisible) return;
      frustumVisible = visible;
      if (visible) {
        tiltGroup.add(frustumGroup);
      } else {
        frustumGroup.removeFromParent();
      }
    },
    dispose() {
      frustumGroup.removeFromParent();
      tracker.dispose(root);
    },
  };
}
