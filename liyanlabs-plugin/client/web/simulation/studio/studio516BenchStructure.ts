import type { Group } from "three";
import type { StudioMaterialSet } from "./studio516Materials";
import { STUDIO_516_DIMENSIONS } from "./studio516BenchConstants";
import type {
  BatchBucketSpec,
  GeometryBatchCollector,
} from "./studio516GeometryBatch";

type CabinetBayKind =
  | "four_drawer"
  | "double_door"
  | "three_plus_deep_drawer"
  | "top_drawer_double_door";

const BAY_LAYOUT: readonly CabinetBayKind[] = [
  "four_drawer",
  "double_door",
  "double_door",
  "three_plus_deep_drawer",
  "top_drawer_double_door",
  "top_drawer_double_door",
  "four_drawer",
  "double_door",
  "double_door",
  "three_plus_deep_drawer",
];

const FOOT_X_POSITIONS = [-2.64, -1.58, -0.53, 0.53, 1.58, 2.64] as const;
const FOOT_Z_POSITIONS = [-0.12, -1.38] as const;

export interface BenchStructureSharedBuckets {
  brushedAluminum: BatchBucketSpec;
  darkAnodized: BatchBucketSpec;
}

export function appendBenchStructure(
  batch: GeometryBatchCollector,
  structureGroup: Group,
  materials: StudioMaterialSet,
  sharedBuckets: BenchStructureSharedBuckets,
): void {
  const benchWidth = STUDIO_516_DIMENSIONS.width;
  const benchDepth = STUDIO_516_DIMENSIONS.depth;
  const benchCenterZ = -benchDepth * 0.5;
  const countertopThickness = STUDIO_516_DIMENSIONS.countertopThickness;
  const countertopCenterY =
    STUDIO_516_DIMENSIONS.surfaceY - countertopThickness * 0.5;

  batch.addBox(
    "epoxy_slab",
    {
      name: "studio516_epoxy_slab",
      material: materials.benchtop,
      castShadow: true,
      parent: structureGroup,
    },
    [benchWidth, countertopThickness, benchDepth],
    [0, countertopCenterY, benchCenterZ],
  );

  batch.addBox(
    "epoxy_under_bevel",
    {
      name: "studio516_epoxy_under_bevel",
      material: materials.benchtopEdge,
      castShadow: true,
      parent: structureGroup,
    },
    [benchWidth - 0.01, 0.004, benchDepth - 0.01],
    [
      0,
      STUDIO_516_DIMENSIONS.surfaceY - countertopThickness - 0.002,
      benchCenterZ,
    ],
  );

  const dripChannelDepth = 0.004;
  const dripChannelHeight = STUDIO_516_DIMENSIONS.dripChannelProudHeight * 2;
  const dripChannelY = STUDIO_516_DIMENSIONS.surfaceY;
  const dripInset = 0.022;
  const dripSpec: BatchBucketSpec = {
    name: "studio516_drip_channels",
    material: materials.stainlessTrim,
    castShadow: false,
    parent: structureGroup,
  };
  batch.addBox(
    "drip_channels",
    dripSpec,
    [benchWidth - dripInset * 2, dripChannelHeight, dripChannelDepth],
    [0, dripChannelY, -dripInset],
  );
  batch.addBox(
    "drip_channels",
    dripSpec,
    [benchWidth - dripInset * 2, dripChannelHeight, dripChannelDepth],
    [0, dripChannelY, -benchDepth + dripInset],
  );
  batch.addBox(
    "drip_channels",
    dripSpec,
    [dripChannelDepth, dripChannelHeight, benchDepth - dripInset * 2],
    [-benchWidth * 0.5 + dripInset, dripChannelY, benchCenterZ],
  );
  batch.addBox(
    "drip_channels",
    dripSpec,
    [dripChannelDepth, dripChannelHeight, benchDepth - dripInset * 2],
    [benchWidth * 0.5 - dripInset, dripChannelY, benchCenterZ],
  );

  const cabinetGapSpec: BatchBucketSpec = {
    name: "studio516_cabinet_gaps",
    material: materials.cabinetGap,
    castShadow: true,
    parent: structureGroup,
  };
  batch.addBox(
    "cabinet_gaps",
    cabinetGapSpec,
    [benchWidth - 0.09, 0.026, benchDepth - 0.06],
    [0, 0.811, benchCenterZ],
  );

  const plinthHeight = STUDIO_516_DIMENSIONS.plinthHeight;
  batch.addBox(
    "plinth_body",
    {
      name: "studio516_plinth",
      material: materials.toeKickPlinth,
      castShadow: true,
      parent: structureGroup,
    },
    [benchWidth - 0.13, plinthHeight - 0.006, benchDepth - 0.16],
    [0, 0.006 + (plinthHeight - 0.006) * 0.5, benchCenterZ],
  );

  const feetSpec: BatchBucketSpec = {
    name: "studio516_leveling_feet",
    material: materials.matteElastomer,
    castShadow: true,
    parent: structureGroup,
  };
  for (const footX of FOOT_X_POSITIONS) {
    for (const footZ of FOOT_Z_POSITIONS) {
      batch.addCylinder("leveling_feet", feetSpec, 0.026, 0.028, 0.006, 16, [
        footX,
        0.003,
        footZ,
      ]);
    }
  }

  appendCabinetBays(
    batch,
    structureGroup,
    materials,
    cabinetGapSpec,
    sharedBuckets,
  );
}

