import {
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
} from "three";
import type { HardwareTwinTelemetry } from "../../../shared/core/liveLabSimulation";
import { createJlmScreenController } from "./decals";
import {
  addInstancedCylinders,
  addInstancedLouverSlats,
  type InstanceTransform,
} from "./extrudedProfile";
import { buildPcrMicroplate, buildThermalReceiverBlock } from "./labware";
import {
  addRubberFeet,
  clampRange,
  createRoundedBoxGeometry,
  ModelResourceTracker,
  sanitizeFinite,
  updateStatusLedMaterial,
  type HardwareModelInstance,
} from "./types";

const DEFAULT_DRAWER_OPEN = 0.45;
const MAX_DRAWER_TRAVEL = 0.13;

export function createJlmQpcrModel(): HardwareModelInstance {
  const tracker = new ModelResourceTracker();
  const palette = tracker.createPalette();
  const root = new Group();
  root.name = "jlm-qpcr";

  addRubberFeet(root, tracker, palette.rubberMatte, {
    offsetX: 0.16,
    offsetZ: 0.135,
    radiusTop: 0.018,
    radiusBottom: 0.02,
    height: 0.014,
  });

  const plinthGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.382, 0.024, 0.332, 0.005, 3),
  );
  root.add(
    tracker.createMesh(plinthGeometry, palette.darkAnodized, {
      name: "jlm-base-plinth",
      position: [0, 0.026, 0],
    }),
  );

  const plinthSeamGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.376, 0.005, 0.326, 0.0015, 2),
  );
  root.add(
    tracker.createMesh(plinthSeamGeometry, palette.recessShadow, {
      position: [0, 0.04, 0],
      castShadow: false,
    }),
  );

  const rearBodyGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.394, 0.442, 0.208, 0.012, 3),
  );
  root.add(
    tracker.createMesh(rearBodyGeometry, palette.satinWhite, {
      name: "jlm-rear-chassis",
      position: [0, 0.264, -0.068],
    }),
  );

  const sideShellGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.072, 0.44, 0.346, 0.012, 3),
  );
  root.add(
    tracker.createMesh(sideShellGeometry, palette.satinWhite, {
      name: "jlm-left-shell",
      position: [-0.164, 0.263, 0],
    }),
    tracker.createMesh(sideShellGeometry, palette.satinWhite, {
      name: "jlm-right-shell",
      position: [0.164, 0.263, 0],
    }),
  );

  const waistPartingSeamGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.398, 0.0035, 0.342, 0.001, 2),
  );
  root.add(
    tracker.createMesh(waistPartingSeamGeometry, palette.recessShadow, {
      position: [0, 0.252, -0.002],
      castShadow: false,
    }),
  );

  const topPartingSeamGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.392, 0.004, 0.33, 0.001, 2),
  );
  root.add(
    tracker.createMesh(topPartingSeamGeometry, palette.recessShadow, {
      position: [0, 0.484, -0.004],
      castShadow: false,
    }),
  );

  const louverBackingGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.004, 0.146, 0.172, 0.001, 2),
  );
  const louverSlatTransforms: InstanceTransform[] = [];
  for (const sideSign of [-1, 1]) {
    root.add(
      tracker.createMesh(louverBackingGeometry, palette.recessShadow, {
        position: [sideSign * 0.199, 0.168, -0.024],
        castShadow: false,
      }),
    );
    for (let louverIndex = 0; louverIndex < 6; louverIndex += 1) {
      const louverY = 0.112 + louverIndex * 0.022;
      louverSlatTransforms.push({
        position: [sideSign * 0.2005, louverY, -0.024],
        rotation: [0, 0, sideSign * 0.28],
      });
    }
  }
  addInstancedLouverSlats(
    root,
    tracker,
    palette.charcoalHousing,
    {
      size: [0.006, 0.007, 0.162],
      bevel: [0.0012, 2],
      name: "jlm-side-louver-slats",
      castShadow: false,
    },
    louverSlatTransforms,
  );

  const rearPlenumGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.288, 0.184, 0.01, 0.002, 2),
  );
  root.add(
    tracker.createMesh(rearPlenumGeometry, palette.recessShadow, {
      position: [0, 0.236, -0.171],
      castShadow: false,
    }),
  );

  const finGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.005, 0.172, 0.018, 0.0012, 2),
  );
  const finCount = 15;
  const heatSinkInstanced = tracker.createInstancedMesh(
    finGeometry,
    palette.darkAnodized,
    finCount,
    {
      name: "jlm-rear-heatsink-fins",
      castShadow: true,
      receiveShadow: true,
    },
  );
  const dummyObject = new Object3D();
  for (let finIndex = 0; finIndex < finCount; finIndex += 1) {
    const finX = -0.126 + finIndex * 0.018;
    dummyObject.position.set(finX, 0.236, -0.176);
    dummyObject.rotation.set(0, 0, 0);
    dummyObject.updateMatrix();
    heatSinkInstanced.setMatrixAt(finIndex, dummyObject.matrix);
  }
  heatSinkInstanced.instanceMatrix.needsUpdate = true;
  heatSinkInstanced.computeBoundingBox();
  heatSinkInstanced.computeBoundingSphere();
  root.add(heatSinkInstanced);

  const lowerFrontApronGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.258, 0.066, 0.146, 0.006, 3),
  );
  root.add(
    tracker.createMesh(lowerFrontApronGeometry, palette.satinWhite, {
      position: [0, 0.074, 0.098],
    }),
  );

  const upperFrontCoreGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.258, 0.234, 0.122, 0.008, 3),
  );
  root.add(
    tracker.createMesh(upperFrontCoreGeometry, palette.labSageCowl, {
      position: [0, 0.366, 0.088],
    }),
  );

  const topCowlGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.39, 0.044, 0.326, 0.012, 3),
  );
  root.add(
    tracker.createMesh(topCowlGeometry, palette.labSageCowl, {
      name: "jlm-top-cowl",
      position: [0, 0.508, -0.006],
    }),
  );

  const topFrontChamferGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.358, 0.024, 0.048, 0.006, 3),
  );
  root.add(
    tracker.createMesh(topFrontChamferGeometry, palette.labSageCowl, {
      position: [0, 0.494, 0.154],
      rotation: [0.35, 0, 0],
    }),
  );

  const chamberBackGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.252, 0.136, 0.024, 0.003, 2),
  );
  const chamberSideWallGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.01, 0.136, 0.148, 0.002, 2),
  );
  const chamberCeilingGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.254, 0.01, 0.148, 0.002, 2),
  );
  root.add(
    tracker.createMesh(chamberBackGeometry, palette.recessShadow, {
      position: [0, 0.172, 0.026],
      castShadow: false,
    }),
    tracker.createMesh(chamberSideWallGeometry, palette.recessShadow, {
      position: [-0.126, 0.172, 0.096],
      castShadow: false,
    }),
    tracker.createMesh(chamberSideWallGeometry, palette.recessShadow, {
      position: [0.126, 0.172, 0.096],
      castShadow: false,
    }),
    tracker.createMesh(chamberCeilingGeometry, palette.recessShadow, {
      position: [0, 0.236, 0.096],
      castShadow: false,
    }),
  );

  const bayLipGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.262, 0.008, 0.014, 0.002, 2),
  );
  root.add(
    tracker.createMesh(bayLipGeometry, palette.machinedSteel, {
      position: [0, 0.24, 0.17],
    }),
    tracker.createMesh(bayLipGeometry, palette.machinedSteel, {
      position: [0, 0.106, 0.17],
    }),
  );

  const screenPivot = new Group();
  screenPivot.name = "jlm-touchscreen-assembly";
  screenPivot.position.set(0, 0.368, 0.154);
  screenPivot.rotation.x = -0.34;
  root.add(screenPivot);

  const screenPocketGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.248, 0.166, 0.012, 0.005, 3),
  );
  screenPivot.add(
    tracker.createMesh(screenPocketGeometry, palette.recessShadow, {
      position: [0, 0, -0.004],
      castShadow: false,
    }),
  );

  const screenBezelGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.24, 0.158, 0.016, 0.006, 3),
  );
  screenPivot.add(
    tracker.createMesh(screenBezelGeometry, palette.darkAnodized, {
      name: "jlm-screen-bezel",
      position: [0, 0, 0],
    }),
  );

  const glossyRimGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.226, 0.144, 0.004, 0.002, 2),
  );
  screenPivot.add(
    tracker.createMesh(glossyRimGeometry, palette.lensGlass, {
      position: [0, 0, 0.0072],
      castShadow: false,
    }),
  );

  const screenController = createJlmScreenController({
    online: true,
    running: false,
    temperatureC: 25,
    statusText: "Standby",
  });
  const screenMaterial = tracker.trackMaterial(
    new MeshStandardMaterial({
      color: screenController.texture ? 0xffffff : 0x0f1d30,
      map: screenController.texture,
      emissive: 0x1e3a5f,
      emissiveMap: screenController.texture,
      emissiveIntensity: screenController.texture ? 0.45 : 0.25,
      roughness: 0.12,
      metalness: 0.08,
    }),
  );
  const screenPlaneGeometry = tracker.trackGeometry(
    new PlaneGeometry(0.214, 0.132),
  );
  screenPivot.add(
    tracker.createMesh(screenPlaneGeometry, screenMaterial, {
      name: "jlm-touchscreen-lcd",
      position: [0, 0, 0.0098],
      castShadow: false,
      receiveShadow: false,
    }),
  );

  const powerCollarGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.013, 0.013, 0.006, 18),
  );
  const powerButtonGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0095, 0.0095, 0.01, 18),
  );
  root.add(
    tracker.createMesh(powerCollarGeometry, palette.brushedAluminum, {
      position: [0.164, 0.295, 0.172],
      rotation: [Math.PI / 2, 0, 0],
    }),
    tracker.createMesh(powerButtonGeometry, palette.darkAnodized, {
      position: [0.164, 0.295, 0.175],
      rotation: [Math.PI / 2, 0, 0],
    }),
  );

  const statusPocketGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.094, 0.012, 0.006, 0.002, 2),
  );
  const statusBarGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.086, 0.007, 0.006, 0.002, 2),
  );
  root.add(
    tracker.createMesh(statusPocketGeometry, palette.recessShadow, {
      position: [0, 0.262, 0.17],
      castShadow: false,
    }),
    tracker.createMesh(statusBarGeometry, palette.statusLed, {
      name: "jlm-status-led",
      position: [0, 0.262, 0.1725],
      castShadow: false,
    }),
  );

  const chassisBoltPositions: readonly [number, number][] = [
    [-0.178, 0.068],
    [0.178, 0.068],
    [-0.178, 0.456],
    [0.178, 0.456],
  ];
  addInstancedCylinders(
    root,
    tracker,
    palette.machinedSteel,
    {
      radiusTop: 0.0024,
      radiusBottom: 0.0024,
      height: 0.003,
      radialSegments: 6,
    },
    chassisBoltPositions.map(([boltX, boltY]) => ({
      position: [boltX, boltY, -0.173],
      rotation: [Math.PI / 2, 0, 0],
    })),
  );

  const drawerGroup = new Group();
  drawerGroup.name = "jlm-sliding-tray-drawer";
  drawerGroup.position.set(0, 0.112, 0);
  root.add(drawerGroup);

  const slideRailGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.01, 0.012, 0.22, 0.002, 2),
  );
  drawerGroup.add(
    tracker.createMesh(slideRailGeometry, palette.machinedSteel, {
      position: [-0.095, 0.012, 0.045],
    }),
    tracker.createMesh(slideRailGeometry, palette.machinedSteel, {
      position: [0.095, 0.012, 0.045],
    }),
  );

  const trayCarriageGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.186, 0.018, 0.148, 0.003, 2),
  );
  drawerGroup.add(
    tracker.createMesh(trayCarriageGeometry, palette.charcoalHousing, {
      name: "jlm-tray-carriage",
      position: [0, 0.014, 0.072],
    }),
  );

  const drawerFaceGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.246, 0.096, 0.015, 0.004, 3),
  );
  const drawerRevealGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.104, 0.014, 0.006, 0.002, 2),
  );
  const drawerHandleGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.092, 0.009, 0.012, 0.0025, 2),
  );
  drawerGroup.add(
    tracker.createMesh(drawerFaceGeometry, palette.brushedAluminum, {
      name: "jlm-drawer-faceplate",
      position: [0, 0.056, 0.158],
    }),
    tracker.createMesh(drawerRevealGeometry, palette.recessShadow, {
      position: [0, 0.085, 0.164],
      castShadow: false,
    }),
    tracker.createMesh(drawerHandleGeometry, palette.darkAnodized, {
      position: [0, 0.088, 0.168],
    }),
  );

  const receiver = buildThermalReceiverBlock(tracker, palette);
  receiver.group.position.set(0, 0.023, 0.072);
  const pcrPlate = buildPcrMicroplate(tracker, palette, {
    liquidHex: 0x38bdf8,
  });
  pcrPlate.position.set(0, receiver.plateSeatY, 0);
  receiver.group.add(pcrPlate);
  drawerGroup.add(receiver.group);

  function applyDrawerRatio(openRatio: number): void {
    const clamped = clampRange(openRatio, 0, 1);
    drawerGroup.position.z = clamped * MAX_DRAWER_TRAVEL;
  }

  applyDrawerRatio(DEFAULT_DRAWER_OPEN);

  return {
    id: "jlm-qpcr",
    root,
    applyTelemetry(telemetry: HardwareTwinTelemetry) {
      updateStatusLedMaterial(palette.statusLed, telemetry, 45);
      const drawerOpen = sanitizeFinite(
        telemetry.drawerOpen,
        DEFAULT_DRAWER_OPEN,
      );
      applyDrawerRatio(drawerOpen);
      screenController.update({
        online: telemetry.online,
        running: telemetry.running,
        temperatureC: telemetry.temperatureC,
        statusText: telemetry.statusText,
      });
    },
    dispose() {
      screenController.dispose();
      tracker.dispose(root);
    },
  };
}
