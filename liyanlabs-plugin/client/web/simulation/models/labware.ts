import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  type Material,
} from "three";
import type { HardwareMaterialPalette, ModelResourceTracker } from "./types";

const PCR_PLATE_WIDTH = 0.12776;
const PCR_PLATE_DEPTH = 0.08548;
const PCR_PLATE_HEIGHT = 0.0145;
const WELL_PITCH = 0.009;
const WELL_ROWS = 8;
const WELL_COLUMNS = 12;

export interface PcrMicroplateOptions {
  liquidHex?: number;
}

export function buildPcrMicroplate(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  options: PcrMicroplateOptions = {},
): Group {
  const plateGroup = new Group();
  plateGroup.name = "pcr-microplate-96";

  const wallThickness = 0.0022;
  const topDeckThickness = 0.0018;
  const skirtHeight = PCR_PLATE_HEIGHT - topDeckThickness;

  const topDeckGeometry = tracker.getSharedGeometry(
    "labware:pcr:top-deck",
    () => new BoxGeometry(PCR_PLATE_WIDTH, topDeckThickness, PCR_PLATE_DEPTH),
  );
  const topDeck = tracker.createMesh(topDeckGeometry, palette.translucentPcr, {
    name: "pcr-plate-deck",
    position: [0, PCR_PLATE_HEIGHT - topDeckThickness / 2, 0],
    castShadow: false,
  });
  plateGroup.add(topDeck);

  const longWallGeometry = tracker.getSharedGeometry(
    "labware:pcr:long-wall",
    () => new BoxGeometry(PCR_PLATE_WIDTH, skirtHeight, wallThickness),
  );
  const shortWallGeometry = tracker.getSharedGeometry(
    "labware:pcr:short-wall",
    () =>
      new BoxGeometry(
        wallThickness,
        skirtHeight,
        PCR_PLATE_DEPTH - wallThickness * 2,
      ),
  );
  const halfDepth = PCR_PLATE_DEPTH / 2 - wallThickness / 2;
  const halfWidth = PCR_PLATE_WIDTH / 2 - wallThickness / 2;

  plateGroup.add(
    tracker.createMesh(longWallGeometry, palette.translucentPcr, {
      position: [0, skirtHeight / 2, halfDepth],
      castShadow: false,
    }),
    tracker.createMesh(longWallGeometry, palette.translucentPcr, {
      position: [0, skirtHeight / 2, -halfDepth],
      castShadow: false,
    }),
    tracker.createMesh(shortWallGeometry, palette.translucentPcr, {
      position: [halfWidth, skirtHeight / 2, 0],
      castShadow: false,
    }),
    tracker.createMesh(shortWallGeometry, palette.translucentPcr, {
      position: [-halfWidth, skirtHeight / 2, 0],
      castShadow: false,
    }),
  );

  const flangeGeometry = tracker.getSharedGeometry(
    "labware:pcr:flange",
    () =>
      new BoxGeometry(
        PCR_PLATE_WIDTH + 0.0024,
        0.0014,
        PCR_PLATE_DEPTH + 0.0024,
      ),
  );
  plateGroup.add(
    tracker.createMesh(flangeGeometry, palette.translucentPcr, {
      position: [0, 0.0007, 0],
      castShadow: false,
    }),
  );

  const wellGeometry = tracker.getSharedGeometry(
    "labware:pcr:well",
    () => new CylinderGeometry(0.0028, 0.0014, 0.0112, 10),
  );
  const wellCount = WELL_ROWS * WELL_COLUMNS;
  const wellsInstanced = tracker.createInstancedMesh(
    wellGeometry,
    palette.translucentPcr,
    wellCount,
    {
      name: "pcr-96-wells",
      castShadow: false,
      receiveShadow: true,
    },
  );

  const liquidHex = options.liquidHex ?? 0x38bdf8;
  const liquidMaterial = tracker.getSharedMaterial(
    `labware:liquid:${liquidHex}`,
    () =>
      new MeshPhysicalMaterial({
        color: liquidHex,
        transparent: true,
        opacity: 0.78,
        roughness: 0.12,
        metalness: 0.0,
        clearcoat: 0.55,
        clearcoatRoughness: 0.14,
      }),
  );
  const liquidGeometry = tracker.getSharedGeometry(
    "labware:pcr:liquid",
    () => new CylinderGeometry(0.002, 0.0011, 0.0052, 8),
  );
  const liquidsInstanced = tracker.createInstancedMesh(
    liquidGeometry,
    liquidMaterial,
    wellCount,
    {
      name: "pcr-96-menisci",
      castShadow: false,
      receiveShadow: true,
    },
  );

  const dummyObject = new Object3D();
  let instanceIndex = 0;
  for (let rowIndex = 0; rowIndex < WELL_ROWS; rowIndex += 1) {
    const wellZ = (rowIndex - (WELL_ROWS - 1) / 2) * WELL_PITCH;
    for (let colIndex = 0; colIndex < WELL_COLUMNS; colIndex += 1) {
      const wellX = (colIndex - (WELL_COLUMNS - 1) / 2) * WELL_PITCH;
      dummyObject.position.set(wellX, 0.0076, wellZ);
      dummyObject.updateMatrix();
      wellsInstanced.setMatrixAt(instanceIndex, dummyObject.matrix);

      dummyObject.position.set(wellX, 0.0052, wellZ);
      dummyObject.updateMatrix();
      liquidsInstanced.setMatrixAt(instanceIndex, dummyObject.matrix);
      instanceIndex += 1;
    }
  }
  wellsInstanced.instanceMatrix.needsUpdate = true;
  wellsInstanced.computeBoundingBox();
  wellsInstanced.computeBoundingSphere();
  liquidsInstanced.instanceMatrix.needsUpdate = true;
  liquidsInstanced.computeBoundingBox();
  liquidsInstanced.computeBoundingSphere();

  plateGroup.add(wellsInstanced, liquidsInstanced);
  return plateGroup;
}

