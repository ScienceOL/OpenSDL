import { Group } from "three";
import {
  addInstancedBoxes,
  addInstancedCylinders,
  type InstanceTransform,
} from "./extrudedProfile";
import { buildPcrMicroplate, buildSbsTipRack } from "./labware";
import {
  createRoundedBoxGeometry,
  type HardwareMaterialPalette,
  type ModelResourceTracker,
} from "./types";

interface NestStationSpec {
  readonly stationX: number;
  readonly stationZ: number;
  readonly elevation: number;
}

interface PlateStationSpec extends NestStationSpec {
  readonly liquidHex: number;
  readonly collarHeight: number;
}

const POCKET_WIDTH = 0.136;
const POCKET_DEPTH = 0.092;
const LOW_RISER_BASE_HEIGHT = 0.02;
const TALL_RISER_HEIGHT = 0.066;

const TIP_RACK_STATIONS: readonly NestStationSpec[] = [
  { stationX: -0.168, stationZ: -0.064, elevation: 0.022 },
  { stationX: -0.168, stationZ: 0.066, elevation: 0.022 },
];

const PLATE_STATIONS: readonly PlateStationSpec[] = [
  {
    stationX: -0.014,
    stationZ: -0.064,
    elevation: 0.02,
    liquidHex: 0x38bdf8,
    collarHeight: 0.014,
  },
  {
    stationX: -0.014,
    stationZ: 0.066,
    elevation: 0.02,
    liquidHex: 0x34d399,
    collarHeight: 0.028,
  },
  {
    stationX: 0.14,
    stationZ: -0.064,
    elevation: TALL_RISER_HEIGHT,
    liquidHex: 0x60a5fa,
    collarHeight: 0.022,
  },
];

const ALL_NEST_STATIONS: readonly NestStationSpec[] = [
  ...TIP_RACK_STATIONS,
  ...PLATE_STATIONS,
];

const NEST_CORNER_OFFSETS: readonly [number, number][] = [
  [-POCKET_WIDTH / 2 + 0.005, -POCKET_DEPTH / 2 + 0.005],
  [POCKET_WIDTH / 2 - 0.005, -POCKET_DEPTH / 2 + 0.005],
  [-POCKET_WIDTH / 2 + 0.005, POCKET_DEPTH / 2 - 0.005],
  [POCKET_WIDTH / 2 - 0.005, POCKET_DEPTH / 2 - 0.005],
];

