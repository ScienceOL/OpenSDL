import { CylinderGeometry, Group, MeshPhysicalMaterial, Object3D } from "three";
import type { HardwareTwinTelemetry } from "../../../shared/core/liveLabSimulation";
import { addInstancedCylinders, buildExtrudedProfile } from "./extrudedProfile";
import {
  buildPcrMicroplate,
  buildReagentBottle,
  buildThermalReceiverBlock,
} from "./labware";
import {
  addRubberFeet,
  clampRange,
  createRoundedBoxGeometry,
  ModelResourceTracker,
  sanitizeFinite,
  updateStatusLedMaterial,
  type HardwareMaterialPalette,
  type HardwareModelInstance,
} from "./types";

function buildJawCoupler(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): Group {
  const couplerGroup = new Group();
  const hubGeometry = tracker.getSharedGeometry(
    "laiyu:coupler:hub",
    () => new CylinderGeometry(0.0095, 0.0095, 0.009, 16),
  );
  const spiderGeometry = tracker.getSharedGeometry(
    "laiyu:coupler:spider",
    () => new CylinderGeometry(0.0092, 0.0092, 0.005, 16),
  );
  couplerGroup.add(
    tracker.createMesh(hubGeometry, palette.brushedAluminum, {
      position: [0, 0.0065, 0],
    }),
    tracker.createMesh(spiderGeometry, palette.rubberMatte, {
      position: [0, 0, 0],
    }),
    tracker.createMesh(hubGeometry, palette.brushedAluminum, {
      position: [0, -0.0065, 0],
    }),
  );
  return couplerGroup;
}

function buildNema23Motor(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  name: string,
): Group {
  const motorGroup = new Group();
  motorGroup.name = name;

  const bodyGeometry = tracker.getSharedGeometry("laiyu:nema23:body", () =>
    createRoundedBoxGeometry(0.056, 0.056, 0.044, 0.004, 3),
  );
  motorGroup.add(tracker.createMesh(bodyGeometry, palette.darkAnodized));

  const flangeGeometry = tracker.getSharedGeometry("laiyu:nema23:flange", () =>
    createRoundedBoxGeometry(0.057, 0.057, 0.008, 0.003, 2),
  );
  const rearBellGeometry = tracker.getSharedGeometry(
    "laiyu:nema23:rear-bell",
    () => createRoundedBoxGeometry(0.055, 0.055, 0.01, 0.003, 2),
  );
  const seamGeometry = tracker.getSharedGeometry("laiyu:nema23:seam", () =>
    createRoundedBoxGeometry(0.0568, 0.0568, 0.003, 0.001, 2),
  );
  const pilotBossGeometry = tracker.getSharedGeometry(
    "laiyu:nema23:boss",
    () => new CylinderGeometry(0.017, 0.017, 0.004, 18),
  );
  const boltGeometry = tracker.getSharedGeometry(
    "laiyu:nema23:bolt",
    () => new CylinderGeometry(0.0022, 0.0022, 0.004, 6),
  );

  motorGroup.add(
    tracker.createMesh(flangeGeometry, palette.brushedAluminum, {
      position: [0, 0, 0.025],
    }),
    tracker.createMesh(rearBellGeometry, palette.brushedAluminum, {
      position: [0, 0, -0.026],
    }),
    tracker.createMesh(seamGeometry, palette.recessShadow, {
      position: [0, 0, 0.0205],
      castShadow: false,
    }),
    tracker.createMesh(seamGeometry, palette.recessShadow, {
      position: [0, 0, -0.0205],
      castShadow: false,
    }),
    tracker.createMesh(pilotBossGeometry, palette.machinedSteel, {
      position: [0, 0, 0.03],
      rotation: [Math.PI / 2, 0, 0],
    }),
  );

  const boltCorners: readonly [number, number][] = [
    [-0.022, -0.022],
    [0.022, -0.022],
    [-0.022, 0.022],
    [0.022, 0.022],
  ];
  for (const [boltX, boltY] of boltCorners) {
    motorGroup.add(
      tracker.createMesh(boltGeometry, palette.machinedSteel, {
        position: [boltX, boltY, -0.0315],
        rotation: [Math.PI / 2, 0, 0],
      }),
    );
  }

  return motorGroup;
}

