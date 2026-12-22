import { expect, it } from "vitest";
import { laboratorySceneFor } from "./laboratoryScene";
import { AGV_ROUTE, generatedWorkstationAnchor } from "./simulationWorkstation";

it("keeps the approved four-island anchors and unobstructed route", () => {
  const room = laboratorySceneFor([]);
  expect(room.islands.map((island) => island.center)).toEqual([
    [-2.2, 0, -1.7],
    [2.2, 0, -1.7],
    [-2.2, 0, 1.7],
    [2.2, 0, 1.7],
  ]);
  expect(room.bounds).toEqual({ min: [-4.5, -1.4, -4.4], max: [4.5, 3, 3.8] });
  expect(
    generatedWorkstationAnchor("probe", 0).map((v) => Number(v.toFixed(2))),
  ).toEqual([1.45, 0, 1.6]);
  expect(AGV_ROUTE.map(([x, z]) => [x, Number(z.toFixed(2))])).toEqual([
    [-2.2, -3.3],
    [0, -3.3],
    [0, -2.3],
    [0, 0],
    [0, 1.1],
    [0, 0],
    [0, -2.3],
    [0, -3.3],
    [-2.2, -3.3],
  ]);
});

it("pairs six ceiling fixtures with emitters immediately below their diffusers", () => {
  const room = laboratorySceneFor([]);
  expect(room.luminaires).toHaveLength(6);
  expect(
    room.luminaires.map(({ position }) =>
      position.map((v) => Number(v.toFixed(2))),
    ),
  ).toEqual([
    [-3, 3.26, -2.35],
    [0, 3.26, -2.35],
    [3, 3.26, -2.35],
    [-3, 3.26, 1.75],
    [0, 3.26, 1.75],
    [3, 3.26, 1.75],
  ]);
  for (const { position, fixturePosition } of room.luminaires) {
    expect(fixturePosition[0]).toBe(position[0]);
    expect(fixturePosition[2]).toBe(position[2]);
    expect(fixturePosition[1] - position[1]).toBeCloseTo(0.04);
  }
});

it.each([4, -4])(
  "keeps light clearance and work-surface targets in a widened room at Y=%s",
  (y) => {
    const room = laboratorySceneFor([
      { id: "raised", kind: "probe", position: [12, y, 6] },
    ]);
    expect(room.bounds.max[0]).toBe(13.35);
    expect(room.bounds.max[2]).toBe(7.35);
    for (const { position, target } of room.luminaires) {
      expect(position[1] - room.bounds.max[1]).toBeGreaterThan(0.2);
      expect(
        room.islands.some(
          (island) =>
            target[1] === island.surfaceY &&
            Math.abs(target[0] - island.center[0]) <=
              island.size[0] / 2 + 1e-9 &&
            Math.abs(target[2] - island.center[2]) <= island.size[1] / 2 + 1e-9,
        ),
      ).toBe(true);
    }
  },
);

it("sends daylight from outside the rear opening through its center", () => {
  const { windowLight, windowOpening } = laboratorySceneFor([]);
  expect(windowLight.position[2]).toBeLessThan(-4.4);
  const t =
    (windowOpening.center[2] - windowLight.position[2]) /
    (windowLight.target[2] - windowLight.position[2]);
  const crossing = windowLight.position.map(
    (value, axis) => value + t * (windowLight.target[axis] - value),
  );
  expect(crossing[0]).toBeCloseTo(0);
  expect(crossing[1]).toBeCloseTo(1.6705);
  expect(windowOpening.width).toBeCloseTo(6.4);
  expect(windowOpening.height).toBeCloseTo(2.4465556);
});

it("uses populated atlases only for the exact canonical architecture", () => {
  expect(laboratorySceneFor([]).staticLighting).toBe("baked");
  expect(
    laboratorySceneFor([
      { id: "inside", kind: "probe", position: [1.45, 0, 1.6] },
    ]).staticLighting,
  ).toBe("baked");
  for (const position of [
    [12, 0, 6],
    [1.45, 4, 1.6],
    [1.45, -4, 1.6],
  ] as [number, number, number][])
    expect(
      laboratorySceneFor([{ id: "changed", kind: "probe", position }])
        .staticLighting,
    ).toBe("realtime");
});
