import {
  CatmullRomCurve3,
  Matrix4,
  Mesh,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
  type Group,
} from "three";
import type { StudioMaterialSet } from "./studio516Materials";
import { STUDIO_516_DIMENSIONS } from "./studio516BenchConstants";
import type { BenchStructureSharedBuckets } from "./studio516BenchStructure";
import {
  composeTransformMatrix,
  createOpticalBreadboardGeometry,
  type BatchBucketSpec,
  type GeometryBatchCollector,
} from "./studio516GeometryBatch";

const CLAMP_X_POSITIONS = [1.41, 1.675, 1.94] as const;
const STANCHION_X_POSITIONS = [-2.62, -1.58, -0.52, 0.52, 1.58, 2.62] as const;
const POWER_STRIP_CENTERS_X = [-1.42, 0.42] as const;
const IDENTITY_MATRIX = new Matrix4();

export function appendBenchAccessories(
  batch: GeometryBatchCollector,
  hardwareGroup: Group,
  materials: StudioMaterialSet,
  ownedGeometries: Set<BufferGeometry>,
  sharedBuckets: BenchStructureSharedBuckets,
): void {
  const [bbWidth, bbHeight, bbDepth] = STUDIO_516_DIMENSIONS.breadboard.size;
  const [bbCenterX, bbCenterY, bbCenterZ] =
    STUDIO_516_DIMENSIONS.breadboard.center;
  const breadboardGeometry = createOpticalBreadboardGeometry(
    bbWidth,
    bbHeight,
    bbDepth,
  );
  ownedGeometries.add(breadboardGeometry);
  const breadboardMesh = new Mesh(breadboardGeometry, [
    materials.opticalBreadboardEdge,
    materials.opticalBreadboard,
  ]);
  breadboardMesh.name = "studio516_optical_breadboard";
  breadboardMesh.position.set(bbCenterX, bbCenterY, bbCenterZ);
  breadboardMesh.castShadow = true;
  breadboardMesh.receiveShadow = true;
  hardwareGroup.add(breadboardMesh);

  const stainlessHardwareSpec: BatchBucketSpec = {
    name: "studio516_stainless_hardware",
    material: materials.stainlessTrim,
    castShadow: true,
    parent: hardwareGroup,
  };
  const elastomerSpec: BatchBucketSpec = {
    name: "studio516_accessory_elastomer",
    material: materials.matteElastomer,
    castShadow: true,
    parent: hardwareGroup,
  };
  const eStopRedSpec: BatchBucketSpec = {
    name: "studio516_estop_red",
    material: materials.eStopRed,
    castShadow: true,
    parent: hardwareGroup,
  };

  for (const clampX of CLAMP_X_POSITIONS) {
    batch.addBox(
      "dark_anodized",
      sharedBuckets.darkAnodized,
      [0.032, 0.012, 0.068],
      [clampX, 0.88, -0.02],
    );
    batch.addBox(
      "dark_anodized",
      sharedBuckets.darkAnodized,
      [0.032, 0.088, 0.016],
      [clampX, 0.842, 0.012],
    );
    batch.addBox(
      "dark_anodized",
      sharedBuckets.darkAnodized,
      [0.032, 0.014, 0.062],
      [clampX, 0.802, -0.015],
    );
    batch.addCylinder(
      "stainless_hardware",
      stainlessHardwareSpec,
      0.0055,
      0.0055,
      0.056,
      12,
      [clampX, 0.8, -0.032],
    );
    batch.addCylinder(
      "accessory_elastomer",
      elastomerSpec,
      0.012,
      0.012,
      0.006,
      14,
      [clampX, 0.825, -0.032],
    );
    batch.addCylinder(
      "brushed_aluminum",
      sharedBuckets.brushedAluminum,
      0.0035,
      0.0035,
      0.058,
      10,
      [clampX, 0.774, -0.032],
      [0, 0, Math.PI / 2],
    );
  }

  appendTeachPendant(
    batch,
    hardwareGroup,
    materials,
    elastomerSpec,
    eStopRedSpec,
  );
  appendRearUtilitySpine(
    batch,
    hardwareGroup,
    materials,
    sharedBuckets,
    eStopRedSpec,
  );
}

