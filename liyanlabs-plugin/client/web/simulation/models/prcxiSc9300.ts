import {
  CylinderGeometry,
  Group,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  type Object3D,
  type Texture,
} from "three";
import type { HardwareTwinTelemetry } from "../../../shared/core/liveLabSimulation";
import {
  addInstancedBoxes,
  addInstancedCylinders,
  addInstancedGeometry,
  addInstancedLouverSlats,
  addRoundedParts,
  type InstanceTransform,
} from "./extrudedProfile";
import {
  createPrcxiHeadLogoTexture,
  createPrcxiPillarBadgeTexture,
  createPrcxiRearLogoTexture,
  createPrcxiWarningLabelsTexture,
} from "./prcxiDecals";
import { buildPrcxiDeckAssembly } from "./prcxiSc9300Deck";
import {
  addRubberFeet,
  clampRange,
  ModelResourceTracker,
  sanitizeFinite,
  updateStatusLedMaterial,
  type HardwareMaterialPalette,
  type HardwareModelInstance,
} from "./types";

const DECK_SURFACE_Y = 0.032;
const GANTRY_AXIS_Y = 0.362;
const BEAM_LOCAL_X = 0.036;
const HEAD_LOCAL_X = -0.044;
const DEFAULT_AXIS_X = 224;
const DEFAULT_AXIS_Y = 114;
const DEFAULT_AXIS_Z = 10;
const DEFAULT_VOLUME_UL = 380;

interface DecalPlaneSpec {
  readonly name: string;
  readonly texture: Texture | null;
  readonly fallbackColor: number;
  readonly width: number;
  readonly height: number;
  readonly position: readonly [number, number, number];
  readonly rotation?: readonly [number, number, number];
  readonly roughness: number;
  readonly metalness: number;
}

function addDecalPlane(
  parent: Object3D,
  tracker: ModelResourceTracker,
  spec: DecalPlaneSpec,
): void {
  const texture = tracker.trackTexture(spec.texture);
  const material = tracker.trackMaterial(
    new MeshStandardMaterial({
      color: texture ? 0xffffff : spec.fallbackColor,
      map: texture,
      transparent: true,
      depthWrite: false,
      roughness: spec.roughness,
      metalness: spec.metalness,
    }),
  );
  const geometry = tracker.trackGeometry(
    new PlaneGeometry(spec.width, spec.height),
  );
  parent.add(
    tracker.createMesh(geometry, material, {
      name: spec.name,
      position: spec.position,
      rotation: spec.rotation,
      castShadow: false,
      receiveShadow: false,
    }),
  );
}