export function createLaiyuXyzPipetteModel(): HardwareModelInstance {
  const tracker = new ModelResourceTracker();
  const palette = tracker.createPalette();
  const root = new Group();
  root.name = "laiyu-xyz-pipette";

  addRubberFeet(root, tracker, palette.rubberMatte, {
    offsetX: 0.225,
    offsetZ: 0.165,
    radiusTop: 0.016,
    radiusBottom: 0.018,
    height: 0.014,
  });

  const baseplateGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.52, 0.018, 0.4, 0.004, 3),
  );
  root.add(
    tracker.createMesh(baseplateGeometry, palette.brushedAluminum, {
      name: "laiyu-aluminum-baseplate",
      position: [0, 0.023, 0],
    }),
  );

  const yLinearRailGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.012, 0.008, 0.356, 0.0014, 2),
  );
  const yRailGrooveGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.004, 0.002, 0.35, 0.0005, 2),
  );
  for (const sideSign of [-1, 1]) {
    const railX = sideSign * 0.232;
    const baseRail = buildExtrudedProfile(
      tracker,
      palette,
      "laiyu:extrusion:base-y",
      0.024,
      0.024,
      0.372,
      "z",
    );
    baseRail.position.set(railX, 0.044, 0);
    root.add(
      baseRail,
      tracker.createMesh(yLinearRailGeometry, palette.darkAnodized, {
        position: [railX, 0.06, 0],
      }),
      tracker.createMesh(yRailGrooveGeometry, palette.machinedSteel, {
        position: [railX, 0.0642, 0],
      }),
    );
  }

  const yLeadscrewGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.004, 0.004, 0.36, 14),
  );
  root.add(
    tracker.createMesh(yLeadscrewGeometry, palette.machinedSteel, {
      position: [-0.21, 0.046, 0],
      rotation: [Math.PI / 2, 0, 0],
    }),
  );

  const yCoupler = buildJawCoupler(tracker, palette);
  yCoupler.rotation.x = Math.PI / 2;
  yCoupler.position.set(-0.21, 0.046, -0.158);
  root.add(yCoupler);

  const yMotor = buildNema23Motor(tracker, palette, "laiyu-nema23-y");
  yMotor.position.set(-0.21, 0.056, -0.195);
  root.add(yMotor);

  const leftReceiver = buildThermalReceiverBlock(tracker, palette);
  leftReceiver.group.position.set(-0.115, 0.032, 0.035);
  const leftPlate = buildPcrMicroplate(tracker, palette, {
    liquidHex: 0x38bdf8,
  });
  leftPlate.position.set(0, leftReceiver.plateSeatY, 0);
  leftReceiver.group.add(leftPlate);
  root.add(leftReceiver.group);

  const rightReceiver = buildThermalReceiverBlock(tracker, palette);
  rightReceiver.group.position.set(0.048, 0.032, 0.035);
  const rightPlate = buildPcrMicroplate(tracker, palette, {
    liquidHex: 0x34d399,
  });
  rightPlate.position.set(0, rightReceiver.plateSeatY, 0);
  rightReceiver.group.add(rightPlate);
  root.add(rightReceiver.group);

  const bottleRackGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.074, 0.026, 0.144, 0.004, 3),
  );
  const bottleWellRecessGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.026, 0.026, 0.004, 18),
  );
  root.add(
    tracker.createMesh(bottleRackGeometry, palette.darkAnodized, {
      name: "laiyu-bottle-rack",
      position: [0.166, 0.045, -0.042],
    }),
    tracker.createMesh(bottleWellRecessGeometry, palette.recessShadow, {
      position: [0.166, 0.057, -0.076],
      castShadow: false,
    }),
    tracker.createMesh(bottleWellRecessGeometry, palette.recessShadow, {
      position: [0.166, 0.057, -0.008],
      castShadow: false,
    }),
  );

  const bottleCyan = buildReagentBottle(tracker, palette, 0x38bdf8);
  bottleCyan.position.set(0.166, 0.052, -0.076);
  const bottleAmber = buildReagentBottle(tracker, palette, 0xf59e0b);
  bottleAmber.position.set(0.166, 0.052, -0.008);
  root.add(bottleCyan, bottleAmber);

  const yGantryGroup = new Group();
  yGantryGroup.name = "laiyu-y-gantry";
  yGantryGroup.position.set(0, 0.064, 0);
  root.add(yGantryGroup);

  const gussetGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.036, 0.036, 0.042, 0.003, 2),
  );
  const carriageBlockGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.034, 0.018, 0.056, 0.003, 2),
  );
  const gantryBoltPositions: readonly [number, number, number][] = [
    [-0.214, 0.024, 0.022],
    [-0.214, 0.024, -0.022],
    [0.214, 0.024, 0.022],
    [0.214, 0.024, -0.022],
    [-0.214, 0.452, 0.022],
    [-0.214, 0.452, -0.022],
    [0.214, 0.452, 0.022],
    [0.214, 0.452, -0.022],
  ];
  addInstancedCylinders(
    yGantryGroup,
    tracker,
    palette.machinedSteel,
    {
      radiusTop: 0.0024,
      radiusBottom: 0.0024,
      height: 0.0035,
      radialSegments: 6,
      name: "laiyu-gusset-bolts",
      castShadow: false,
      receiveShadow: true,
    },
    gantryBoltPositions.map(([boltX, boltY, boltZ]) => ({
      position: [boltX, boltY, boltZ],
      rotation: [Math.PI / 2, 0, 0],
    })),
  );
  const dummyObject = new Object3D();

  for (const sideSign of [-1, 1]) {
    const uprightX = sideSign * 0.232;
    const upright = buildExtrudedProfile(
      tracker,
      palette,
      "laiyu:extrusion:upright",
      0.022,
      0.486,
      0.042,
      "y",
    );
    upright.position.set(uprightX, 0.243, 0);
    yGantryGroup.add(
      upright,
      tracker.createMesh(carriageBlockGeometry, palette.charcoalHousing, {
        position: [uprightX, 0.008, 0],
      }),
      tracker.createMesh(gussetGeometry, palette.darkAnodized, {
        position: [uprightX - sideSign * 0.021, 0.024, 0],
      }),
      tracker.createMesh(gussetGeometry, palette.darkAnodized, {
        position: [uprightX - sideSign * 0.021, 0.452, 0],
      }),
    );
  }

  const xCrossbeam = buildExtrudedProfile(
    tracker,
    palette,
    "laiyu:extrusion:xbeam",
    0.49,
    0.042,
    0.024,
    "x",
  );
  xCrossbeam.name = "laiyu-2040-x-crossbeam";
  xCrossbeam.position.set(0, 0.464, 0);
  yGantryGroup.add(xCrossbeam);

  const xLinearRailGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.44, 0.01, 0.008, 0.0014, 2),
  );
  yGantryGroup.add(
    tracker.createMesh(xLinearRailGeometry, palette.darkAnodized, {
      position: [0, 0.474, 0.015],
    }),
    tracker.createMesh(xLinearRailGeometry, palette.darkAnodized, {
      position: [0, 0.454, 0.015],
    }),
  );

  const xLeadscrewGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.004, 0.004, 0.44, 14),
  );
  yGantryGroup.add(
    tracker.createMesh(xLeadscrewGeometry, palette.machinedSteel, {
      position: [0, 0.464, 0.018],
      rotation: [0, 0, Math.PI / 2],
    }),
  );

  const xCoupler = buildJawCoupler(tracker, palette);
  xCoupler.rotation.z = Math.PI / 2;
  xCoupler.position.set(0.228, 0.464, 0.018);
  yGantryGroup.add(xCoupler);

  const xMotor = buildNema23Motor(tracker, palette, "laiyu-nema23-x");
  xMotor.rotation.y = Math.PI / 2;
  xMotor.position.set(0.268, 0.464, 0);
  yGantryGroup.add(xMotor);

  const dragLinkGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.015, 0.012, 0.018, 0.002, 2),
  );
  const dragLinkCount = 18;
  const dragChainInstanced = tracker.createInstancedMesh(
    dragLinkGeometry,
    palette.rubberMatte,
    dragLinkCount,
    {
      name: "laiyu-cable-drag-chain",
      castShadow: true,
      receiveShadow: true,
    },
  );
  for (let linkIndex = 0; linkIndex < dragLinkCount; linkIndex += 1) {
    const ratio = linkIndex / (dragLinkCount - 1);
    const archOffset = Math.sin(ratio * Math.PI) * 0.022;
    dummyObject.position.set(-0.2 + ratio * 0.34, 0.494 + archOffset, -0.012);
    dummyObject.rotation.set(0, 0, Math.cos(ratio * Math.PI) * 0.14);
    dummyObject.updateMatrix();
    dragChainInstanced.setMatrixAt(linkIndex, dummyObject.matrix);
  }
  dragChainInstanced.instanceMatrix.needsUpdate = true;
  dragChainInstanced.computeBoundingBox();
  dragChainInstanced.computeBoundingSphere();
  yGantryGroup.add(dragChainInstanced);

  const xCarriageGroup = new Group();
  xCarriageGroup.name = "laiyu-x-carriage";
  xCarriageGroup.position.set(0, 0.464, 0.026);
  yGantryGroup.add(xCarriageGroup);

  const carriagePlateGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.072, 0.146, 0.014, 0.003, 2),
  );
  const zChannelRecessGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.02, 0.138, 0.004, 0.001, 2),
  );
  const zRailGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.012, 0.136, 0.01, 0.0016, 2),
  );
  xCarriageGroup.add(
    tracker.createMesh(carriagePlateGeometry, palette.darkAnodized, {
      position: [0, -0.024, 0],
    }),
    tracker.createMesh(zChannelRecessGeometry, palette.recessShadow, {
      position: [0, -0.024, 0.0065],
      castShadow: false,
    }),
    tracker.createMesh(zRailGeometry, palette.machinedSteel, {
      position: [0, -0.024, 0.01],
    }),
  );

  const brassNutGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0085, 0.0085, 0.012, 14),
  );
  xCarriageGroup.add(
    tracker.createMesh(brassNutGeometry, palette.brassAccent, {
      position: [0, 0.008, 0.012],
    }),
  );

  const zCoupler = buildJawCoupler(tracker, palette);
  zCoupler.position.set(0, 0.012, 0.006);
  xCarriageGroup.add(zCoupler);

  const zMotor = buildNema23Motor(tracker, palette, "laiyu-nema23-z");
  zMotor.rotation.x = Math.PI / 2;
  zMotor.position.set(0, 0.046, 0.006);
  xCarriageGroup.add(zMotor);

  const zAxisGroup = new Group();
  zAxisGroup.name = "laiyu-z-sopa-pipette";
  zAxisGroup.position.set(0, -0.06, 0.026);
  xCarriageGroup.add(zAxisGroup);

  const clampBodyGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.048, 0.068, 0.028, 0.004, 3),
  );
  const clampSeamGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.05, 0.003, 0.03, 0.0008, 2),
  );
  zAxisGroup.add(
    tracker.createMesh(clampBodyGeometry, palette.darkAnodized, {
      position: [0, 0.01, 0],
    }),
    tracker.createMesh(clampSeamGeometry, palette.recessShadow, {
      position: [0, 0.01, 0],
      castShadow: false,
    }),
  );

  const statusDotGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.022, 0.006, 0.004, 0.001, 2),
  );
  zAxisGroup.add(
    tracker.createMesh(statusDotGeometry, palette.statusLed, {
      name: "laiyu-status-led",
      position: [0, 0.032, 0.015],
      castShadow: false,
    }),
  );

  const pneumaticHexGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.006, 0.006, 0.012, 6),
  );
  const pneumaticElbowGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0045, 0.0045, 0.014, 12),
  );
  const pneumaticCollarGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0052, 0.0052, 0.004, 12),
  );
  zAxisGroup.add(
    tracker.createMesh(pneumaticHexGeometry, palette.brassAccent, {
      position: [0.028, 0.022, 0.004],
      rotation: [0, 0, Math.PI / 2],
    }),
    tracker.createMesh(pneumaticElbowGeometry, palette.brassAccent, {
      position: [0.034, 0.029, 0.004],
    }),
    tracker.createMesh(pneumaticCollarGeometry, palette.brandBlue, {
      position: [0.034, 0.037, 0.004],
    }),
  );

  const pipetteCollarGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.015, 0.015, 0.032, 18),
  );
  const knurlRingGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0158, 0.0158, 0.003, 18),
  );
  zAxisGroup.add(
    tracker.createMesh(pipetteCollarGeometry, palette.brushedAluminum, {
      position: [0, -0.028, 0.006],
    }),
    tracker.createMesh(knurlRingGeometry, palette.darkAnodized, {
      position: [0, -0.02, 0.006],
    }),
    tracker.createMesh(knurlRingGeometry, palette.darkAnodized, {
      position: [0, -0.036, 0.006],
    }),
  );

  const pipetteBarrelGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.011, 0.0095, 0.088, 18),
  );
  zAxisGroup.add(
    tracker.createMesh(pipetteBarrelGeometry, palette.satinWhite, {
      name: "sopa-pipette-barrel",
      position: [0, -0.088, 0.006],
    }),
  );

  const ejectorSleeveGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0072, 0.0056, 0.052, 14),
  );
  zAxisGroup.add(
    tracker.createMesh(ejectorSleeveGeometry, palette.machinedSteel, {
      position: [0, -0.158, 0.006],
    }),
  );

  const pipetteTipGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0048, 0.001, 0.054, 14),
  );
  zAxisGroup.add(
    tracker.createMesh(pipetteTipGeometry, palette.translucentPcr, {
      name: "sopa-pipette-tip",
      position: [0, -0.208, 0.006],
      castShadow: false,
    }),
  );

  const tipLiquidMaterial = tracker.getSharedMaterial(
    `labware:liquid:${0x38bdf8}`,
    () =>
      new MeshPhysicalMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.78,
        roughness: 0.12,
        metalness: 0.0,
        clearcoat: 0.55,
        clearcoatRoughness: 0.14,
      }),
  );
  const tipLiquidGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0036, 0.0009, 0.036, 12),
  );
  const tipLiquidMesh = tracker.createMesh(
    tipLiquidGeometry,
    tipLiquidMaterial,
    {
      name: "sopa-pipette-liquid",
      position: [0, -0.214, 0.006],
      castShadow: false,
    },
  );
  zAxisGroup.add(tipLiquidMesh);

  const plungerGroup = new Group();
  plungerGroup.name = "sopa-pipette-plunger";
  zAxisGroup.add(plungerGroup);

  const plungerRodGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0032, 0.0032, 0.056, 12),
  );
  const plungerCapGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.009, 0.009, 0.008, 16),
  );
  plungerGroup.add(
    tracker.createMesh(plungerRodGeometry, palette.machinedSteel, {
      position: [0, 0.058, 0.006],
    }),
    tracker.createMesh(plungerCapGeometry, palette.brandBlue, {
      position: [0, 0.088, 0.006],
    }),
  );

  function applyStages(
    axis?: { x?: number; y?: number; z?: number },
    pipetteVolumeUl?: number,
  ): void {
    const axisX = clampRange(sanitizeFinite(axis?.x, 120), 0, 300);
    const axisY = clampRange(sanitizeFinite(axis?.y, 100), 0, 200);
    const axisZ = clampRange(sanitizeFinite(axis?.z, 30), 0, 120);
    const volume = clampRange(sanitizeFinite(pipetteVolumeUl, 250), 0, 1000);

    xCarriageGroup.position.x = ((axisX - 150) / 150) * 0.16;
    yGantryGroup.position.z = ((axisY - 100) / 100) * 0.095;
    zAxisGroup.position.y = -0.045 - (axisZ / 120) * 0.11;

    const volumeRatio = volume / 1000;
    plungerGroup.position.y = volumeRatio * 0.03;
    const visibleScale = Math.max(0.05, volumeRatio);
    tipLiquidMesh.scale.set(1, visibleScale, 1);
    tipLiquidMesh.visible = volume > 1;
  }

  applyStages();

  return {
    id: "laiyu-xyz-pipette",
    root,
    applyTelemetry(telemetry: HardwareTwinTelemetry) {
      updateStatusLedMaterial(palette.statusLed, telemetry);
      applyStages(telemetry.axisMm, telemetry.pipetteVolumeUl);
    },
    dispose() {
      tracker.dispose(root);
    },
  };
}
