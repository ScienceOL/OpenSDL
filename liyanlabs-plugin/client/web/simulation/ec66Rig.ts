import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  type Object3D,
  type Vector3,
} from "three";
import type { HardwareTwinTelemetry } from "../../shared/core/liveLabSimulation";
import {
  createArticulatedRig,
  validateArticulatedHierarchy,
  type ArticulatedRigSpec,
} from "./articulatedRig";
import { createEliteNameplateTexture } from "./models/decals";
import {
  clampRange,
  ModelResourceTracker,
  sanitizeFinite,
  updateStatusLedMaterial,
  type HardwareMaterialPalette,
  type HardwareModelInstance,
} from "./models/types";
import { acquirePooledGltfRig } from "./pooledGltfRig";
import { enhanceGltfMaterials } from "./studio";

export type Ec66JointAngles = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
];

const EC66_RIG_SPEC: ArticulatedRigSpec = {
  label: "EC66",
  baseNode: "base_link",
  toolNode: "tool0",
  joints: [
    { name: "joint1", axis: "z" },
    { name: "joint2", axis: "y" },
    { name: "joint3", axis: "y" },
    { name: "joint4", axis: "y" },
    { name: "joint5", axis: "z" },
    { name: "joint6", axis: "-y" },
  ],
};

const DEG_TO_RAD = Math.PI / 180;

export const EC66_DEFAULT_JOINTS_DEG: Ec66JointAngles = [
  -112, -126, 114, -78, 90, 0,
];

export const EC66_DEFAULT_JOINTS_RAD: Ec66JointAngles = [
  EC66_DEFAULT_JOINTS_DEG[0] * DEG_TO_RAD,
  EC66_DEFAULT_JOINTS_DEG[1] * DEG_TO_RAD,
  EC66_DEFAULT_JOINTS_DEG[2] * DEG_TO_RAD,
  EC66_DEFAULT_JOINTS_DEG[3] * DEG_TO_RAD,
  EC66_DEFAULT_JOINTS_DEG[4] * DEG_TO_RAD,
  EC66_DEFAULT_JOINTS_DEG[5] * DEG_TO_RAD,
];

export const EC66_GRIPPER_MAX_WIDTH_MM = 50;
const DEFAULT_GRIPPER_RATIO = 0.55;
const EC66_MODEL_CODE = "EC66-6-914";

export interface Ec66Rig extends HardwareModelInstance {
  readonly id: "elite-es66-robot";
  readonly root: Group;
  readonly scene: Group;
  readonly joints: readonly Object3D[];
  readonly tool: Object3D;
  setJoints(angles: Ec66JointAngles): void;
  setGripperRatio(ratio: number): void;
  setGripperWidthMm(widthMm: number): void;
  toolPosition(): Vector3;
  basePosition(): Vector3;
}

interface ParallelGripperAssembly {
  readonly group: Group;
  readonly leftJaw: Group;
  readonly rightJaw: Group;
}

function attachBaseAssembly(
  base: Object3D,
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): Group {
  const baseAttachments = new Group();
  baseAttachments.name = "ec66-base-attachments";
  baseAttachments.rotation.set(Math.PI / 2, 0, 0);
  base.add(baseAttachments);

  const riserPadGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.084, 0.088, 0.006, 36),
  );
  baseAttachments.add(
    tracker.createMesh(riserPadGeometry, palette.darkAnodized, {
      name: "ec66-base-riser-pad",
      position: [0, 0.003, 0],
    }),
  );

  const baseBoltGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0045, 0.0045, 0.005, 6),
  );
  for (let boltIndex = 0; boltIndex < 4; boltIndex += 1) {
    const boltAngle = (boltIndex * Math.PI) / 2 + Math.PI / 4;
    baseAttachments.add(
      tracker.createMesh(baseBoltGeometry, palette.machinedSteel, {
        position: [
          Math.cos(boltAngle) * 0.08,
          0.0075,
          Math.sin(boltAngle) * 0.08,
        ],
      }),
    );
  }

  const statusLedRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.062, 0.062, 0.004, 36),
  );
  baseAttachments.add(
    tracker.createMesh(statusLedRingGeometry, palette.statusLed, {
      name: "ec66-status-ring",
      position: [0, 0.0225, 0],
      castShadow: false,
    }),
  );

  const nameplateBezelGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0754, 0.0754, 0.01, 24, 1, true, -0.16, 0.32),
  );
  baseAttachments.add(
    tracker.createMesh(nameplateBezelGeometry, palette.darkAnodized, {
      name: "ec66-base-nameplate-bezel",
      position: [0, 0.011, 0],
      castShadow: false,
    }),
  );

  const nameplateTexture = tracker.trackTexture(
    createEliteNameplateTexture(EC66_MODEL_CODE),
  );
  const nameplateMaterial = tracker.trackMaterial(
    new MeshStandardMaterial({
      color: nameplateTexture ? 0xffffff : 0xd0d7e2,
      map: nameplateTexture,
      roughness: 0.32,
      metalness: 0.55,
    }),
  );
  const nameplateGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0758, 0.0758, 0.009, 24, 1, true, -0.15, 0.3),
  );
  baseAttachments.add(
    tracker.createMesh(nameplateGeometry, nameplateMaterial, {
      name: "ec66-base-nameplate",
      position: [0, 0.011, 0],
      castShadow: false,
    }),
  );

  return baseAttachments;
}