function addSc9300RearBulkhead(
  root: Group,
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): void {
  addRoundedParts(root, tracker, [
    {
      name: "sc9300-rear-white-shell",
      material: palette.satinWhite,
      size: [0.545, 0.425, 0.066],
      bevel: [0.02, 4],
      position: [0, DECK_SURFACE_Y + 0.425 / 2, -0.1695],
    },
    {
      material: palette.recessShadow,
      size: [0.529, 0.417, 0.012],
      bevel: [0.017, 3],
      position: [0, DECK_SURFACE_Y + 0.417 / 2, -0.141],
      castShadow: false,
    },
    {
      name: "sc9300-rear-bulkhead",
      material: palette.darkAnodized,
      size: [0.523, 0.413, 0.022],
      bevel: [0.016, 4],
      position: [0, DECK_SURFACE_Y + 0.413 / 2, -0.143],
    },
  ]);

  const slotElevations: readonly number[] = [0.39, 0.334];
  addInstancedBoxes(
    root,
    tracker,
    palette.recessShadow,
    { size: [0.402, 0.024, 0.008], bevel: [0.002, 2], castShadow: false },
    slotElevations.map((slotY) => ({ position: [0.044, slotY, -0.133] })),
  );
  addInstancedBoxes(
    root,
    tracker,
    palette.machinedSteel,
    { size: [0.336, 0.007, 0.004], bevel: [0.001, 2] },
    slotElevations.map((slotY) => ({ position: [0.076, slotY, -0.1324] })),
  );
  const slotTrimTransforms: InstanceTransform[] = [];
  const louverTransforms: InstanceTransform[] = [];
  for (const slotY of slotElevations) {
    slotTrimTransforms.push(
      { position: [0.044, slotY + 0.013, -0.1318] },
      { position: [0.044, slotY - 0.013, -0.1318] },
    );
    for (let ventIndex = 0; ventIndex < 5; ventIndex += 1) {
      louverTransforms.push({
        position: [-0.144 + ventIndex * 0.0115, slotY, -0.1312],
        rotation: [0, 0, -0.58],
      });
    }
  }
  addInstancedBoxes(
    root,
    tracker,
    palette.charcoalHousing,
    { size: [0.404, 0.0024, 0.003], bevel: [0.0006, 2], castShadow: false },
    slotTrimTransforms,
  );
  addInstancedLouverSlats(
    root,
    tracker,
    palette.recessShadow,
    {
      size: [0.0034, 0.022, 0.004],
      bevel: [0.0008, 2],
      name: "sc9300-rear-louver-vents",
      castShadow: false,
    },
    louverTransforms,
  );

  addDecalPlane(root, tracker, {
    name: "sc9300-rear-logo",
    texture: createPrcxiRearLogoTexture(),
    fallbackColor: 0x9aa4b2,
    width: 0.108,
    height: 0.04,
    position: [-0.194, 0.4, -0.1308],
    roughness: 0.32,
    metalness: 0.55,
  });
  addDecalPlane(root, tracker, {
    name: "sc9300-warning-labels",
    texture: createPrcxiWarningLabelsTexture(),
    fallbackColor: 0xf1f5f9,
    width: 0.052,
    height: 0.07,
    position: [-0.208, 0.284, -0.1308],
    roughness: 0.38,
    metalness: 0.05,
  });

  const sidePortConfigs: readonly {
    centerY: number;
    outerRadius: number;
    boreRadius: number;
  }[] = [
    { centerY: 0.146, outerRadius: 0.0115, boreRadius: 0.0086 },
    { centerY: 0.108, outerRadius: 0.009, boreRadius: 0.0062 },
    { centerY: 0.074, outerRadius: 0.007, boreRadius: 0.0046 },
  ];
  for (const portConfig of sidePortConfigs) {
    const ringGeometry = tracker.trackGeometry(
      new CylinderGeometry(
        portConfig.outerRadius,
        portConfig.outerRadius,
        0.004,
        18,
      ),
    );
    const boreGeometry = tracker.trackGeometry(
      new CylinderGeometry(
        portConfig.boreRadius,
        portConfig.boreRadius,
        0.005,
        16,
      ),
    );
    root.add(
      tracker.createMesh(ringGeometry, palette.machinedSteel, {
        position: [0.2718, portConfig.centerY, -0.168],
        rotation: [0, 0, Math.PI / 2],
      }),
      tracker.createMesh(boreGeometry, palette.recessShadow, {
        position: [0.2722, portConfig.centerY, -0.168],
        rotation: [0, 0, Math.PI / 2],
        castShadow: false,
      }),
    );
  }
}