function addInstancedCncNests(
  deckGroup: Group,
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): void {
  const basePadTransforms: InstanceTransform[] = [];
  const lowRiserTransforms: InstanceTransform[] = [];
  const tallRiserTransforms: InstanceTransform[] = [];
  const holeTransforms: InstanceTransform[] = [];
  const crossbarTransforms: InstanceTransform[] = [];
  const sideRailTransforms: InstanceTransform[] = [];
  const clampPostTransforms: InstanceTransform[] = [];

  for (const station of ALL_NEST_STATIONS) {
    const { stationX, stationZ, elevation } = station;
    basePadTransforms.push({
      position: [stationX, 0.002, stationZ],
    });

    const holeCount = elevation >= 0.05 ? 4 : 2;
    for (const sideSign of [-1, 1]) {
      const riserX = stationX + sideSign * (POCKET_WIDTH / 2 - 0.006);
      if (elevation >= 0.05) {
        tallRiserTransforms.push({
          position: [riserX, elevation / 2, stationZ],
          scale: [1, elevation / TALL_RISER_HEIGHT, 1],
        });
      } else {
        lowRiserTransforms.push({
          position: [riserX, elevation / 2, stationZ],
          scale: [1, elevation / LOW_RISER_BASE_HEIGHT, 1],
        });
      }

      for (let holeIndex = 0; holeIndex < holeCount; holeIndex += 1) {
        const ratio = (holeIndex + 1) / (holeCount + 1);
        const holeY = 0.006 + ratio * (elevation - 0.012);
        for (const offsetZ of [-0.024, 0.024]) {
          holeTransforms.push({
            position: [riserX, holeY, stationZ + offsetZ],
            rotation: [0, 0, Math.PI / 2],
          });
        }
      }

      sideRailTransforms.push({
        position: [
          stationX + sideSign * (POCKET_WIDTH / 2 - 0.0025),
          elevation + 0.005,
          stationZ,
        ],
      });
    }

    for (const endSign of [-1, 1]) {
      crossbarTransforms.push({
        position: [
          stationX,
          elevation - 0.003,
          stationZ + endSign * (POCKET_DEPTH / 2 - 0.006),
        ],
      });
    }

    for (const [cornerX, cornerZ] of NEST_CORNER_OFFSETS) {
      clampPostTransforms.push({
        position: [stationX + cornerX, elevation + 0.006, stationZ + cornerZ],
      });
    }
  }

  addInstancedBoxes(
    deckGroup,
    tracker,
    palette.recessShadow,
    {
      size: [POCKET_WIDTH, 0.004, POCKET_DEPTH],
      bevel: [0.001, 2],
      geometryKey: "sc9300:nest:base-pad",
      name: "sc9300-nest-base-pads",
      castShadow: false,
    },
    basePadTransforms,
  );

  addInstancedBoxes(
    deckGroup,
    tracker,
    palette.brushedAluminum,
    {
      size: [0.011, LOW_RISER_BASE_HEIGHT, POCKET_DEPTH - 0.004],
      bevel: [0.002, 2],
      geometryKey: "sc9300:nest:riser-low",
      name: "sc9300-nest-risers-low",
    },
    lowRiserTransforms,
  );

  addInstancedBoxes(
    deckGroup,
    tracker,
    palette.brushedAluminum,
    {
      size: [0.011, TALL_RISER_HEIGHT, POCKET_DEPTH - 0.004],
      bevel: [0.002, 2],
      geometryKey: "sc9300:nest:riser-tall",
      name: "sc9300-nest-risers-tall",
    },
    tallRiserTransforms,
  );

  addInstancedCylinders(
    deckGroup,
    tracker,
    palette.recessShadow,
    {
      radiusTop: 0.0032,
      radiusBottom: 0.0032,
      height: 0.0124,
      radialSegments: 10,
      geometryKey: "sc9300:nest:lightening-hole",
      name: "sc9300-nest-lightening-holes",
      castShadow: false,
    },
    holeTransforms,
  );

  addInstancedBoxes(
    deckGroup,
    tracker,
    palette.brushedAluminum,
    {
      size: [POCKET_WIDTH, 0.006, 0.012],
      bevel: [0.0015, 2],
      geometryKey: "sc9300:nest:crossbar",
      name: "sc9300-nest-crossbars",
    },
    crossbarTransforms,
  );

  addInstancedBoxes(
    deckGroup,
    tracker,
    palette.brushedAluminum,
    {
      size: [0.005, 0.011, POCKET_DEPTH],
      bevel: [0.0012, 2],
      geometryKey: "sc9300:nest:side-lip",
      name: "sc9300-nest-side-rails",
    },
    sideRailTransforms,
  );

  addInstancedCylinders(
    deckGroup,
    tracker,
    palette.machinedSteel,
    {
      radiusTop: 0.003,
      radiusBottom: 0.003,
      height: 0.014,
      radialSegments: 10,
      geometryKey: "sc9300:nest:clamp-post",
      name: "sc9300-nest-clamp-posts",
    },
    clampPostTransforms,
  );
}

function buildMatteBlackTipRack(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): Group {
  const rackAssembly = new Group();
  rackAssembly.name = "sc9300-black-tip-rack";

  const baseRack = buildSbsTipRack(
    tracker,
    palette,
    0x1e242e,
    palette.darkAnodized,
  );
  rackAssembly.add(baseRack);

  const collarRimGeometry = tracker.getSharedGeometry(
    "sc9300:tiprack:collar-rim",
    () => createRoundedBoxGeometry(0.1304, 0.005, 0.0882, 0.0014, 2),
  );
  rackAssembly.add(
    tracker.createMesh(collarRimGeometry, palette.charcoalHousing, {
      position: [0, 0.0505, 0],
    }),
  );

  return rackAssembly;
}