function attachParallelGripper(
  tool: Object3D,
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): ParallelGripperAssembly {
  const gripperRoot = new Group();
  gripperRoot.name = "ec66-parallel-gripper";
  tool.add(gripperRoot);

  const adapterFlangeGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.032, 0.034, 0.012, 24),
  );
  gripperRoot.add(
    tracker.createMesh(adapterFlangeGeometry, palette.machinedSteel, {
      name: "ec66-iso-flange-adapter",
      position: [0, 0, 0.006],
      rotation: [Math.PI / 2, 0, 0],
    }),
  );

  const flangeBoltGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0026, 0.0026, 0.004, 6),
  );
  for (let boltIndex = 0; boltIndex < 4; boltIndex += 1) {
    const boltAngle = (boltIndex * Math.PI) / 2 + Math.PI / 4;
    gripperRoot.add(
      tracker.createMesh(flangeBoltGeometry, palette.darkAnodized, {
        position: [
          Math.cos(boltAngle) * 0.025,
          Math.sin(boltAngle) * 0.025,
          0.0125,
        ],
        rotation: [Math.PI / 2, 0, 0],
      }),
    );
  }

  const toolLedGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0326, 0.0326, 0.0035, 24),
  );
  gripperRoot.add(
    tracker.createMesh(toolLedGeometry, palette.statusLed, {
      name: "ec66-tool-status-ring",
      position: [0, 0, 0.014],
      rotation: [Math.PI / 2, 0, 0],
      castShadow: false,
    }),
  );

  const gripperBodyCoreGeometry = tracker.trackGeometry(
    new BoxGeometry(0.064, 0.038, 0.048),
  );
  gripperRoot.add(
    tracker.createMesh(gripperBodyCoreGeometry, palette.darkAnodized, {
      name: "ec66-gripper-body",
      position: [0, 0, 0.04],
    }),
  );

  const gripperBevelTrimGeometry = tracker.trackGeometry(
    new BoxGeometry(0.056, 0.042, 0.04),
  );
  gripperRoot.add(
    tracker.createMesh(gripperBevelTrimGeometry, palette.charcoalHousing, {
      name: "ec66-gripper-bevel-trim",
      position: [0, 0, 0.04],
    }),
  );

  const jawRailGeometry = tracker.trackGeometry(
    new BoxGeometry(0.072, 0.018, 0.008),
  );
  gripperRoot.add(
    tracker.createMesh(jawRailGeometry, palette.machinedSteel, {
      name: "ec66-gripper-jaw-rail",
      position: [0, 0, 0.068],
    }),
  );

  const jawFingerGeometry = tracker.trackGeometry(
    new BoxGeometry(0.01, 0.016, 0.05),
  );
  const jawPadGeometry = tracker.trackGeometry(
    new BoxGeometry(0.0035, 0.014, 0.028),
  );

  const leftJaw = new Group();
  leftJaw.name = "ec66-gripper-jaw-left";
  leftJaw.add(
    tracker.createMesh(jawFingerGeometry, palette.brushedAluminum, {
      position: [0, 0, 0.097],
    }),
    tracker.createMesh(jawPadGeometry, palette.rubberMatte, {
      position: [0.0055, 0, 0.107],
    }),
  );

  const rightJaw = new Group();
  rightJaw.name = "ec66-gripper-jaw-right";
  rightJaw.add(
    tracker.createMesh(jawFingerGeometry, palette.brushedAluminum, {
      position: [0, 0, 0.097],
    }),
    tracker.createMesh(jawPadGeometry, palette.rubberMatte, {
      position: [-0.0055, 0, 0.107],
    }),
  );
  gripperRoot.add(leftJaw, rightJaw);

  return { group: gripperRoot, leftJaw, rightJaw };
}

