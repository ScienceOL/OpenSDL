import {
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
} from "three";
import type { HardwareTwinTelemetry } from "../../../shared/core/liveLabSimulation";
import { createEliteNameplateTexture } from "./decals";
import {
  addInstancedBoxes,
  addInstancedCylinders,
  type InstanceTransform,
} from "./extrudedProfile";
import {
  clampRange,
  createRoundedBoxGeometry,
  ModelResourceTracker,
  sanitizeFinite,
  updateStatusLedMaterial,
  type HardwareMaterialPalette,
  type HardwareModelInstance,
} from "./types";

const DEFAULT_JOINTS_RAD: readonly [
  number,
  number,
  number,
  number,
  number,
  number,
] = [-0.34, 0.44, 1.24, 1.46, 0, 0.34];
const DEFAULT_GRIPPER_RATIO = 0.55;

interface GripperJawGeometries {
  readonly carriage: BufferGeometry;
  readonly finger: BufferGeometry;
  readonly pad: BufferGeometry;
  readonly bolt: BufferGeometry;
}

function buildGripperJaw(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  geometries: GripperJawGeometries,
  sideSign: -1 | 1,
): Group {
  const jawGroup = new Group();
  jawGroup.name =
    sideSign < 0 ? "es66-gripper-jaw-left" : "es66-gripper-jaw-right";
  jawGroup.add(
    tracker.createMesh(geometries.carriage, palette.charcoalHousing, {
      position: [sideSign * 0.001, 0.074, 0],
    }),
    tracker.createMesh(geometries.finger, palette.brushedAluminum, {
      position: [0, 0.098, 0],
    }),
    tracker.createMesh(geometries.pad, palette.rubberMatte, {
      position: [-sideSign * 0.0058, 0.11, 0],
    }),
    tracker.createMesh(geometries.bolt, palette.machinedSteel, {
      position: [sideSign * 0.0052, 0.09, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
  );
  const grooveTransforms: InstanceTransform[] = [];
  for (let ribIndex = 0; ribIndex < 4; ribIndex += 1) {
    grooveTransforms.push({
      position: [-sideSign * 0.008, 0.099 + ribIndex * 0.007, 0],
    });
  }
  addInstancedBoxes(
    jawGroup,
    tracker,
    palette.recessShadow,
    {
      size: [0.0014, 0.0022, 0.015],
      bevel: [0.0004, 2],
      geometryKey: "es66:gripper:jaw-groove",
      castShadow: false,
    },
    grooveTransforms,
  );
  return jawGroup;
}

export function createEliteEs66Model(): HardwareModelInstance {
  const tracker = new ModelResourceTracker();
  const palette = tracker.createPalette();
  const root = new Group();
  root.name = "elite-es66-robot";

  const baseFlangeGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.084, 0.092, 0.024, 28),
  );
  root.add(
    tracker.createMesh(baseFlangeGeometry, palette.satinWhite, {
      name: "es66-mounting-flange",
      position: [0, 0.012, 0],
    }),
  );

  const flangeBoltPocketTransforms: InstanceTransform[] = [];
  const flangeBoltTransforms: InstanceTransform[] = [];
  for (let boltIndex = 0; boltIndex < 4; boltIndex += 1) {
    const angle = (boltIndex * Math.PI) / 2 + Math.PI / 4;
    const boltX = Math.cos(angle) * 0.074;
    const boltZ = Math.sin(angle) * 0.074;
    flangeBoltPocketTransforms.push({ position: [boltX, 0.023, boltZ] });
    flangeBoltTransforms.push({ position: [boltX, 0.024, boltZ] });
  }
  addInstancedCylinders(
    root,
    tracker,
    palette.recessShadow,
    {
      radiusTop: 0.0085,
      radiusBottom: 0.0085,
      height: 0.004,
      radialSegments: 14,
      castShadow: false,
    },
    flangeBoltPocketTransforms,
  );
  addInstancedCylinders(
    root,
    tracker,
    palette.machinedSteel,
    {
      radiusTop: 0.0055,
      radiusBottom: 0.0055,
      height: 0.008,
      radialSegments: 6,
    },
    flangeBoltTransforms,
  );

  const ledRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.073, 0.073, 0.006, 28),
  );
  root.add(
    tracker.createMesh(ledRingGeometry, palette.statusLed, {
      name: "es66-status-ring",
      position: [0, 0.027, 0],
      castShadow: false,
    }),
  );

  const baseCollarGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.068, 0.07, 0.026, 24),
  );
  root.add(
    tracker.createMesh(baseCollarGeometry, palette.darkAnodized, {
      position: [0, 0.043, 0],
    }),
  );

  const basePedestalGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.064, 0.066, 0.102, 24),
  );
  const baseSealRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0648, 0.0648, 0.005, 24),
  );
  root.add(
    tracker.createMesh(basePedestalGeometry, palette.satinWhite, {
      name: "es66-base-pedestal",
      position: [0, 0.107, 0],
    }),
    tracker.createMesh(baseSealRingGeometry, palette.recessShadow, {
      position: [0, 0.1565, 0],
      castShadow: false,
    }),
  );

  const nameplateTexture = tracker.trackTexture(createEliteNameplateTexture());
  const nameplateMaterial = tracker.trackMaterial(
    new MeshStandardMaterial({
      color: nameplateTexture ? 0xffffff : 0xd0d7e2,
      map: nameplateTexture,
      roughness: 0.32,
      metalness: 0.55,
    }),
  );
  const nameplateGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0662, 0.0662, 0.064, 24, 1, true, -0.56, 1.12),
  );
  root.add(
    tracker.createMesh(nameplateGeometry, nameplateMaterial, {
      name: "es66-base-nameplate",
      position: [0, 0.106, 0],
      castShadow: false,
    }),
  );

  const baseYaw = new Group();
  baseYaw.name = "es66-joint-1-base-yaw";
  baseYaw.position.set(0, 0.158, 0);
  root.add(baseYaw);

  const turretGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.056, 0.06, 0.088, 24),
  );
  baseYaw.add(
    tracker.createMesh(turretGeometry, palette.satinWhite, {
      position: [0, 0.044, 0],
    }),
  );

  const turretAccentGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.061, 0.061, 0.008, 24),
  );
  baseYaw.add(
    tracker.createMesh(turretAccentGeometry, palette.brandBlue, {
      position: [0, 0.006, 0],
      castShadow: false,
    }),
  );

  const turretCapGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.052, 0.056, 0.018, 24),
  );
  const turretCollarBevelGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.057, 0.057, 0.004, 24),
  );
  baseYaw.add(
    tracker.createMesh(turretCollarBevelGeometry, palette.recessShadow, {
      position: [0, 0.088, 0],
      castShadow: false,
    }),
    tracker.createMesh(turretCapGeometry, palette.darkAnodized, {
      position: [0, 0.097, 0],
    }),
  );

  const shoulderPitch = new Group();
  shoulderPitch.name = "es66-joint-2-shoulder-pitch";
  shoulderPitch.position.set(0.068, 0.044, 0);
  baseYaw.add(shoulderPitch);

  const shoulderHubGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.053, 0.053, 0.114, 24),
  );
  const shoulderSealRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0538, 0.0538, 0.005, 24),
  );
  shoulderPitch.add(
    tracker.createMesh(shoulderHubGeometry, palette.satinWhite, {
      position: [-0.012, 0, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
    tracker.createMesh(shoulderSealRingGeometry, palette.recessShadow, {
      position: [-0.068, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      castShadow: false,
    }),
    tracker.createMesh(shoulderSealRingGeometry, palette.recessShadow, {
      position: [0.043, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      castShadow: false,
    }),
  );

  const shoulderCapGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.051, 0.053, 0.018, 24),
  );
  shoulderPitch.add(
    tracker.createMesh(shoulderCapGeometry, palette.darkAnodized, {
      position: [0.052, 0, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
  );

  const shoulderRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0545, 0.0545, 0.007, 24),
  );
  shoulderPitch.add(
    tracker.createMesh(shoulderRingGeometry, palette.brandBlue, {
      position: [0.036, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      castShadow: false,
    }),
  );

  const upperArmLength = 0.39;
  const upperArmGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.037, 0.043, upperArmLength, 22),
  );
  shoulderPitch.add(
    tracker.createMesh(upperArmGeometry, palette.satinWhite, {
      name: "es66-upper-arm",
      position: [0, upperArmLength / 2, 0],
    }),
  );

  const upperElbowCollarGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.044, 0.044, 0.082, 22),
  );
  shoulderPitch.add(
    tracker.createMesh(upperElbowCollarGeometry, palette.satinWhite, {
      position: [-0.012, upperArmLength, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
  );
  const upperElbowCapGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.042, 0.044, 0.016, 22),
  );
  const elbowSealRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0446, 0.0446, 0.005, 22),
  );
  shoulderPitch.add(
    tracker.createMesh(elbowSealRingGeometry, palette.recessShadow, {
      position: [-0.053, upperArmLength, 0],
      rotation: [0, 0, Math.PI / 2],
      castShadow: false,
    }),
    tracker.createMesh(upperElbowCapGeometry, palette.darkAnodized, {
      position: [0.036, upperArmLength, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
  );

  const elbowPitch = new Group();
  elbowPitch.name = "es66-joint-3-elbow-pitch";
  elbowPitch.position.set(-0.06, upperArmLength, 0);
  shoulderPitch.add(elbowPitch);

  const elbowHubGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.042, 0.042, 0.092, 22),
  );
  const elbowCapSealGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0428, 0.0428, 0.004, 22),
  );
  elbowPitch.add(
    tracker.createMesh(elbowHubGeometry, palette.satinWhite, {
      position: [0.008, 0, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
    tracker.createMesh(elbowCapSealGeometry, palette.recessShadow, {
      position: [-0.036, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      castShadow: false,
    }),
  );

  const elbowCapGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.04, 0.042, 0.016, 22),
  );
  elbowPitch.add(
    tracker.createMesh(elbowCapGeometry, palette.darkAnodized, {
      position: [-0.044, 0, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
  );

  const elbowRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0435, 0.0435, 0.006, 22),
  );
  elbowPitch.add(
    tracker.createMesh(elbowRingGeometry, palette.brandBlue, {
      position: [-0.028, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      castShadow: false,
    }),
  );

  const forearmLength = 0.35;
  const forearmGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.028, 0.034, forearmLength, 20),
  );
  elbowPitch.add(
    tracker.createMesh(forearmGeometry, palette.satinWhite, {
      name: "es66-forearm",
      position: [0, forearmLength / 2, 0],
    }),
  );

  const wrist1 = new Group();
  wrist1.name = "es66-joint-4-wrist-1";
  wrist1.position.set(0.052, forearmLength, 0);
  elbowPitch.add(wrist1);

  const wrist1HubGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.033, 0.033, 0.088, 20),
  );
  const wrist1SealGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0338, 0.0338, 0.004, 20),
  );
  wrist1.add(
    tracker.createMesh(wrist1HubGeometry, palette.satinWhite, {
      position: [-0.012, 0, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
    tracker.createMesh(wrist1SealGeometry, palette.recessShadow, {
      position: [-0.055, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      castShadow: false,
    }),
    tracker.createMesh(wrist1SealGeometry, palette.recessShadow, {
      position: [0.031, 0, 0],
      rotation: [0, 0, Math.PI / 2],
      castShadow: false,
    }),
  );

  const wrist1CapGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.031, 0.033, 0.014, 20),
  );
  wrist1.add(
    tracker.createMesh(wrist1CapGeometry, palette.darkAnodized, {
      position: [0.038, 0, 0],
      rotation: [0, 0, Math.PI / 2],
    }),
  );

  const wrist1StemGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.029, 0.03, 0.082, 20),
  );
  wrist1.add(
    tracker.createMesh(wrist1StemGeometry, palette.satinWhite, {
      position: [0, 0.041, 0],
    }),
  );

  const wrist2 = new Group();
  wrist2.name = "es66-joint-5-wrist-2";
  wrist2.position.set(0, 0.082, 0);
  wrist1.add(wrist2);

  const wrist2BodyGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.03, 0.031, 0.064, 20),
  );
  const wrist2SealGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0316, 0.0316, 0.004, 20),
  );
  wrist2.add(
    tracker.createMesh(wrist2SealGeometry, palette.recessShadow, {
      position: [0, 0.002, 0],
      castShadow: false,
    }),
    tracker.createMesh(wrist2BodyGeometry, palette.satinWhite, {
      position: [0, 0.032, 0],
    }),
    tracker.createMesh(wrist2SealGeometry, palette.recessShadow, {
      position: [0, 0.063, 0],
      castShadow: false,
    }),
  );

  const wrist2RingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0315, 0.0315, 0.006, 20),
  );
  wrist2.add(
    tracker.createMesh(wrist2RingGeometry, palette.brandBlue, {
      position: [0, 0.056, 0],
      castShadow: false,
    }),
  );

  const wrist3 = new Group();
  wrist3.name = "es66-joint-6-wrist-3";
  wrist3.position.set(0, 0.064, 0);
  wrist2.add(wrist3);

  const flangeGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.031, 0.031, 0.02, 20),
  );
  wrist3.add(
    tracker.createMesh(flangeGeometry, palette.darkAnodized, {
      name: "es66-tool-flange",
      position: [0, 0.01, 0],
    }),
  );

  const toolLedGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0318, 0.0318, 0.004, 20),
  );
  wrist3.add(
    tracker.createMesh(toolLedGeometry, palette.statusLed, {
      position: [0, 0.019, 0],
      castShadow: false,
    }),
  );

  const gripperRoot = new Group();
  gripperRoot.name = "es66-parallel-gripper";
  gripperRoot.position.set(0, 0.02, 0);
  wrist3.add(gripperRoot);

  const gripperNeckGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.022, 0.026, 0.016, 16),
  );
  gripperRoot.add(
    tracker.createMesh(gripperNeckGeometry, palette.brushedAluminum, {
      position: [0, 0.008, 0],
    }),
  );

  const gripperBodyGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.068, 0.05, 0.038, 0.005, 3),
  );
  const gripperSideTrimGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.005, 0.044, 0.032, 0.0015, 2),
  );
  const gripperRailPocketGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.064, 0.007, 0.024, 0.0015, 2),
  );
  gripperRoot.add(
    tracker.createMesh(gripperBodyGeometry, palette.darkAnodized, {
      name: "es66-gripper-body",
      position: [0, 0.041, 0],
    }),
    tracker.createMesh(gripperSideTrimGeometry, palette.brushedAluminum, {
      position: [-0.0345, 0.041, 0],
    }),
    tracker.createMesh(gripperSideTrimGeometry, palette.brushedAluminum, {
      position: [0.0345, 0.041, 0],
    }),
    tracker.createMesh(gripperRailPocketGeometry, palette.recessShadow, {
      position: [0, 0.066, 0],
      castShadow: false,
    }),
  );

  const jawRailGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.072, 0.007, 0.018, 0.0015, 2),
  );
  gripperRoot.add(
    tracker.createMesh(jawRailGeometry, palette.machinedSteel, {
      position: [0, 0.07, 0],
    }),
  );

  const sharedJawGeometries: GripperJawGeometries = {
    carriage: tracker.trackGeometry(
      createRoundedBoxGeometry(0.014, 0.014, 0.022, 0.002, 2),
    ),
    finger: tracker.trackGeometry(
      createRoundedBoxGeometry(0.009, 0.052, 0.018, 0.0022, 2),
    ),
    pad: tracker.trackGeometry(
      createRoundedBoxGeometry(0.0045, 0.032, 0.016, 0.0012, 2),
    ),
    bolt: tracker.trackGeometry(new CylinderGeometry(0.0018, 0.0018, 0.003, 6)),
  };
  const leftJaw = buildGripperJaw(tracker, palette, sharedJawGeometries, -1);
  const rightJaw = buildGripperJaw(tracker, palette, sharedJawGeometries, 1);
  gripperRoot.add(leftJaw, rightJaw);

  const cableCurve = new CatmullRomCurve3([
    new Vector3(0.031, -0.025, 0.006),
    new Vector3(0.054, -0.005, 0.018),
    new Vector3(0.058, 0.028, 0.014),
    new Vector3(0.034, 0.044, 0.004),
  ]);
  const cableGeometry = tracker.trackGeometry(
    new TubeGeometry(cableCurve, 18, 0.0036, 8, false),
  );
  gripperRoot.add(
    tracker.createMesh(cableGeometry, palette.rubberMatte, {
      name: "es66-gripper-sensor-cable",
    }),
  );

  const jointBindings: readonly {
    group: Group;
    axis: "x" | "y";
    defaultRad: number;
  }[] = [
    { group: baseYaw, axis: "y", defaultRad: DEFAULT_JOINTS_RAD[0] },
    { group: shoulderPitch, axis: "x", defaultRad: DEFAULT_JOINTS_RAD[1] },
    { group: elbowPitch, axis: "x", defaultRad: DEFAULT_JOINTS_RAD[2] },
    { group: wrist1, axis: "x", defaultRad: DEFAULT_JOINTS_RAD[3] },
    { group: wrist2, axis: "y", defaultRad: DEFAULT_JOINTS_RAD[4] },
    { group: wrist3, axis: "y", defaultRad: DEFAULT_JOINTS_RAD[5] },
  ];

  function applyJointPose(joints: readonly number[]): void {
    for (
      let jointIndex = 0;
      jointIndex < jointBindings.length;
      jointIndex += 1
    ) {
      const binding = jointBindings[jointIndex];
      binding.group.rotation[binding.axis] = clampRange(
        sanitizeFinite(joints[jointIndex], binding.defaultRad),
        -Math.PI * 2,
        Math.PI * 2,
      );
    }
  }

  function applyGripperRatio(ratioValue: number): void {
    const clamped = clampRange(ratioValue, 0, 1);
    const halfGap = 0.008 + clamped * 0.018;
    leftJaw.position.x = -halfGap;
    rightJaw.position.x = halfGap;
  }

  applyJointPose(DEFAULT_JOINTS_RAD);
  applyGripperRatio(DEFAULT_GRIPPER_RATIO);

  return {
    id: "elite-es66-robot",
    root,
    applyTelemetry(telemetry: HardwareTwinTelemetry) {
      updateStatusLedMaterial(palette.statusLed, telemetry);
      if (telemetry.jointsRad && telemetry.jointsRad.length > 0) {
        applyJointPose(telemetry.jointsRad);
      } else {
        applyJointPose(DEFAULT_JOINTS_RAD);
      }
      applyGripperRatio(
        sanitizeFinite(telemetry.gripperRatio, DEFAULT_GRIPPER_RATIO),
      );
    },
    dispose() {
      tracker.dispose(root);
    },
  };
}
