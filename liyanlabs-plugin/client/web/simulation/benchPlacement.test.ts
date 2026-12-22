import { starterRoom } from "../../shared/core/environmentAsset";
import { benchesFor } from "../../shared/core/simulationWorkstation";
const general = { ...starterRoom.layout, benches: [...benchesFor("general")] };
const analysis = { ...general, benches: general.benches.slice(2) };
import { expect, it } from "vitest";
import { BenchPointer, benchPlacement } from "./benchPlacement";
import { PerspectiveCamera, Vector3 } from "three";
import { addSceneInstrument } from "../../shared/hooks/useSimulationEnvironment";

it("accepts a floor drop beside a full bench and rejects overlapping saved instruments", () => {
  const room = starterRoom.layout;
  const add = (
    saved: NonNullable<ReturnType<typeof addSceneInstrument>>[],
    position?: [number, number, number],
  ) => addSceneInstrument("lab/scale@digest", "1", saved, room, position);
  const bench = add([])!;
  expect(add([bench])).toBeNull();
  const floor = add([bench], [1, room.floorY, 1])!;
  expect(floor.position).toEqual([1, room.floorY, 1]);
  expect(add([bench, floor], [1.1, room.floorY, 1.2])).toBeNull();
});

it("snaps the instrument inside the rim and aligns with a neighbouring instrument", () => {
  const position = benchPlacement(general, -3.5, -1.28, [[-2.2, 0, -1.3]]);
  expect(position?.[0]).toBeCloseTo(-3.22);
  expect(position?.[2]).toBe(-1.3);
  expect(benchPlacement(general, -2.84, -1.22, [])).toEqual([-2.84, 0, -1.22]);
});
it("uses only the worktops included in the chosen laboratory", () => {
  expect(benchPlacement(analysis, -2.2, -1.7, [])).toBeNull();
  expect(benchPlacement(analysis, 2.24, 1.71, [])).toEqual([2.2, 0, 1.7]);
  expect(benchPlacement(general, 0, 0, [])).toBeNull();
});

it("places the preview under the finger on a raised worktop from an oblique camera", () => {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 360, 640);
  const camera = new PerspectiveCamera(45, 360 / 640, 0.01, 100);
  camera.position.set(3, 3, 5);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  const target = new Vector3(0, 1.4, 0);
  const ndc = target.clone().project(camera);
  const room = {
    ...general,
    benches: [{ ...starterRoom.layout.benches[0], surfaceY: target.y }],
  };
  const pointer = new BenchPointer(canvas, camera);
  expect(
    pointer.placement(
      { clientX: 180 * (ndc.x + 1), clientY: 320 * (1 - ndc.y) },
      room,
      [],
    ),
  ).toEqual(target.toArray());
});
