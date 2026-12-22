import recipe from "./laboratoryScene.json";
import {
  assertWorkstationRenderable,
  workstationLayoutFor,
  type WorkstationIsland,
  type LaboratoryRoom,
} from "./simulationWorkstation";

export const laboratorySceneRecipe = recipe;
type Position = [number, number, number];

/** The nearest point on an actual worktop, including independent auxiliary supports. */
function worktopTarget(
  position: Position,
  islands: WorkstationIsland[],
): Position {
  const candidates = islands.map(
    (island): Position => [
      Math.max(
        island.center[0] - island.size[0] / 2,
        Math.min(position[0], island.center[0] + island.size[0] / 2),
      ),
      island.surfaceY,
      Math.max(
        island.center[2] - island.size[1] / 2,
        Math.min(position[2], island.center[2] + island.size[1] / 2),
      ),
    ],
  );
  return candidates.reduce((nearest, candidate) =>
    Math.hypot(position[0] - candidate[0], position[2] - candidate[2]) <
    Math.hypot(position[0] - nearest[0], position[2] - nearest[2])
      ? candidate
      : nearest,
  );
}

/** Shared Y-up metre placements for runtime and the Python scene producer. */
export function laboratorySceneFor(
  entities: Parameters<typeof workstationLayoutFor>[0],
  room: LaboratoryRoom = "general",
) {
  const layout = workstationLayoutFor(entities, room);
  const { architecture, lighting } = recipe;
  const { min, max } = layout.bounds;
  const width = max[0] - min[0],
    depth = max[2] - min[2];
  const centerX = (min[0] + max[0]) / 2,
    centerZ = (min[2] + max[2]) / 2;
  const roomTopY = Math.max(
    layout.floorY + architecture.wallHeight,
    max[1] + architecture.overheadClearance,
  );
  const wallHeight = roomTopY - layout.floorY;
  const ceilingY = roomTopY - architecture.fixtureDrop;
  const emitterY = roomTopY - architecture.emitterDrop;
  const luminaires = architecture.ceiling.zFractions.flatMap((zFraction) =>
    architecture.ceiling.xFractions.map((xFraction) => {
      const position: Position = [
        centerX + xFraction * width,
        emitterY,
        centerZ + zFraction * depth,
      ];
      return {
        position,
        fixturePosition: [position[0], ceilingY, position[2]] as Position,
        target: worktopTarget(position, layout.islands),
      };
    }),
  );
  const windowOpening = {
    center: [
      centerX,
      layout.floorY +
        (architecture.window.centerHeight * wallHeight) /
          architecture.wallHeight,
      min[2],
    ] as Position,
    width:
      (architecture.window.width * width) /
      (architecture.bounds.max[0] - architecture.bounds.min[0]),
    height: (architecture.window.height * wallHeight) / architecture.wallHeight,
  };
  const target: Position = [
    centerX,
    layout.floorY + lighting.window.targetHeightAboveFloor,
    centerZ,
  ];
  const extension =
    lighting.window.outsideDepth / (target[2] - windowOpening.center[2]);
  const position = windowOpening.center.map(
    (value, axis) => value + (value - target[axis]) * extension,
  ) as Position;
  assertWorkstationRenderable([
    roomTopY,
    wallHeight,
    ceilingY,
    emitterY,
    ...position,
    ...luminaires.flatMap((luminaire) => [
      ...luminaire.position,
      ...luminaire.target,
    ]),
  ]);
  const canonical =
    layout.floorY === architecture.floorY &&
    roomTopY ===
      Math.max(
        architecture.floorY + architecture.wallHeight,
        architecture.bounds.max[1] + architecture.overheadClearance,
      ) &&
    [0, 2].every(
      (axis) =>
        min[axis] === architecture.bounds.min[axis] &&
        max[axis] === architecture.bounds.max[axis],
    ) &&
    layout.islands.length === architecture.islands.length &&
    layout.islands.every((island, index) => {
      const original = architecture.islands[index];
      return (
        island.id === original.id &&
        island.surfaceY === original.surfaceY &&
        island.center.every((value, axis) => value === original.center[axis]) &&
        island.size.every((value, axis) => value === original.size[axis])
      );
    });
  return {
    ...layout,
    staticLighting: canonical ? ("baked" as const) : ("realtime" as const),
    roomTopY,
    wallHeight,
    ceilingY,
    emitterY,
    daylightY: position[1],
    luminaires,
    windowOpening,
    windowLight: { position, target },
  };
}