function buildDeepWellPlate(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  liquidHex: number,
  collarHeight: number,
): Group {
  const deepWellGroup = new Group();
  deepWellGroup.name = "sc9300-deep-well-plate";

  const lowerBodyGeometry = tracker.getSharedGeometry(
    `sc9300:deepwell:body:${collarHeight.toFixed(3)}`,
    () => createRoundedBoxGeometry(0.1274, collarHeight, 0.0852, 0.0024, 2),
  );
  deepWellGroup.add(
    tracker.createMesh(lowerBodyGeometry, palette.translucentPcr, {
      position: [0, collarHeight / 2, 0],
      castShadow: false,
    }),
  );

  const plate = buildPcrMicroplate(tracker, palette, { liquidHex });
  plate.position.set(0, collarHeight - 0.002, 0);
  deepWellGroup.add(plate);

  return deepWellGroup;
}

function buildAcrylicWasteChute(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
): Group {
  const chuteGroup = new Group();
  chuteGroup.name = "sc9300-acrylic-waste-chute";

  const chuteWidth = 0.136;
  const chuteHeight = 0.094;
  const chuteDepth = 0.094;
  const wallThickness = 0.004;

  const floorGeometry = tracker.trackGeometry(
    createRoundedBoxGeometry(chuteWidth, wallThickness, chuteDepth, 0.0012, 2),
  );
  chuteGroup.add(
    tracker.createMesh(floorGeometry, palette.polycarbonateShield, {
      position: [0, wallThickness / 2, 0],
      castShadow: false,
      receiveShadow: false,
    }),
  );

  addInstancedBoxes(
    chuteGroup,
    tracker,
    palette.polycarbonateShield,
    {
      size: [chuteWidth, chuteHeight, wallThickness],
      bevel: [0.0014, 2],
      castShadow: false,
      receiveShadow: false,
    },
    [
      { position: [0, chuteHeight / 2, chuteDepth / 2 - wallThickness / 2] },
      { position: [0, chuteHeight / 2, -chuteDepth / 2 + wallThickness / 2] },
    ],
  );

  addInstancedBoxes(
    chuteGroup,
    tracker,
    palette.polycarbonateShield,
    {
      size: [wallThickness, chuteHeight, chuteDepth - wallThickness * 2],
      bevel: [0.0014, 2],
      castShadow: false,
      receiveShadow: false,
    },
    [
      { position: [-chuteWidth / 2 + wallThickness / 2, chuteHeight / 2, 0] },
      { position: [chuteWidth / 2 - wallThickness / 2, chuteHeight / 2, 0] },
    ],
  );

  addInstancedBoxes(
    chuteGroup,
    tracker,
    palette.brushedAluminum,
    {
      size: [0.014, 0.016, 0.014],
      bevel: [0.002, 2],
    },
    [
      { position: [-chuteWidth / 2 + 0.007, 0.008, -chuteDepth / 2 + 0.007] },
      { position: [chuteWidth / 2 - 0.007, 0.008, -chuteDepth / 2 + 0.007] },
      { position: [-chuteWidth / 2 + 0.007, 0.008, chuteDepth / 2 - 0.007] },
      { position: [chuteWidth / 2 - 0.007, 0.008, chuteDepth / 2 - 0.007] },
    ],
  );

  return chuteGroup;
}

export function buildPrcxiDeckAssembly(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  deckSurfaceY: number,
): Group {
  const deckGroup = new Group();
  deckGroup.name = "sc9300-deck-stations";
  deckGroup.position.set(0, deckSurfaceY, 0);

  addInstancedCncNests(deckGroup, tracker, palette);

  for (const station of TIP_RACK_STATIONS) {
    const rack = buildMatteBlackTipRack(tracker, palette);
    rack.position.set(station.stationX, station.elevation, station.stationZ);
    deckGroup.add(rack);
  }

  for (const station of PLATE_STATIONS) {
    const plate = buildDeepWellPlate(
      tracker,
      palette,
      station.liquidHex,
      station.collarHeight,
    );
    plate.position.set(station.stationX, station.elevation, station.stationZ);
    deckGroup.add(plate);
  }

  const wasteChute = buildAcrylicWasteChute(tracker, palette);
  wasteChute.position.set(0.14, 0, 0.066);
  deckGroup.add(wasteChute);

  return deckGroup;
}