function appendCabinetBays(
  batch: GeometryBatchCollector,
  structureGroup: Group,
  materials: StudioMaterialSet,
  cabinetGapSpec: BatchBucketSpec,
  sharedBuckets: BenchStructureSharedBuckets,
): void {
  const benchDepth = STUDIO_516_DIMENSIONS.depth;
  const benchCenterZ = -benchDepth * 0.5;
  const plinthHeight = STUDIO_516_DIMENSIONS.plinthHeight;
  const totalCabinetSpan = 5.44;
  const bayCount = STUDIO_516_DIMENSIONS.bayCount;
  const bayWidth = totalCabinetSpan / bayCount;
  const shadowGap = 0.003;
  const cabinetBottomY = plinthHeight;
  const cabinetTopY = 0.808;
  const cabinetHeight = cabinetTopY - cabinetBottomY;
  const cabinetCenterY = cabinetBottomY + cabinetHeight * 0.5;
  const frontOverhang = 0.028;
  const cabinetDepth = benchDepth - frontOverhang * 2;
  const frontFaceZ = -frontOverhang;
  const rearFaceZ = -benchDepth + frontOverhang;
  const panelThickness = 0.018;
  const panelCenterZ = frontFaceZ - panelThickness * 0.5;
  const rearPanelCenterZ = rearFaceZ + panelThickness * 0.5;

  const topDrawerHeight = 0.146;
  const lowerDoorHeight = cabinetHeight - topDrawerHeight - shadowGap * 3;
  const fourDrawerHeight = (cabinetHeight - shadowGap * 5) / 4;
  const slimDrawerHeight = 0.145;
  const deepDrawerHeight = cabinetHeight - slimDrawerHeight * 3 - shadowGap * 5;
  const doorWidth = (bayWidth - shadowGap * 3) * 0.5;
  const fullPanelWidth = bayWidth - shadowGap * 2;
  const doorOffsetX = (bayWidth - shadowGap * 3) * 0.25 + shadowGap * 0.5;

  const steelSpec: BatchBucketSpec = {
    name: "studio516_cabinet_steel",
    material: materials.cabinetSteel,
    castShadow: true,
    parent: structureGroup,
  };

  const addHorizontalPull = (centerX: number, centerY: number) => {
    const barZ = frontFaceZ + 0.014;
    const standoffZ = frontFaceZ + 0.007;
    batch.addBox(
      "brushed_aluminum",
      sharedBuckets.brushedAluminum,
      [0.165, 0.009, 0.008],
      [centerX, centerY, barZ],
    );
    batch.addBox(
      "dark_anodized",
      sharedBuckets.darkAnodized,
      [0.007, 0.007, 0.014],
      [centerX - 0.064, centerY, standoffZ],
    );
    batch.addBox(
      "dark_anodized",
      sharedBuckets.darkAnodized,
      [0.007, 0.007, 0.014],
      [centerX + 0.064, centerY, standoffZ],
    );
  };

  const addVerticalPull = (centerX: number, centerY: number) => {
    const barZ = frontFaceZ + 0.014;
    const standoffZ = frontFaceZ + 0.007;
    batch.addBox(
      "brushed_aluminum",
      sharedBuckets.brushedAluminum,
      [0.009, 0.145, 0.008],
      [centerX, centerY, barZ],
    );
    batch.addBox(
      "dark_anodized",
      sharedBuckets.darkAnodized,
      [0.007, 0.007, 0.014],
      [centerX, centerY + 0.056, standoffZ],
    );
    batch.addBox(
      "dark_anodized",
      sharedBuckets.darkAnodized,
      [0.007, 0.007, 0.014],
      [centerX, centerY - 0.056, standoffZ],
    );
  };

  for (let bayIndex = 0; bayIndex < bayCount; bayIndex += 1) {
    const bayCenterX = -totalCabinetSpan * 0.5 + (bayIndex + 0.5) * bayWidth;
    const bayKind = BAY_LAYOUT[bayIndex];

    batch.addBox(
      "cabinet_steel",
      steelSpec,
      [bayWidth - shadowGap, cabinetHeight, cabinetDepth - panelThickness * 2],
      [bayCenterX, cabinetCenterY, benchCenterZ],
    );
    batch.addBox(
      "cabinet_gaps",
      cabinetGapSpec,
      [bayWidth, cabinetHeight - 0.002, 0.008],
      [bayCenterX, cabinetCenterY, panelCenterZ - panelThickness * 0.5 - 0.002],
    );
    batch.addBox(
      "cabinet_gaps",
      cabinetGapSpec,
      [bayWidth, cabinetHeight - 0.002, 0.008],
      [
        bayCenterX,
        cabinetCenterY,
        rearPanelCenterZ + panelThickness * 0.5 + 0.002,
      ],
    );
    batch.addBox(
      "cabinet_steel",
      steelSpec,
      [fullPanelWidth, cabinetHeight - shadowGap * 2, panelThickness],
      [bayCenterX, cabinetCenterY, rearPanelCenterZ],
    );

    if (bayKind === "double_door") {
      batch.addBox(
        "cabinet_steel",
        steelSpec,
        [doorWidth, cabinetHeight - shadowGap * 2, panelThickness],
        [bayCenterX - doorOffsetX, cabinetCenterY, panelCenterZ],
      );
      batch.addBox(
        "cabinet_steel",
        steelSpec,
        [doorWidth, cabinetHeight - shadowGap * 2, panelThickness],
        [bayCenterX + doorOffsetX, cabinetCenterY, panelCenterZ],
      );
      addVerticalPull(bayCenterX - 0.032, cabinetTopY - 0.14);
      addVerticalPull(bayCenterX + 0.032, cabinetTopY - 0.14);
    } else if (bayKind === "top_drawer_double_door") {
      const topDrawerY = cabinetTopY - shadowGap - topDrawerHeight * 0.5;
      const lowerDoorY = cabinetBottomY + shadowGap + lowerDoorHeight * 0.5;
      batch.addBox(
        "cabinet_steel",
        steelSpec,
        [fullPanelWidth, topDrawerHeight, panelThickness],
        [bayCenterX, topDrawerY, panelCenterZ],
      );
      batch.addBox(
        "cabinet_steel",
        steelSpec,
        [doorWidth, lowerDoorHeight, panelThickness],
        [bayCenterX - doorOffsetX, lowerDoorY, panelCenterZ],
      );
      batch.addBox(
        "cabinet_steel",
        steelSpec,
        [doorWidth, lowerDoorHeight, panelThickness],
        [bayCenterX + doorOffsetX, lowerDoorY, panelCenterZ],
      );
      addHorizontalPull(bayCenterX, topDrawerY);
      addVerticalPull(
        bayCenterX - 0.032,
        lowerDoorY + lowerDoorHeight * 0.5 - 0.12,
      );
      addVerticalPull(
        bayCenterX + 0.032,
        lowerDoorY + lowerDoorHeight * 0.5 - 0.12,
      );
    } else if (bayKind === "four_drawer") {
      for (let drawerIndex = 0; drawerIndex < 4; drawerIndex += 1) {
        const drawerY =
          cabinetTopY -
          shadowGap * (drawerIndex + 1) -
          fourDrawerHeight * (drawerIndex + 0.5);
        batch.addBox(
          "cabinet_steel",
          steelSpec,
          [fullPanelWidth, fourDrawerHeight, panelThickness],
          [bayCenterX, drawerY, panelCenterZ],
        );
        addHorizontalPull(bayCenterX, drawerY);
      }
    } else {
      for (let drawerIndex = 0; drawerIndex < 3; drawerIndex += 1) {
        const drawerY =
          cabinetTopY -
          shadowGap * (drawerIndex + 1) -
          slimDrawerHeight * (drawerIndex + 0.5);
        batch.addBox(
          "cabinet_steel",
          steelSpec,
          [fullPanelWidth, slimDrawerHeight, panelThickness],
          [bayCenterX, drawerY, panelCenterZ],
        );
        addHorizontalPull(bayCenterX, drawerY);
      }
      const deepDrawerY = cabinetBottomY + shadowGap + deepDrawerHeight * 0.5;
      batch.addBox(
        "cabinet_steel",
        steelSpec,
        [fullPanelWidth, deepDrawerHeight, panelThickness],
        [bayCenterX, deepDrawerY, panelCenterZ],
      );
      addHorizontalPull(bayCenterX, deepDrawerY + deepDrawerHeight * 0.2);
    }
  }
}