export function validateEc66Hierarchy(scene: Object3D) {
  return validateArticulatedHierarchy(scene, EC66_RIG_SPEC);
}

export function createEc66Rig(source: Group): Ec66Rig {
  const articulated = createArticulatedRig(source, EC66_RIG_SPEC);
  const root = new Group();
  root.name = "elite-es66-robot";
  root.add(articulated.scene);

  const tracker = new ModelResourceTracker();
  const palette = tracker.createPalette();
  const baseAttachments = attachBaseAssembly(
    articulated.base,
    tracker,
    palette,
  );
  const gripper = attachParallelGripper(articulated.tool, tracker, palette);
  const jointAnglesBuffer: [number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0,
  ];

  function setJoints(angles: Ec66JointAngles): void {
    root.updateWorldMatrix(true, false);
    articulated.setJoints(angles);
  }

  function setGripperRatio(ratioValue: number): void {
    const clamped = clampRange(ratioValue, 0, 1);
    const halfGap = 0.009 + clamped * 0.021;
    gripper.leftJaw.position.x = -halfGap;
    gripper.rightJaw.position.x = halfGap;
  }

  function setGripperWidthMm(widthMm: number): void {
    const clampedWidth = clampRange(widthMm, 0, EC66_GRIPPER_MAX_WIDTH_MM);
    setGripperRatio(clampedWidth / EC66_GRIPPER_MAX_WIDTH_MM);
  }

  setJoints(EC66_DEFAULT_JOINTS_RAD);
  setGripperRatio(DEFAULT_GRIPPER_RATIO);

  return {
    id: "elite-es66-robot",
    root,
    scene: articulated.scene,
    joints: articulated.joints,
    tool: articulated.tool,
    setJoints,
    setGripperRatio,
    setGripperWidthMm,
    toolPosition: articulated.toolPosition,
    basePosition: articulated.basePosition,
    applyTelemetry(telemetry: HardwareTwinTelemetry) {
      updateStatusLedMaterial(palette.statusLed, telemetry);
      if (telemetry.jointsRad && telemetry.jointsRad.length > 0) {
        for (let jointIndex = 0; jointIndex < 6; jointIndex += 1) {
          jointAnglesBuffer[jointIndex] = clampRange(
            sanitizeFinite(
              telemetry.jointsRad[jointIndex],
              EC66_DEFAULT_JOINTS_RAD[jointIndex],
            ),
            -Math.PI * 2,
            Math.PI * 2,
          );
        }
        setJoints(jointAnglesBuffer);
      } else {
        setJoints(EC66_DEFAULT_JOINTS_RAD);
      }
      setGripperRatio(
        sanitizeFinite(telemetry.gripperRatio, DEFAULT_GRIPPER_RATIO),
      );
    },
    dispose() {
      baseAttachments.removeFromParent();
      gripper.group.removeFromParent();
      tracker.dispose();
      articulated.dispose();
      root.removeFromParent();
    },
  };
}

export function acquireEc66Asset(
  ready: (rig: Ec66Rig) => void,
  failed: () => void,
): () => void {
  return acquirePooledGltfRig({
    key: "laboratory:ec66",
    assetPath: "laboratory/ec66/ec66.glb",
    prepare: (scene) => {
      validateEc66Hierarchy(scene);
      enhanceGltfMaterials(scene);
    },
    createRig: createEc66Rig,
    ready,
    failed,
  });
}
