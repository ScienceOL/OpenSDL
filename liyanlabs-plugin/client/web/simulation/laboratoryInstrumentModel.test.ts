import "../__fixtures__/assetIO";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { Box3, Mesh, Vector3 } from "three";
import { authoredLaboratoryKit } from "../__fixtures__/authoredLaboratoryKit";
import { createLaboratoryInstrumentModel } from "./laboratoryInstrumentModel";
import type { LaboratoryKit } from "./laboratoryKitResources";
import type { SimulationDisplayEntity } from "../../shared/core/simulationSceneDisplay";
let kit: LaboratoryKit;
const entity: SimulationDisplayEntity = {
  id: "stir",
  label: "Stirrer",
  kind: "stirrer",
  position: [0, 0, 0],
  rotation: [0, 0, 0] as [number, number, number],
  parent: null,
  online: true,
  running: true,
  speed: 240,
  temperature: 72,
  targetTemperature: 80,
  valveOpen: true,
};
const paint = {
  fillRect: vi.fn(),
  fillText: vi.fn(),
  fillStyle: "",
  font: "",
  textAlign: "",
};
beforeEach(async () => {
  kit = await authoredLaboratoryKit();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    paint as unknown as CanvasRenderingContext2D,
  );
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  kit.dispose();
});
it.each([
  ["stirrer", "stirring_bar"],
  ["valve", "valve_handle"],
] as const)(
  "fails closed before allocating a display when %s lacks its motion target",
  (kind, target) => {
    const original = kit.clonePart.bind(kit);
    vi.spyOn(kit, "clonePart").mockImplementation((part) => {
      const root = original(part);
      root.getObjectByName(target)?.removeFromParent();
      return root;
    });
    expect(() => createLaboratoryInstrumentModel(kit, kind)).toThrow(target);
    expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();
  },
);
it("owns a readable physical display per clone and releases only its own texture, material and plane", () => {
  const a = createLaboratoryInstrumentModel(kit, "stirrer"),
    b = createLaboratoryInstrumentModel(kit, "stirrer");
  const source = kit
    .clonePart("instrument_stirrer")
    .getObjectByName("display_surface") as Mesh;
  const sourceGeometry = vi.spyOn(source.geometry, "dispose");
  const sharedMaterial = vi.spyOn(
    Array.isArray(source.material) ? source.material[0] : source.material,
    "dispose",
  );
  expect(a.display.texture).not.toBe(b.display.texture);
  const texture = vi.spyOn(a.display.texture, "dispose"),
    material = vi.spyOn(a.display.mesh.material, "dispose"),
    geometry = vi.spyOn(a.display.mesh.geometry, "dispose");
  a.update(entity, true);
  expect(paint.fillText).toHaveBeenCalledWith(
    "240",
    expect.any(Number),
    expect.any(Number),
  );
  a.update(entity, false);
  expect(paint.fillText).toHaveBeenCalledWith(
    "—",
    expect.any(Number),
    expect.any(Number),
  );
  const bounds = new Box3().setFromObject(a.root);
  expect(bounds.getSize(new Vector3()).x).toBeLessThan(0.56);
  expect(bounds.min.y).toBeCloseTo(0);
  const slot = new Box3().setFromObject(source);
  const screen = new Box3().setFromObject(a.display.mesh);
  expect(screen.getCenter(new Vector3()).x).toBeCloseTo(
    slot.getCenter(new Vector3()).x,
  );
  expect(screen.max.z).toBeGreaterThan(slot.max.z);
  a.dispose();
  a.dispose();
  expect(texture).toHaveBeenCalledOnce();
  expect(material).toHaveBeenCalledOnce();
  expect(geometry).toHaveBeenCalledOnce();
  expect(sourceGeometry).not.toHaveBeenCalled();
  expect(sharedMaterial).not.toHaveBeenCalled();
  b.dispose();
});
it("uses distinct true, false and unavailable valve poses without mutating another clone", () => {
  const a = createLaboratoryInstrumentModel(kit, "valve"),
    b = createLaboratoryInstrumentModel(kit, "valve");
  const handle = a.root.getObjectByName("valve_handle")!;
  const original = b.root.getObjectByName("valve_handle")!.quaternion.clone();
  a.update({ ...entity, kind: "valve", valveOpen: true }, true);
  const open = handle.quaternion.clone();
  a.update({ ...entity, kind: "valve", valveOpen: false }, true);
  const closed = handle.quaternion.clone();
  a.update({ ...entity, kind: "valve", valveOpen: true }, false);
  const unavailable = handle.quaternion.clone();
  expect(open.angleTo(closed)).toBeCloseTo(Math.PI / 2);
  expect(open.angleTo(unavailable)).toBeCloseTo(Math.PI / 4);
  expect(closed.angleTo(unavailable)).toBeCloseTo(Math.PI / 4);
  expect(
    b.root.getObjectByName("valve_handle")!.quaternion.equals(original),
  ).toBe(true);
  a.update({ ...entity, kind: "valve", valveOpen: null }, true);
  expect(handle.quaternion.angleTo(unavailable)).toBeCloseTo(0);
  a.dispose();
  b.dispose();
});
it("moves the actual stirring node only with available online running telemetry and a bounded delta", () => {
  const a = createLaboratoryInstrumentModel(kit, "stirrer");
  const bar = a.root.getObjectByName("stirring_bar")!;
  const start = bar.quaternion.clone();
  a.step(10, entity, true, false);
  expect(bar.quaternion.angleTo(start)).toBeCloseTo(0.1);
  const moving = bar.quaternion.clone();
  for (const [sample, available, reduced] of [
    [entity, false, false],
    [entity, true, true],
    [{ ...entity, online: false }, true, false],
    [{ ...entity, running: false }, true, false],
    [{ ...entity, speed: null }, true, false],
  ] as const)
    a.step(1, sample, available, reduced);
  expect(bar.quaternion.equals(moving)).toBe(true);
  a.dispose();
});