export function buildThermalReceiverBlock(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): { group: Group; plateSeatY: number } {
  const blockGroup = new Group();
  blockGroup.name = "thermal-receiver-block-96";

  const blockWidth = 0.134;
  const blockDepth = 0.092;
  const blockHeight = 0.022;

  const bodyGeometry = tracker.getSharedGeometry(
    "labware:thermal:body",
    () => new BoxGeometry(blockWidth, blockHeight, blockDepth),
  );
  blockGroup.add(
    tracker.createMesh(bodyGeometry, palette.darkAnodized, {
      name: "thermal-block-body",
      position: [0, blockHeight / 2, 0],
    }),
  );

  const finGeometry = tracker.getSharedGeometry(
    "labware:thermal:fin",
    () => new BoxGeometry(blockWidth + 0.004, 0.0024, blockDepth + 0.004),
  );
  for (let finIndex = 0; finIndex < 3; finIndex += 1) {
    blockGroup.add(
      tracker.createMesh(finGeometry, palette.charcoalHousing, {
        position: [0, 0.0045 + finIndex * 0.0052, 0],
      }),
    );
  }

  const pinGeometry = tracker.getSharedGeometry(
    "labware:thermal:pin",
    () => new CylinderGeometry(0.0018, 0.0018, 0.006, 10),
  );
  const pinOffsets: readonly [number, number][] = [
    [-blockWidth / 2 + 0.006, -blockDepth / 2 + 0.006],
    [blockWidth / 2 - 0.006, -blockDepth / 2 + 0.006],
    [-blockWidth / 2 + 0.006, blockDepth / 2 - 0.006],
    [blockWidth / 2 - 0.006, blockDepth / 2 - 0.006],
  ];
  for (const [pinX, pinZ] of pinOffsets) {
    blockGroup.add(
      tracker.createMesh(pinGeometry, palette.machinedSteel, {
        position: [pinX, blockHeight + 0.003, pinZ],
      }),
    );
  }

  const socketMaterial = tracker.getSharedMaterial(
    "labware:thermal:socket-mat",
    () =>
      new MeshStandardMaterial({
        color: 0x0f141c,
        roughness: 0.45,
        metalness: 0.65,
      }),
  );
  const socketGeometry = tracker.getSharedGeometry(
    "labware:thermal:socket",
    () => new CylinderGeometry(0.0031, 0.0031, 0.0012, 10),
  );
  const socketsInstanced = tracker.createInstancedMesh(
    socketGeometry,
    socketMaterial,
    WELL_ROWS * WELL_COLUMNS,
    {
      name: "thermal-block-sockets",
      castShadow: false,
      receiveShadow: true,
    },
  );

  const dummyObject = new Object3D();
  let instanceIndex = 0;
  for (let rowIndex = 0; rowIndex < WELL_ROWS; rowIndex += 1) {
    const socketZ = (rowIndex - (WELL_ROWS - 1) / 2) * WELL_PITCH;
    for (let colIndex = 0; colIndex < WELL_COLUMNS; colIndex += 1) {
      const socketX = (colIndex - (WELL_COLUMNS - 1) / 2) * WELL_PITCH;
      dummyObject.position.set(socketX, blockHeight + 0.0005, socketZ);
      dummyObject.updateMatrix();
      socketsInstanced.setMatrixAt(instanceIndex, dummyObject.matrix);
      instanceIndex += 1;
    }
  }
  socketsInstanced.instanceMatrix.needsUpdate = true;
  socketsInstanced.computeBoundingBox();
  socketsInstanced.computeBoundingSphere();
  blockGroup.add(socketsInstanced);

  return { group: blockGroup, plateSeatY: blockHeight };
}