function buildSc9300XCarriage(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): Group {
  const xCarriage = new Group();
  xCarriage.name = "sc9300-gantry-x";
  xCarriage.position.set(0, GANTRY_AXIS_Y, 0);

  addRoundedParts(xCarriage, tracker, [
    {
      material: palette.darkAnodized,
      size: [0.052, 0.112, 0.016],
      bevel: [0.003, 2],
      position: [BEAM_LOCAL_X, 0, -0.128],
    },
    {
      name: "sc9300-y-gantry-beam",
      material: palette.brushedAluminum,
      size: [0.038, 0.102, 0.304],
      bevel: [0.004, 3],
      position: [BEAM_LOCAL_X, 0, 0.022],
    },
    {
      material: palette.recessShadow,
      size: [0.034, 0.098, 0.006],
      bevel: [0.001, 2],
      position: [BEAM_LOCAL_X, 0, 0.173],
      castShadow: false,
    },
    {
      name: "sc9300-front-pillar-head",
      material: palette.satinWhite,
      size: [0.034, 0.126, 0.024],
      bevel: [0.004, 3],
      position: [BEAM_LOCAL_X, -0.011, 0.184],
    },
    {
      material: palette.labSageCowl,
      size: [0.028, 0.016, 0.022],
      bevel: [0.003, 2],
      position: [BEAM_LOCAL_X, -0.08, 0.184],
    },
    {
      name: "sc9300-front-pillar",
      material: palette.satinWhite,
      size: [0.022, 0.228, 0.02],
      bevel: [0.003, 3],
      position: [BEAM_LOCAL_X, -0.2, 0.184],
    },
    {
      material: palette.satinWhite,
      size: [0.038, 0.03, 0.026],
      bevel: [0.004, 3],
      position: [BEAM_LOCAL_X, -0.327, 0.184],
    },
    {
      material: palette.brushedAluminum,
      size: [0.042, 0.005, 0.028],
      bevel: [0.0014, 2],
      position: [BEAM_LOCAL_X, -0.342, 0.184],
    },
  ]);

  addInstancedBoxes(
    xCarriage,
    tracker,
    palette.recessShadow,
    { size: [0.005, 0.014, 0.288], bevel: [0.001, 2], castShadow: false },
    [
      { position: [BEAM_LOCAL_X - 0.0185, -0.036, 0.022] },
      { position: [BEAM_LOCAL_X - 0.0185, 0.036, 0.022] },
    ],
  );
  addInstancedBoxes(
    xCarriage,
    tracker,
    palette.machinedSteel,
    { size: [0.003, 0.006, 0.284], bevel: [0.0008, 2] },
    [
      { position: [BEAM_LOCAL_X - 0.0195, -0.036, 0.022] },
      { position: [BEAM_LOCAL_X - 0.0195, 0.036, 0.022] },
    ],
  );
  addInstancedCylinders(
    xCarriage,
    tracker,
    palette.machinedSteel,
    {
      radiusTop: 0.0022,
      radiusBottom: 0.0022,
      height: 0.003,
      radialSegments: 6,
    },
    [
      [0.042, -0.118],
      [-0.042, -0.118],
      [0.042, 0.162],
      [-0.042, 0.162],
    ].map(([fastenerY, fastenerZ]) => ({
      position: [BEAM_LOCAL_X + 0.0195, fastenerY, fastenerZ],
      rotation: [0, 0, Math.PI / 2],
    })),
  );
  addDecalPlane(xCarriage, tracker, {
    name: "sc9300-pillar-badge",
    texture: createPrcxiPillarBadgeTexture(),
    fallbackColor: 0x1a6de0,
    width: 0.026,
    height: 0.114,
    position: [BEAM_LOCAL_X, -0.01, 0.1966],
    roughness: 0.28,
    metalness: 0.35,
  });

  return xCarriage;
}

