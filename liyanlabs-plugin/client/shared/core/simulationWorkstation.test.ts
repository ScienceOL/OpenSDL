import { describe, expect, it } from "vitest";
import * as workstation from "./simulationWorkstation";

const layoutFor = workstation.workstationLayoutFor;
const route = workstation.AGV_ROUTE;
describe("workstation installation", () => {
  it("keeps four independent work surfaces and an open central corridor", () => {
    const islands = layoutFor([]).islands;
    expect(islands).toHaveLength(4);
    for (const island of islands)
      expect(
        Math.abs(island.center[0]) - island.size[0] / 2,
      ).toBeGreaterThanOrEqual(0.89);
  });
  it("provides footprint-clear travel and workcell stops", () => {
    expect(route.length).toBeGreaterThan(4);
    expect(route[2][0]).toBe(0);
    expect(route[2][1]).toBeCloseTo(-2.3);
    expect(route[4][0]).toBe(0);
    expect(route[4][1]).toBeCloseTo(1.1);
    for (let i = 1; i < route.length; i++) {
      const [ax, az] = route[i - 1],
        [bx, bz] = route[i];
      for (const island of layoutFor([]).islands) {
        const [x, , z] = island.center,
          [w, d] = island.size;
        // Exact slab intersection against the rectangle expanded by the AGV radius.
        let entry = 0,
          exit = 1;
        for (const [start, end, low, high] of [
          [ax, bx, x - w / 2 - 0.36, x + w / 2 + 0.36],
          [az, bz, z - d / 2 - 0.36, z + d / 2 + 0.36],
        ]) {
          if (start === end) {
            if (start < low || start > high) entry = Infinity;
          } else {
            const first = (low - start) / (end - start),
              second = (high - start) / (end - start);
            entry = Math.max(entry, Math.min(first, second));
            exit = Math.min(exit, Math.max(first, second));
          }
        }
        expect(entry > exit).toBe(true);
      }
    }
  });
  it("supports every outlier on bounded independent surfaces", () => {
    const entities = Array.from({ length: 64 }, (_, i) => ({
      id: `sim:${i}`,
      kind: "probe" as const,
      position: [10 + i * 2, 2, -4] as [number, number, number],
    }));
    const islands = layoutFor(entities).islands;
    expect(islands).toHaveLength(68);
    for (const entity of entities)
      expect(
        islands.some(
          (island) =>
            island.surfaceY === 2 && island.center[0] === entity.position[0],
        ),
      ).toBe(true);
  });
});

it("keeps generated instrument footprints distinct and clear of mounts, utilities and corridors", () => {
  const kinds = ["generic", "stirrer", "heater", "probe"] as const;
  const anchors = kinds.flatMap((kind) =>
    Array.from({ length: 64 }, (_, ordinal) =>
      workstation.generatedWorkstationAnchor(kind, ordinal),
    ),
  );
  for (let i = 0; i < anchors.length; i++) {
    const [x, y, z] = anchors[i];
    for (let j = i + 1; j < anchors.length; j++)
      expect(
        Math.abs(x - anchors[j][0]) >= 0.56 ||
          Math.abs(z - anchors[j][2]) >= 0.56,
      ).toBe(true);
    for (const mount of workstation.WORKSTATION_ARM_MOUNTS)
      expect(
        Math.hypot(x - mount.position[0], z - mount.position[2]),
      ).toBeGreaterThan(0.43);
    expect(Math.abs(x)).toBeGreaterThan(0.9);
    expect(y).toBe(0);
  }
  const islands = layoutFor([]).islands;
  for (const island of islands)
    for (let i = 0; i < 6; i++) {
      const kind = kinds[islands.indexOf(island)],
        [x, , z] = workstation.generatedWorkstationAnchor(kind, i);
      expect(Math.abs(z - (island.center[2] - 0.65))).toBeGreaterThan(0.39);
      expect(Math.abs(x - island.center[0]) + 0.28).toBeLessThanOrEqual(1.3);
      expect(Math.abs(z - island.center[2]) + 0.28).toBeLessThanOrEqual(0.9);
    }
});
it("rejects oversized frames and endpoint or derived Float32 overflow without truncation", () => {
  const entity = {
    id: "sim:outlier",
    kind: "probe" as const,
    position: [9, 2, -4] as [number, number, number],
  };
  expect(() =>
    layoutFor(
      Array.from({ length: 65 }, (_, i) => ({ ...entity, id: String(i) })),
    ),
  ).toThrow();
  expect(() =>
    layoutFor([{ ...entity, position: [Number.MAX_VALUE, 0, 0] }]),
  ).toThrow();
  expect(() =>
    layoutFor([
      { ...entity, position: [-3e38, 0, 0] },
      { ...entity, id: "right", position: [3e38, 0, 0] },
    ]),
  ).toThrow();
  expect(layoutFor([entity]).islands.at(-1)?.surfaceY).toBe(2);
  expect(layoutFor([]).islands).toHaveLength(4);
});

it("pauses a blocked route or changed floor while preserving exact supplied supports", async () => {
  const { workstationPreviewEligible } =
    await import("./simulationWorkstation");
  const supplied = [
    {
      id: "sim:block",
      kind: "probe" as const,
      position: [0, 0, -2.3] as [number, number, number],
    },
  ];
  expect(workstationPreviewEligible(supplied)).toBe(false);
  expect(layoutFor(supplied).islands.at(-1)?.center).toEqual([0, 0, -2.3]);
  expect(
    workstationPreviewEligible([{ ...supplied[0], position: [9, -1, 9] }]),
  ).toBe(false);
  expect(
    workstationPreviewEligible([{ ...supplied[0], position: [9, 2, 9] }]),
  ).toBe(true);
  expect(workstationPreviewEligible([])).toBe(true);
});

it("disables invalid-layout preview while retaining canonical validation errors", () => {
  const entity = {
    id: "sim:one",
    kind: "heater" as const,
    position: [0, 0, 0] as [number, number, number],
  };
  const invalidScenes = [
    Array.from({ length: 65 }, (_, i) => ({ ...entity, id: `sim:${i}` })),
    [
      {
        ...entity,
        position: [Number.MAX_VALUE, 0, 0] as [number, number, number],
      },
    ],
    [
      { ...entity, position: [-3e38, 0, 0] as [number, number, number] },
      {
        ...entity,
        id: "sim:two",
        position: [3e38, 0, 0] as [number, number, number],
      },
    ],
  ];
  for (const entities of invalidScenes) {
    expect(workstation.workstationPreviewEligible(entities)).toBe(false);
    expect(() => layoutFor(entities)).toThrow();
  }
});

it("propagates unexpected layout failures through eligibility", () => {
  const unexpected = new Error("Unexpected position access failure");
  const entity = {
    id: "sim:one",
    kind: "heater" as const,
    get position(): [number, number, number] {
      throw unexpected;
    },
  };
  expect(() => workstation.workstationPreviewEligible([entity])).toThrow(
    unexpected,
  );
});
