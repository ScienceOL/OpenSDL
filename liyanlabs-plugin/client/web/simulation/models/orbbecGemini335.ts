import {
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import type { HardwareTwinTelemetry } from "../../../shared/core/liveLabSimulation";
import { buildCameraFrustum } from "./cameraFrustum";
import { createOrbbecFaceplateTexture } from "./decals";
import { addInstancedCylinders, buildExtrudedProfile } from "./extrudedProfile";
import {
  createRoundedBoxGeometry,
  ModelResourceTracker,
  updateStatusLedMaterial,
  type HardwareModelInstance,
} from "./types";

const DEG_TO_RAD = Math.PI / 180;

export function createOrbbecGemini335Model(): HardwareModelInstance {
  const tracker = new ModelResourceTracker();
  const palette = tracker.createPalette();
  const root = new Group();
  root.name = "orbbec-gemini-335";

  const basePadGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.21, 0.004, 0.15, 0.001, 2),
  );
  const basePlateGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.22, 0.014, 0.16, 0.004, 3),
  );
  root.add(
    tracker.createMesh(basePadGeometry, palette.rubberMatte, {
      position: [0, 0.002, -0.02],
    }),
    tracker.createMesh(basePlateGeometry, palette.darkAnodized, {
      name: "gemini-bridge-base",
      position: [0, 0.01, -0.02],
    }),
  );

  const baseBoltOffsets: readonly [number, number][] = [
    [-0.094, -0.084],
    [0.094, -0.084],
    [-0.094, 0.044],
    [0.094, 0.044],
  ];
  addInstancedCylinders(
    root,
    tracker,
    palette.machinedSteel,
    {
      radiusTop: 0.003,
      radiusBottom: 0.003,
      height: 0.004,
      radialSegments: 6,
    },
    baseBoltOffsets.map(([boltX, boltZ]) => ({
      position: [boltX, 0.0175, boltZ],
    })),
  );

  const uprightHeight = 0.464;
  const uprightCenterY = 0.017 + uprightHeight / 2;
  const uprightProfile = buildExtrudedProfile(
    tracker,
    palette,
    "gemini:extrusion:upright",
    0.02,
    uprightHeight,
    0.02,
    "y",
    {
      name: "gemini-2020-upright",
      cornerRadius: 0.002,
      slotWidth: 0.005,
      slotDepth: 0.002,
      insetMargin: 0.008,
    },
  );
  uprightProfile.position.set(0, uprightCenterY, -0.04);
  root.add(uprightProfile);

  const gussetGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.024, 0.036, 0.036, 0.003, 2),
  );
  root.add(
    tracker.createMesh(gussetGeometry, palette.darkAnodized, {
      position: [0, 0.035, -0.018],
    }),
    tracker.createMesh(gussetGeometry, palette.darkAnodized, {
      position: [0, 0.453, -0.014],
    }),
  );

  const boomProfile = buildExtrudedProfile(
    tracker,
    palette,
    "gemini:extrusion:boom",
    0.02,
    0.02,
    0.24,
    "z",
    {
      name: "gemini-2020-boom",
      cornerRadius: 0.002,
      slotWidth: 0.005,
      slotDepth: 0.002,
      insetMargin: 0.008,
    },
  );
  boomProfile.position.set(0, 0.471, 0.07);
  root.add(boomProfile);

  const mountBracketGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.038, 0.024, 0.028, 0.004, 2),
  );
  const ballJointGeometry = tracker.trackGeometry(
    new SphereGeometry(0.01, 16, 14),
  );
  const lockKnobGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.007, 0.007, 0.016, 14),
  );
  const tripodStemGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0055, 0.0055, 0.018, 14),
  );
  root.add(
    tracker.createMesh(mountBracketGeometry, palette.darkAnodized, {
      position: [0, 0.456, 0.176],
    }),
    tracker.createMesh(ballJointGeometry, palette.machinedSteel, {
      position: [0, 0.445, 0.18],
    }),
    tracker.createMesh(lockKnobGeometry, palette.brushedAluminum, {
      position: [0.022, 0.456, 0.176],
      rotation: [0, 0, Math.PI / 2],
    }),
    tracker.createMesh(tripodStemGeometry, palette.charcoalHousing, {
      position: [0, 0.442, 0.184],
      rotation: [0.3, 0, 0],
    }),
  );

  const cameraMount = new Group();
  cameraMount.name = "orbbec-gemini-335-head";
  cameraMount.position.set(0, 0.436, 0.188);
  cameraMount.rotation.x = 34 * DEG_TO_RAD;
  root.add(cameraMount);

  const barBodyGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.135, 0.038, 0.036, 0.007, 4),
  );
  const frontBezelRimGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.131, 0.034, 0.005, 0.004, 3),
  );
  const rearVentSlotGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.098, 0.005, 0.003, 0.001, 2),
  );
  cameraMount.add(
    tracker.createMesh(barBodyGeometry, palette.darkAnodized, {
      name: "gemini-camera-bar",
    }),
    tracker.createMesh(frontBezelRimGeometry, palette.brushedAluminum, {
      position: [0, 0, 0.016],
    }),
    tracker.createMesh(rearVentSlotGeometry, palette.recessShadow, {
      position: [0, 0.006, -0.0175],
      castShadow: false,
    }),
    tracker.createMesh(rearVentSlotGeometry, palette.recessShadow, {
      position: [0, -0.006, -0.0175],
      castShadow: false,
    }),
  );

  const visorPocketGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.128, 0.032, 0.003, 0.003, 2),
  );
  cameraMount.add(
    tracker.createMesh(visorPocketGeometry, palette.lensGlass, {
      position: [0, 0, 0.0174],
      castShadow: false,
    }),
  );

  const faceplateTexture = tracker.trackTexture(createOrbbecFaceplateTexture());
  const faceplateMaterial = tracker.trackMaterial(
    new MeshStandardMaterial({
      color: faceplateTexture ? 0xffffff : 0x101620,
      map: faceplateTexture,
      roughness: 0.1,
      metalness: 0.2,
    }),
  );
  const faceplateGeometry = tracker.trackGeometry(
    new PlaneGeometry(0.124, 0.029),
  );
  cameraMount.add(
    tracker.createMesh(faceplateGeometry, faceplateMaterial, {
      name: "gemini-optical-faceplate",
      position: [0, 0, 0.0191],
      castShadow: false,
      receiveShadow: false,
    }),
  );

  const apertureOuterGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0076, 0.0076, 0.0024, 18),
  );
  const apertureRecessGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0064, 0.0064, 0.0028, 18),
  );
  const stereoLensGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0054, 0.0054, 0.0032, 18),
  );
  for (const lensX of [-0.042, -0.011, 0.01, 0.042]) {
    cameraMount.add(
      tracker.createMesh(apertureOuterGeometry, palette.charcoalHousing, {
        position: [lensX, -0.002, 0.0184],
        rotation: [Math.PI / 2, 0, 0],
        castShadow: false,
      }),
      tracker.createMesh(apertureRecessGeometry, palette.recessShadow, {
        position: [lensX, -0.002, 0.0186],
        rotation: [Math.PI / 2, 0, 0],
        castShadow: false,
      }),
      tracker.createMesh(stereoLensGeometry, palette.lensGlass, {
        position: [lensX, -0.002, 0.0189],
        rotation: [Math.PI / 2, 0, 0],
        castShadow: false,
      }),
    );
  }

  const statusLedGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.012, 0.003, 0.003, 0.0008, 2),
  );
  cameraMount.add(
    tracker.createMesh(statusLedGeometry, palette.statusLed, {
      name: "gemini-status-led",
      position: [0.052, 0.011, 0.0188],
      castShadow: false,
    }),
  );

  const usbPlugGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.012, 0.01, 0.014, 0.002, 2),
  );
  const strainReliefGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0046, 0.0036, 0.014, 12),
  );
  cameraMount.add(
    tracker.createMesh(usbPlugGeometry, palette.rubberMatte, {
      position: [0.072, 0, -0.002],
    }),
    tracker.createMesh(strainReliefGeometry, palette.rubberMatte, {
      position: [0.082, 0, -0.002],
      rotation: [0, 0, Math.PI / 2],
    }),
  );

  const usbCableCurve = new CatmullRomCurve3([
    new Vector3(0.082, 0.436, 0.184),
    new Vector3(0.094, 0.448, 0.155),
    new Vector3(0.032, 0.476, 0.095),
    new Vector3(0.014, 0.474, -0.032),
    new Vector3(0.014, 0.24, -0.052),
    new Vector3(0.014, 0.022, -0.058),
  ]);
  const usbCableGeometry = tracker.trackGeometry(
    new TubeGeometry(usbCableCurve, 24, 0.0032, 8, false),
  );
  root.add(
    tracker.createMesh(usbCableGeometry, palette.rubberMatte, {
      name: "gemini-usbc-cable",
    }),
  );

  const frustumGroup = buildCameraFrustum(
    tracker,
    0x14b8a6,
    0.6,
    0.46,
    0.28,
    0.021,
  );
  let frustumVisible = false;

  return {
    id: "orbbec-gemini-335",
    root,
    applyTelemetry(telemetry: HardwareTwinTelemetry) {
      updateStatusLedMaterial(palette.statusLed, telemetry);
    },
    setShowFrustum(visible: boolean) {
      if (visible === frustumVisible) return;
      frustumVisible = visible;
      if (visible) {
        cameraMount.add(frustumGroup);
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