function appendTeachPendant(
  batch: GeometryBatchCollector,
  hardwareGroup: Group,
  materials: StudioMaterialSet,
  elastomerSpec: BatchBucketSpec,
  eStopRedSpec: BatchBucketSpec,
): void {
  const [pendantX, pendantY, pendantZ] =
    STUDIO_516_DIMENSIONS.teachPendant.position;
  const pendantMatrix = composeTransformMatrix(
    [pendantX, pendantY, pendantZ],
    [0, 0.22, 0],
  );
  const deckMatrix = new Matrix4().multiplyMatrices(
    pendantMatrix,
    composeTransformMatrix([0, 0.027, 0], [0.14, 0, 0]),
  );

  batch.addBox(
    "accessory_elastomer",
    elastomerSpec,
    [0.162, 0.016, 0.128],
    [0, 0.008, 0],
    undefined,
    pendantMatrix,
  );
  batch.addBox(
    "pendant_housing",
    {
      name: "studio516_pendant_housing",
      material: materials.pendantHousing,
      castShadow: true,
      parent: hardwareGroup,
    },
    [0.178, 0.024, 0.142],
    [0, 0, 0],
    undefined,
    deckMatrix,
  );
  batch.addBox(
    "accessory_elastomer",
    elastomerSpec,
    [0.018, 0.028, 0.146],
    [-0.084, 0, 0],
    undefined,
    deckMatrix,
  );
  batch.addBox(
    "accessory_elastomer",
    elastomerSpec,
    [0.018, 0.028, 0.146],
    [0.084, 0, 0],
    undefined,
    deckMatrix,
  );
  batch.addBox(
    "accessory_elastomer",
    elastomerSpec,
    [0.124, 0.004, 0.102],
    [-0.012, 0.012, 0.003],
    undefined,
    deckMatrix,
  );
  batch.addBox(
    "pendant_screen",
    {
      name: "studio516_pendant_screen",
      material: materials.pendantScreen,
      castShadow: false,
      parent: hardwareGroup,
    },
    [0.116, 0.0025, 0.092],
    [-0.012, 0.014, 0.003],
    undefined,
    deckMatrix,
  );
  batch.addCylinder(
    "estop_yellow",
    {
      name: "studio516_estop_yellow",
      material: materials.eStopYellow,
      castShadow: true,
      parent: hardwareGroup,
    },
    0.0155,
    0.0175,
    0.009,
    20,
    [0.064, 0.016, -0.044],
    undefined,
    deckMatrix,
  );
  batch.addCylinder(
    "estop_red",
    eStopRedSpec,
    0.0085,
    0.0095,
    0.012,
    16,
    [0.064, 0.022, -0.044],
    undefined,
    deckMatrix,
  );
  batch.addCylinder(
    "estop_red",
    eStopRedSpec,
    0.0145,
    0.0125,
    0.01,
    20,
    [0.064, 0.03, -0.044],
    undefined,
    deckMatrix,
  );
  batch.addCylinder(
    "accessory_elastomer",
    elastomerSpec,
    0.007,
    0.009,
    0.026,
    12,
    [0.012, 0, -0.08],
    [Math.PI / 2, 0, 0],
    deckMatrix,
  );

  const pendantKeySpec: BatchBucketSpec = {
    name: "studio516_pendant_keys",
    material: materials.darkAnodized,
    castShadow: false,
    parent: hardwareGroup,
  };
  for (let keyIndex = 0; keyIndex < 5; keyIndex += 1) {
    batch.addBox(
      "pendant_keys",
      pendantKeySpec,
      [0.014, 0.004, 0.01],
      [0.064, 0.0135, -0.012 + keyIndex * 0.016],
      undefined,
      deckMatrix,
    );
  }

  const cableCurve = new CatmullRomCurve3([
    new Vector3(pendantX - 0.006, 0.896, pendantZ - 0.088),
    new Vector3(pendantX - 0.02, 0.881, -0.45),
    new Vector3(1.22, 0.868, -0.74),
    new Vector3(1.14, 0.866, -1.12),
    new Vector3(1.16, 0.874, -1.448),
  ]);
  batch.addGeometry(
    "accessory_elastomer",
    elastomerSpec,
    new TubeGeometry(cableCurve, 32, 0.0055, 10, false),
    IDENTITY_MATRIX,
  );
}

function appendRearUtilitySpine(
  batch: GeometryBatchCollector,
  hardwareGroup: Group,
  materials: StudioMaterialSet,
  sharedBuckets: BenchStructureSharedBuckets,
  eStopRedSpec: BatchBucketSpec,
): void {
  const railZ = STUDIO_516_DIMENSIONS.rearRailZ;
  batch.addBox(
    "brushed_aluminum",
    sharedBuckets.brushedAluminum,
    [5.38, 0.018, 0.022],
    [0, 0.896, railZ - 0.01],
  );
  batch.addBox(
    "dark_anodized",
    sharedBuckets.darkAnodized,
    [5.3, 0.016, 0.038],
    [0, 0.868, railZ + 0.012],
  );
  batch.addBox(
    "brushed_aluminum",
    sharedBuckets.brushedAluminum,
    [5.3, 0.022, 0.004],
    [0, 0.871, railZ + 0.032],
  );

  for (const stanchionX of STANCHION_X_POSITIONS) {
    batch.addBox(
      "dark_anodized",
      sharedBuckets.darkAnodized,
      [0.026, 0.036, 0.028],
      [stanchionX, 0.878, railZ - 0.01],
    );
  }

  const outletSpec: BatchBucketSpec = {
    name: "studio516_power_outlets",
    material: materials.powerOutletFace,
    castShadow: false,
    parent: hardwareGroup,
  };
  for (const stripX of POWER_STRIP_CENTERS_X) {
    const stripZ = railZ + 0.058;
    batch.addBox(
      "brushed_aluminum",
      sharedBuckets.brushedAluminum,
      [0.92, 0.038, 0.056],
      [stripX, 0.879, stripZ],
    );
    batch.addBox(
      "estop_red",
      eStopRedSpec,
      [0.024, 0.014, 0.01],
      [stripX - 0.4, 0.879, stripZ + 0.028],
    );
    for (let outletIndex = 0; outletIndex < 6; outletIndex += 1) {
      batch.addBox(
        "power_outlets",
        outletSpec,
        [0.054, 0.024, 0.008],
        [stripX - 0.28 + outletIndex * 0.125, 0.879, stripZ + 0.028],
      );
    }
  }
}
