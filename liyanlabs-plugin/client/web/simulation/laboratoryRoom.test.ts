import "../__fixtures__/assetIO";
import { expect, it } from "vitest";
import { workstationLayoutFor } from "../../shared/core/simulationWorkstation";
import { laboratoryRoomFor } from "./laboratoryRoom";

it.each([4, -4])(
  "encloses canonical anchors at Y=%s with walls and emitters above every worktop",
  (y) => {
    const entities = [
      {
        id: "elevated",
        kind: "probe" as const,
        position: [5.7, y, 2.2] as [number, number, number],
      },
    ];
    const canonical = workstationLayoutFor(entities),
      room = laboratoryRoomFor(entities);
    expect(room.islands).toEqual(canonical.islands);
    expect(room.floorY).toBe(canonical.floorY);
    expect(room.bounds).toEqual(canonical.bounds);
    expect(room.roomTopY).toBeGreaterThan(room.bounds.max[1]);
    expect(room.emitterY).toBeGreaterThan(room.bounds.max[1]);
    expect(room.ceilingY).toBeGreaterThan(room.emitterY);
    expect(room.floorY + room.wallHeight).toBeCloseTo(room.roomTopY);
    expect(room.daylightY).toBeGreaterThan(room.windowLight.target[1]);
    expect(room.windowLight.position[2]).toBeLessThan(room.bounds.min[2]);
  },
);