function buildSc9300HeadSubtree(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): {
  yCarriage: Group;
  zHead: Group;
  liquidAnchorGroup: Group;
} {
  const yCarriage = new Group();
  yCarriage.name = "sc9300-gantry-y";
  yCarriage.position.set(-0.014, 0, 0);

  const carriageAssembly = new Group();
  carriageAssembly.name = "sc9300-carriage-y";
  yCarriage.add(carriageAssembly);

  const spineMaterial = tracker.trackMaterial(
    new MeshStandardMaterial({
      color: 0x8e97a4,
      roughness: 0.32,
      metalness: 0.62,
    }),
  );
  addRoundedParts(carriageAssembly, tracker, [
    {
      name: "sc9300-z-actuator-spine",
      material: spineMaterial,
      size: [0.052, 0.316, 0.09],
      bevel: [0.005, 3],
      position: [0.004, 0.036, 0],
    },
    {
      material: palette.recessShadow,
      size: [0.006, 0.296, 0.018],
      bevel: [0.001, 2],
      position: [-0.022, 0.036, 0],
      castShadow: false,
    },
    {
      material: palette.machinedSteel,
      size: [0.004, 0.292, 0.008],
      bevel: [0.0008, 2],
      position: [-0.0235, 0.036, 0],
    },
  ]);

  const zHead = new Group();
  zHead.name = "sc9300-pipette-head-z";
  zHead.position.set(0, -0.02, 0);
  yCarriage.add(zHead);

  addRoundedParts(zHead, tracker, [
    {
      material: palette.recessShadow,
      size: [0.006, 0.318, 0.086],
      bevel: [0.001, 2],
      position: [-0.018, 0.145, 0],
      castShadow: false,
    },
    {
      name: "sc9300-multichannel-head",
      material: palette.satinWhite,
      size: [0.052, 0.34, 0.094],
      bevel: [0.006, 3],
      position: [HEAD_LOCAL_X, 0.1509, 0],
    },
    {
      name: "sc9300-status-led",
      material: palette.statusLed,
      size: [0.022, 0.005, 0.004],
      bevel: [0.001, 2],
      position: [HEAD_LOCAL_X, -0.006, 0.0475],
      castShadow: false,
    },
    {
      material: palette.darkAnodized,
      size: [0.028, 0.016, 0.082],
      bevel: [0.002, 2],
      position: [HEAD_LOCAL_X, -0.026, 0],
    },
    {
      material: palette.machinedSteel,
      size: [0.032, 0.005, 0.084],
      bevel: [0.001, 2],
      position: [HEAD_LOCAL_X, -0.037, 0],
    },
  ]);
  addDecalPlane(zHead, tracker, {
    name: "sc9300-head-logo",
    texture: createPrcxiHeadLogoTexture(),
    fallbackColor: 0x64748b,
    width: 0.088,
    height: 0.324,
    position: [HEAD_LOCAL_X - 0.0266, 0.1509, 0],
    rotation: [0, -Math.PI / 2, 0],
    roughness: 0.34,
    metalness: 0.25,
  });

  const channelOffsets = Array.from(
    { length: 8 },
    (_unused, channelIndex) => (channelIndex - 3.5) * 0.009,
  );
  addInstancedCylinders(
    zHead,
    tracker,
    palette.machinedSteel,
    {
      radiusTop: 0.0029,
      radiusBottom: 0.002,
      height: 0.014,
      radialSegments: 10,
      name: "sc9300-8ch-nozzles",
      castShadow: true,
      receiveShadow: true,
    },
    channelOffsets.map((offsetZ) => ({
      position: [HEAD_LOCAL_X, -0.046, offsetZ],
    })),
  );
  addInstancedCylinders(
    zHead,
    tracker,
    palette.translucentPcr,
    {
      radiusTop: 0.0036,
      radiusBottom: 0.00085,
      height: 0.086,
      radialSegments: 12,
      name: "sc9300-8ch-tips",
      castShadow: false,
      receiveShadow: true,
    },
    channelOffsets.map((offsetZ) => ({
      position: [HEAD_LOCAL_X, -0.09, offsetZ],
    })),
  );

  const liquidMaterial = tracker.trackMaterial(
    new MeshPhysicalMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.8,
      roughness: 0.12,
      metalness: 0.0,
      clearcoat: 0.6,
      clearcoatRoughness: 0.12,
    }),
  );
  const liquidColumnGeometry = tracker.trackGeometry(
    new CylinderGeometry(0.0024, 0.00075, 0.056, 10),
  );
  liquidColumnGeometry.translate(0, 0.028, 0);
  const liquidAnchorGroup = new Group();
  liquidAnchorGroup.name = "sc9300-liquid-meniscus-group";
  liquidAnchorGroup.position.set(HEAD_LOCAL_X, -0.129, 0);
  addInstancedGeometry(
    liquidAnchorGroup,
    tracker,
    liquidColumnGeometry,
    liquidMaterial,
    channelOffsets.map((offsetZ) => ({ position: [0, 0, offsetZ] })),
    {
      name: "sc9300-8ch-liquid",
      castShadow: false,
      receiveShadow: false,
    },
  );
  zHead.add(liquidAnchorGroup);

  return { yCarriage, zHead, liquidAnchorGroup };
}