export function buildSbsTipRack(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  waferHex = 0x2563eb,
  bodyMaterial?: Material,
): Group {
  const rackGroup = new Group();
  rackGroup.name = "sbs-tip-rack-96";

  const boxWidth = 0.1278;
  const boxDepth = 0.0855;
  const boxHeight = 0.052;
  const resolvedBodyMaterial = bodyMaterial ?? palette.translucentPcr;

  const lowerBoxGeometry = tracker.getSharedGeometry(
    "labware:tiprack:lower-box",
    () => new BoxGeometry(boxWidth, boxHeight, boxDepth),
  );
  rackGroup.add(
    tracker.createMesh(lowerBoxGeometry, resolvedBodyMaterial, {
      position: [0, boxHeight / 2, 0],
    }),
  );

  const waferMaterial = tracker.getSharedMaterial(
    `labware:tiprack:wafer:${waferHex}`,
    () =>
      new MeshStandardMaterial({
        color: waferHex,
        roughness: 0.34,
        metalness: 0.08,
      }),
  );
  const waferGeometry = tracker.getSharedGeometry(
    "labware:tiprack:wafer",
    () => new BoxGeometry(boxWidth - 0.004, 0.004, boxDepth - 0.004),
  );
  rackGroup.add(
    tracker.createMesh(waferGeometry, waferMaterial, {
      position: [0, boxHeight + 0.002, 0],
    }),
  );

  const tipGeometry = tracker.getSharedGeometry(
    "labware:tiprack:tip",
    () => new CylinderGeometry(0.0027, 0.0009, 0.012, 8),
  );
  const tipsInstanced = tracker.createInstancedMesh(
    tipGeometry,
    palette.satinWhite,
    WELL_ROWS * WELL_COLUMNS,
    {
      name: "sbs-96-tips",
      castShadow: true,
      receiveShadow: true,
    },
  );

  const dummyObject = new Object3D();
  let instanceIndex = 0;
  for (let rowIndex = 0; rowIndex < WELL_ROWS; rowIndex += 1) {
    const tipZ = (rowIndex - (WELL_ROWS - 1) / 2) * WELL_PITCH;
    for (let colIndex = 0; colIndex < WELL_COLUMNS; colIndex += 1) {
      const tipX = (colIndex - (WELL_COLUMNS - 1) / 2) * WELL_PITCH;
      dummyObject.position.set(tipX, boxHeight + 0.0085, tipZ);
      dummyObject.updateMatrix();
      tipsInstanced.setMatrixAt(instanceIndex, dummyObject.matrix);
      instanceIndex += 1;
    }
  }
  tipsInstanced.instanceMatrix.needsUpdate = true;
  tipsInstanced.computeBoundingBox();
  tipsInstanced.computeBoundingSphere();
  rackGroup.add(tipsInstanced);

  return rackGroup;
}

