import { URL as FileURL } from "node:url";
import "../__fixtures__/assetIO";
import { readFileSync } from "node:fs";
import { act, useEffect, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Box3, Group, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createUr5eRig, type Ur5eRig } from "./ur5eRig";
import { createLabAgvModel, type LabAgvModel } from "./labAgvModel";
import { authoredLaboratoryKit } from "../__fixtures__/authoredLaboratoryKit";
import type { LaboratoryKit } from "./laboratoryKitResources";
import { WorkstationActors } from "./WorkstationActors";
import {
  AGV_DECK_HEIGHT,
  createWorkstationPreviewFrame,
  writeWorkstationPreview,
} from "../../shared/core/simulationWorkstationPreview";
import { WORKSTATION_ARM_MOUNTS } from "../../shared/core/simulationWorkstation";
const io = vi.hoisted(() => ({
  tick: null as null | ((_state: unknown, delta: number) => void),
  model: null as LabAgvModel | null,
  source: null as Group | null,
  kit: null as LaboratoryKit | null,
  rigs: [] as Ur5eRig[],
}));
vi.mock("@react-three/fiber", () => ({
  extend: () => {},
  useFrame: (tick: typeof io.tick) => {
    io.tick = tick;
  },
}));
// GPU/loader are the IO boundaries; pose application runs against real Three objects and the actual GLB rig.
vi.mock("./LabAgv", () => ({
  LabAgv: ({ actorRef }: { actorRef: RefObject<LabAgvModel | null> }) => {
    useEffect(() => {
      const model = createLabAgvModel(io.kit!);
      io.model = model;
      actorRef.current = model;
      return () => {
        actorRef.current = null;
        model.dispose();
      };
    }, [actorRef]);
    return null;
  },
}));
vi.mock("./UrRobotArm", () => ({
  UrRobotArm: ({
    rigRef,
    position,
    yaw,
  }: {
    rigRef: RefObject<Ur5eRig | null>;
    position: [number, number, number];
    yaw: number;
  }) => {
    useEffect(() => {
      const rig = createUr5eRig(io.source!);
      const mount = new Group();
      mount.position.set(...position);
      mount.rotation.y = yaw;
      mount.add(rig.scene);
      io.rigs.push(rig);
      rigRef.current = rig;
      return () => {
        rigRef.current = null;
        rig.dispose();
      };
    }, [rigRef, position, yaw]);
    return null;
  },
}));
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  const bytes = readFileSync(
    new FileURL("../../assets/laboratory/ur5e/ur5e.glb", import.meta.url),
  );
  const data = new ArrayBuffer(bytes.length);
  new Uint8Array(data).set(bytes);
  io.source = (await new GLTFLoader().parseAsync(data, "")).scene;
  io.kit = await authoredLaboratoryKit();
  io.rigs = [];
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
  io.kit?.dispose();
});
async function render(
  playing = true,
  reducedMotion = false,
  key = "owner-a",
  entities: Parameters<typeof WorkstationActors>[0]["entities"] = [],
) {
  await act(() =>
    root.render(
      <WorkstationActors
        key={key}
        entities={entities}
        previewPlaying={playing}
        reducedMotion={reducedMotion}
      />,
    ),
  );
}
function tick(delta = 0.1) {
  io.tick!(null, delta);
}
it("updates real vehicle and independent arms from one clock, freezes every gate and resets owner elapsed", async () => {
  await render(false);
  tick();
  const start = io.model!.body.position.clone();
  await render();
  tick();
  for (let i = 0; i < 70; i++) tick();
  expect(io.model!.body.position.distanceTo(start)).toBeGreaterThan(0.1);
  const paused = io.model!.body.position.clone();
  await render(false);
  tick(50);
  expect(io.model!.body.position.distanceTo(paused)).toBe(0);
  await render();
  tick(50);
  expect(io.model!.body.position.distanceTo(paused)).toBe(0);
  tick();
  expect(io.model!.body.position.distanceTo(paused)).toBeGreaterThan(0);
  const reduced = io.model!.body.position.clone();
  await render(true, true);
  tick(50);
  expect(io.model!.body.position.distanceTo(reduced)).toBe(0);
  await render();
  tick(50);
  expect(io.model!.body.position.distanceTo(reduced)).toBe(0);
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  tick(50);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  tick(50);
  expect(io.model!.body.position.distanceTo(reduced)).toBe(0);
  await render(false, false, "owner-b");
  tick(50);
  expect(io.model!.body.position.distanceTo(start)).toBe(0);
  expect(io.rigs[2].joints[1]).not.toBe(io.rigs[3].joints[1]);
});
it("reaches the lifted tray at both actual source-derived handoff stops with a downward tool", async () => {
  const frame = createWorkstationPreviewFrame();
  for (const [index, seconds] of [
    [0, 17.7],
    [1, 35.2],
  ] as const) {
    writeWorkstationPreview(seconds, frame);
    const rig = createUr5eRig(io.source!);
    const mount = new Group();
    mount.position.set(...WORKSTATION_ARM_MOUNTS[index].position);
    mount.rotation.y = WORKSTATION_ARM_MOUNTS[index].yaw;
    mount.add(rig.scene);
    mount.updateMatrixWorld(true);
    rig.setJoints(frame.arms[index]);
    expect(frame.phase).toBe("handoff");
    const tool = rig.toolPosition(),
      expectedX = index === 0 ? 0.25 : -0.25;
    expect(
      tool.distanceTo(new Vector3(expectedX, 0.14, index === 0 ? -2.3 : 1.1)),
    ).toBeLessThan(0.00001);
    const down = new Vector3(0, 0, 1).transformDirection(rig.tool.matrixWorld);
    expect(down.distanceTo(new Vector3(0, -1, 0))).toBeLessThan(0.00001);
    const trayY = frame.agv.position[1] + AGV_DECK_HEIGHT + frame.deckLift;
    expect(tool.y - trayY).toBeCloseTo(0.06, 4);
    expect(Math.abs(tool.x - frame.agv.position[0]) + 0.02).toBeLessThan(
      0.27 + 0.00001,
    );
    expect(Math.abs(tool.z - frame.agv.position[2])).toBeLessThan(0.00001);
    expect(frame.deckLift).toBeCloseTo(0.68);
    rig.dispose();
  }
});