export function createPrcxiSc9300Model(): HardwareModelInstance {
  const tracker = new ModelResourceTracker();
  const palette = tracker.createPalette();
  const root = new Group();
  root.name = "prcxi-sc9300-workstation";

  addRubberFeet(root, tracker, palette.rubberMatte, {
    offsetX: 0.244,
    offsetZ: 0.174,
    radiusTop: 0.018,
    radiusBottom: 0.018,
    height: 0.018,
  });

  addRoundedParts(root, tracker, [
    {
      name: "sc9300-sbs-deck",
      material: palette.brushedAluminum,
      size: [0.545, 0.014, 0.391],
      bevel: [0.004, 3],
      position: [0, 0.025, -0.007],
    },
    {
      material: palette.recessShadow,
      size: [0.41, 0.006, 0.006],
      bevel: [0.001, 2],
      position: [0, 0.02, 0.187],
      castShadow: false,
    },
  ]);

  addInstancedBoxes(
    root,
    tracker,
    palette.brushedAluminum,
    { size: [0.068, 0.014, 0.028], bevel: [0.004, 3] },
    [
      { position: [-0.2385, 0.025, 0.1885] },
      { position: [0.2385, 0.025, 0.1885] },
    ],
  );

  addSc9300RearBulkhead(root, tracker, palette);
  root.add(buildPrcxiDeckAssembly(tracker, palette, DECK_SURFACE_Y));

  const xCarriage = buildSc9300XCarriage(tracker, palette);
  const { yCarriage, zHead, liquidAnchorGroup } = buildSc9300HeadSubtree(
    tracker,
    palette,
  );
  xCarriage.add(yCarriage);
  root.add(xCarriage);

  function applyGantryAndVolume(
    axis?: { x?: number; y?: number; z?: number },
    pipetteVolumeUl?: number,
  ): void {
    const axisX = clampRange(sanitizeFinite(axis?.x, DEFAULT_AXIS_X), 0, 320);
    const axisY = clampRange(sanitizeFinite(axis?.y, DEFAULT_AXIS_Y), 0, 220);
    const axisZ = clampRange(sanitizeFinite(axis?.z, DEFAULT_AXIS_Z), 0, 120);
    const volumeUl = clampRange(
      sanitizeFinite(pipetteVolumeUl, DEFAULT_VOLUME_UL),
      0,
      1000,
    );

    xCarriage.position.x = ((axisX - 160) / 160) * 0.18;
    yCarriage.position.z = ((axisY - 110) / 110) * 0.095;
    zHead.position.y = -0.02 - (axisZ / 120) * 0.095;

    const volumeRatio = volumeUl / 1000;
    liquidAnchorGroup.scale.set(1, Math.max(0.05, volumeRatio), 1);
    liquidAnchorGroup.visible = volumeUl > 1;
  }

  applyGantryAndVolume();

  return {
    id: "prcxi-sc9300-workstation",
    root,
    applyTelemetry(telemetry: HardwareTwinTelemetry) {
      updateStatusLedMaterial(palette.statusLed, telemetry);
      applyGantryAndVolume(telemetry.axisMm, telemetry.pipetteVolumeUl);
    },
    dispose() {
      tracker.dispose(root);
    },
  };
}