export function buildReagentBottle(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  liquidHex = 0x38bdf8,
): Group {
  const bottleGroup = new Group();
  bottleGroup.name = "gl45-reagent-bottle";

  const glassMaterial = tracker.getSharedMaterial(
    "labware:bottle:glass",
    () =>
      new MeshPhysicalMaterial({
        color: 0xeef7ff,
        transparent: true,
        opacity: 0.42,
        roughness: 0.06,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
      }),
  );
  const bodyGeometry = tracker.getSharedGeometry(
    "labware:bottle:body",
    () => new CylinderGeometry(0.024, 0.024, 0.062, 18),
  );
  bottleGroup.add(
    tracker.createMesh(bodyGeometry, glassMaterial, {
      position: [0, 0.031, 0],
      castShadow: false,
    }),
  );

  const shoulderGeometry = tracker.getSharedGeometry(
    "labware:bottle:shoulder",
    () => new CylinderGeometry(0.012, 0.024, 0.016, 18),
  );
  bottleGroup.add(
    tracker.createMesh(shoulderGeometry, glassMaterial, {
      position: [0, 0.07, 0],
      castShadow: false,
    }),
  );

  const liquidMaterial = tracker.getSharedMaterial(
    `labware:liquid:${liquidHex}`,
    () =>
      new MeshPhysicalMaterial({
        color: liquidHex,
        transparent: true,
        opacity: 0.78,
        roughness: 0.12,
        metalness: 0.0,
        clearcoat: 0.55,
        clearcoatRoughness: 0.14,
      }),
  );
  const liquidGeometry = tracker.getSharedGeometry(
    "labware:bottle:liquid",
    () => new CylinderGeometry(0.021, 0.021, 0.044, 16),
  );
  bottleGroup.add(
    tracker.createMesh(liquidGeometry, liquidMaterial, {
      position: [0, 0.024, 0],
      castShadow: false,
    }),
  );

  const gl45CapGeometry = tracker.getSharedGeometry(
    "labware:bottle:cap",
    () => new CylinderGeometry(0.0145, 0.0145, 0.018, 18),
  );
  bottleGroup.add(
    tracker.createMesh(gl45CapGeometry, palette.brandBlue, {
      position: [0, 0.087, 0],
    }),
  );

  const graduationGeometry = tracker.getSharedGeometry(
    "labware:bottle:graduation",
    () => new CylinderGeometry(0.0243, 0.0243, 0.0014, 18, 1, true),
  );
  for (let markIndex = 0; markIndex < 3; markIndex += 1) {
    bottleGroup.add(
      tracker.createMesh(graduationGeometry, palette.satinWhite, {
        position: [0, 0.018 + markIndex * 0.016, 0],
        castShadow: false,
      }),
    );
  }

  return bottleGroup;
}

export function buildReagentReservoir(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  liquidHex = 0x2dd4bf,
): Group {
  const reservoirGroup = new Group();
  reservoirGroup.name = "sbs-reagent-reservoir";

  const width = 0.1278;
  const depth = 0.0855;
  const height = 0.032;
  const wall = 0.004;

  const baseGeometry = tracker.getSharedGeometry(
    "labware:reservoir:base",
    () => new BoxGeometry(width, 0.006, depth),
  );
  reservoirGroup.add(
    tracker.createMesh(baseGeometry, palette.satinWhite, {
      position: [0, 0.003, 0],
    }),
  );

  const longWallGeometry = tracker.getSharedGeometry(
    "labware:reservoir:long-wall",
    () => new BoxGeometry(width, height - 0.006, wall),
  );
  const shortWallGeometry = tracker.getSharedGeometry(
    "labware:reservoir:short-wall",
    () => new BoxGeometry(wall, height - 0.006, depth - wall * 2),
  );
  reservoirGroup.add(
    tracker.createMesh(longWallGeometry, palette.satinWhite, {
      position: [0, 0.006 + (height - 0.006) / 2, depth / 2 - wall / 2],
    }),
    tracker.createMesh(longWallGeometry, palette.satinWhite, {
      position: [0, 0.006 + (height - 0.006) / 2, -depth / 2 + wall / 2],
    }),
    tracker.createMesh(shortWallGeometry, palette.satinWhite, {
      position: [width / 2 - wall / 2, 0.006 + (height - 0.006) / 2, 0],
    }),
    tracker.createMesh(shortWallGeometry, palette.satinWhite, {
      position: [-width / 2 + wall / 2, 0.006 + (height - 0.006) / 2, 0],
    }),
  );

  const liquidMaterial = tracker.getSharedMaterial(
    `labware:liquid:${liquidHex}`,
    () =>
      new MeshPhysicalMaterial({
        color: liquidHex,
        transparent: true,
        opacity: 0.78,
        roughness: 0.12,
        metalness: 0.0,
        clearcoat: 0.55,
        clearcoatRoughness: 0.14,
      }),
  );
  const liquidGeometry = tracker.getSharedGeometry(
    "labware:reservoir:liquid",
    () => new BoxGeometry(width - wall * 2.4, 0.015, depth - wall * 2.4),
  );
  reservoirGroup.add(
    tracker.createMesh(liquidGeometry, liquidMaterial, {
      position: [0, 0.014, 0],
      castShadow: false,
    }),
  );

  return reservoirGroup;
}