it("keeps the stopped vehicle on an explicitly lowered floor rather than floating on the planned route", async () => {
  const entities = [
    {
      id: "sim:low",
      label: "Low instrument",
      kind: "probe" as const,
      position: [9, -1, 9] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      parent: null,
      online: false,
      running: false,
      temperature: null,
      targetTemperature: null,
      speed: null,
      valveOpen: null,
      transition: null,
      conditions: [],
      modelState: null,
      asset: null,
    },
  ];
  await render(true, false, "owner-a", entities);
  tick(100);
  tick(100);
  expect(io.model!.body.position.y).toBeCloseTo(-1.94);
  expect(io.model!.body.position.x).toBeCloseTo(-2.2);
});

it("applies one handoff sample to the actual lifted tray, continuous mast and first arm together", async () => {
  await render(false);
  tick();
  await render();
  tick();
  for (let i = 0; i < 170; i++) tick();
  const vehicle = io.model!;
  vehicle.body.updateMatrixWorld(true);
  expect(vehicle.body.position.x).toBeCloseTo(0);
  expect(vehicle.body.position.z).toBeCloseTo(-2.3);
  expect(vehicle.deck.getWorldPosition(new Vector3()).y).toBeCloseTo(0.08);
  const mast = new Box3().setFromObject(
    vehicle.body.getObjectByName("agv_columns")!,
  );
  expect(mast.max.y).toBeCloseTo(0.08);
  expect(
    io.rigs[0].toolPosition().distanceTo(new Vector3(0.25, 0.14, -2.3)),
  ).toBeLessThan(0.00001);
  expect(
    io.rigs[1].toolPosition().distanceTo(new Vector3(-0.25, 0.14, 1.1)),
  ).toBeGreaterThan(0.2);
});
