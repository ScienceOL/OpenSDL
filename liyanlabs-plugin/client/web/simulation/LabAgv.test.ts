import "../__fixtures__/assetIO";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Box3, Mesh, Vector3 } from "three";
import { authoredLaboratoryKit } from "../__fixtures__/authoredLaboratoryKit";
import { createLabAgvModel } from "./labAgvModel";
import type { LaboratoryKit } from "./laboratoryKitResources";
import {
  AGV_DECK_HEIGHT,
  AGV_HANDOFF_LIFT,
} from "../../shared/core/simulationWorkstationPreview";
let kit: LaboratoryKit;
beforeEach(async () => {
  kit = await authoredLaboratoryKit();
});
afterEach(() => {
  vi.restoreAllMocks();
  kit.dispose();
});
it("preserves the actual lift-deck world height, continuous columns and route-clearance envelope", () => {
  const model = createLabAgvModel(kit);
  for (const lift of [0, 0.58, AGV_HANDOFF_LIFT]) {
    model.setDeckLift(lift);
    model.body.updateMatrixWorld(true);
    expect(model.deck.position.y).toBeCloseTo(AGV_DECK_HEIGHT + lift);
    const bounds = new Box3().setFromObject(model.body);
    expect(
      Math.hypot(
        Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x)),
        Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z)),
      ),
    ).toBeLessThanOrEqual(0.36);
    const columns = new Box3().setFromObject(
      model.body.getObjectByName("agv_columns")!,
    );
    expect(columns.min.y).toBeCloseTo(0.29);
    expect(columns.max.y).toBeCloseTo(model.deck.position.y);
    const deckBounds = new Box3().setFromObject(model.deck);
    expect(deckBounds.min.y).toBeCloseTo(model.deck.position.y);
    expect(deckBounds.max.y).toBeCloseTo(model.deck.position.y + 0.036);
  }
  expect(
    new Box3().setFromObject(model.body).getSize(new Vector3()).x,
  ).toBeCloseTo(0.5);
  model.dispose();
});
it("clones authored parts without disposing their shared GPU data", () => {
  const source = kit
    .clonePart("agv_body")
    .getObjectByProperty("isMesh", true) as Mesh;
  const geometry = vi.spyOn(source.geometry, "dispose");
  const material = vi.spyOn(
    Array.isArray(source.material) ? source.material[0] : source.material,
    "dispose",
  );
  const model = createLabAgvModel(kit);
  const first = model.body.getObjectByProperty("isMesh", true) as Mesh;
  expect(first.geometry).toBe(source.geometry);
  expect(first.material).toBe(source.material);
  model.dispose();
  model.dispose();
  expect(geometry).not.toHaveBeenCalled();
  expect(material).not.toHaveBeenCalled();
});
