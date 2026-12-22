import {
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  PlaneGeometry,
} from "three";
import type { HardwareTwinTelemetry } from "../../../shared/core/liveLabSimulation";
import { createGenericOledTexture } from "./decals";
import {
  addInstancedCylinders,
  addInstancedLouverSlats,
  type InstanceTransform,
} from "./extrudedProfile";
import {
  addRubberFeet,
  createRoundedBoxGeometry,
  ModelResourceTracker,
  updateStatusLedMaterial,
  type HardwareModelInstance,
} from "./types";

export function createGenericInstrumentModel(): HardwareModelInstance {
  const tracker = new ModelResourceTracker();
  const palette = tracker.createPalette();
  const root = new Group();
  root.name = "generic-instrument";

  addRubberFeet(root, tracker, palette.rubberMatte, {
    offsetX: 0.135,
    offsetZ: 0.115,
    radiusTop: 0.015,
    radiusBottom: 0.017,
    height: 0.012,
  });

  const plinthGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.326, 0.024, 0.286, 0.005, 3),
  );
  const plinthSeamGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.322, 0.005, 0.282, 0.001, 2),
  );
  root.add(
    tracker.createMesh(plinthGeometry, palette.darkAnodized, {
      name: "generic-base-plinth",
      position: [0, 0.024, 0],
    }),
    tracker.createMesh(plinthSeamGeometry, palette.recessShadow, {
      position: [0, 0.037, 0],
      castShadow: false,
    }),
  );

  const lowerBodyGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.34, 0.112, 0.3, 0.01, 3),
  );
  const upperBodyGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.34, 0.128, 0.3, 0.01, 3),
  );
  const partingSeamGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.336, 0.005, 0.296, 0.001, 2),
  );
  root.add(
    tracker.createMesh(lowerBodyGeometry, palette.satinWhite, {
      name: "generic-main-enclosure",
      position: [0, 0.094, 0],
    }),
    tracker.createMesh(partingSeamGeometry, palette.recessShadow, {
      position: [0, 0.151, 0],
      castShadow: false,
    }),
    tracker.createMesh(upperBodyGeometry, palette.satinWhite, {
      name: "generic-upper-enclosure",
      position: [0, 0.217, 0],
    }),
  );

  const fasciaPocketGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.312, 0.204, 0.008, 0.005, 2),
  );
  const frontBezelGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.304, 0.196, 0.014, 0.006, 3),
  );
  const trimStripGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.306, 0.006, 0.016, 0.0015, 2),
  );
  root.add(
    tracker.createMesh(fasciaPocketGeometry, palette.recessShadow, {
      position: [0, 0.162, 0.146],
      castShadow: false,
    }),
    tracker.createMesh(frontBezelGeometry, palette.darkAnodized, {
      name: "generic-front-bezel",
      position: [0, 0.162, 0.148],
    }),
    tracker.createMesh(trimStripGeometry, palette.brushedAluminum, {
      position: [0, 0.258, 0.149],
    }),
    tracker.createMesh(trimStripGeometry, palette.brushedAluminum, {
      position: [0, 0.066, 0.149],
    }),
  );

  const handleStandoffGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0045, 0.0045, 0.016, 12),
  );
  const handleBarGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.16, 0.009, 0.009, 0.003, 2),
  );
  root.add(
    tracker.createMesh(handleStandoffGeometry, palette.charcoalHousing, {
      position: [-0.072, 0.074, 0.162],
      rotation: [Math.PI / 2, 0, 0],
    }),
    tracker.createMesh(handleStandoffGeometry, palette.charcoalHousing, {
      position: [0.072, 0.074, 0.162],
      rotation: [Math.PI / 2, 0, 0],
    }),
    tracker.createMesh(handleBarGeometry, palette.brushedAluminum, {
      position: [0, 0.074, 0.171],
    }),
  );

  const oledRecessGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.156, 0.084, 0.006, 0.003, 2),
  );
  const oledRimGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.15, 0.078, 0.004, 0.002, 2),
  );
  root.add(
    tracker.createMesh(oledRecessGeometry, palette.recessShadow, {
      position: [-0.056, 0.194, 0.154],
      castShadow: false,
    }),
    tracker.createMesh(oledRimGeometry, palette.lensGlass, {
      position: [-0.056, 0.194, 0.1552],
      castShadow: false,
    }),
  );

  const oledTexture = tracker.trackTexture(createGenericOledTexture());
  const oledMaterial = tracker.trackMaterial(
    new MeshStandardMaterial({
      color: oledTexture ? 0xffffff : 0x0c1b2a,
      map: oledTexture,
      emissive: 0x0ea5e9,
      emissiveMap: oledTexture,
      emissiveIntensity: oledTexture ? 0.45 : 0.22,
      roughness: 0.14,
      metalness: 0.1,
    }),
  );
  const oledGeometry = tracker.trackGeometry(new PlaneGeometry(0.144, 0.073));
  root.add(
    tracker.createMesh(oledGeometry, oledMaterial, {
      name: "generic-oled-display",
      position: [-0.056, 0.194, 0.1576],
      castShadow: false,
      receiveShadow: false,
    }),
  );

  const statusPocketGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.062, 0.012, 0.005, 0.002, 2),
  );
  const statusLedGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.054, 0.007, 0.005, 0.0015, 2),
  );
  root.add(
    tracker.createMesh(statusPocketGeometry, palette.recessShadow, {
      position: [0.095, 0.228, 0.154],
      castShadow: false,
    }),
    tracker.createMesh(statusLedGeometry, palette.statusLed, {
      name: "generic-status-led",
      position: [0.095, 0.228, 0.156],
      castShadow: false,
    }),
  );

  const buttonBezelGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0115, 0.0115, 0.005, 16),
  );
  const buttonGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0085, 0.009, 0.008, 16),
  );
  for (let buttonIndex = 0; buttonIndex < 3; buttonIndex += 1) {
    const buttonX = -0.092 + buttonIndex * 0.036;
    root.add(
      tracker.createMesh(buttonBezelGeometry, palette.recessShadow, {
        position: [buttonX, 0.118, 0.1545],
        rotation: [Math.PI / 2, 0, 0],
        castShadow: false,
      }),
      tracker.createMesh(buttonGeometry, palette.brushedAluminum, {
        position: [buttonX, 0.118, 0.1565],
        rotation: [Math.PI / 2, 0, 0],
      }),
    );
  }

  const samplePortCollarGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.032, 0.035, 0.016, 22),
  );
  const samplePortBoreGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.023, 0.023, 0.0175, 22),
  );
  root.add(
    tracker.createMesh(samplePortCollarGeometry, palette.machinedSteel, {
      name: "generic-sample-port",
      position: [0.088, 0.142, 0.156],
      rotation: [Math.PI / 2, 0, 0],
    }),
    tracker.createMesh(samplePortBoreGeometry, palette.recessShadow, {
      position: [0.088, 0.142, 0.1566],
      rotation: [Math.PI / 2, 0, 0],
      castShadow: false,
    }),
  );

  const bezelBoltPositions: readonly [number, number][] = [
    [-0.142, 0.246],
    [0.142, 0.246],
    [-0.142, 0.082],
    [0.142, 0.082],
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
    bezelBoltPositions.map(([boltX, boltY]) => ({
      position: [boltX, boltY, 0.156],
      rotation: [Math.PI / 2, 0, 0],
    })),
  );

  const ventBackingGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(0.004, 0.118, 0.152, 0.001, 2),
  );
  const ventSlatTransforms: InstanceTransform[] = [];
  for (const sideSign of [-1, 1]) {
    root.add(
      tracker.createMesh(ventBackingGeometry, palette.recessShadow, {
        position: [sideSign * 0.1695, 0.156, -0.02],
        castShadow: false,
      }),
    );
    for (let ventIndex = 0; ventIndex < 5; ventIndex += 1) {
      const ventY = 0.108 + ventIndex * 0.023;
      ventSlatTransforms.push({
        position: [sideSign * 0.171, ventY, -0.02],
        rotation: [0, 0, sideSign * 0.25],
      });
    }
  }
  addInstancedLouverSlats(
    root,
    tracker,
    palette.charcoalHousing,
    {
      size: [0.005, 0.007, 0.142],
      bevel: [0.0012, 2],
      name: "generic-side-louver-slats",
      castShadow: false,
    },
    ventSlatTransforms,
  );

  return {
    id: "generic-instrument",
    root,
    applyTelemetry(telemetry: HardwareTwinTelemetry) {
      updateStatusLedMaterial(palette.statusLed, telemetry, 55);
    },
    dispose() {
      tracker.dispose(root);
    },
  };
}
