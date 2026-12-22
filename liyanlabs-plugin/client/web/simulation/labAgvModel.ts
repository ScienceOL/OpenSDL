import { AGV_DECK_HEIGHT } from "../../shared/core/simulationWorkstationPreview";
import type { LaboratoryKit } from "./laboratoryKitResources";
/** Clones own transforms; the scene kit alone owns the authored GPU resources. */
export function createLabAgvModel(kit: LaboratoryKit) {
  const body = kit.clonePart("agv_body"),
    deck = kit.clonePart("agv_deck"),
    columns = kit.clonePart("agv_columns");
  body.name = "logistics-agv";
  deck.name = "lifted-sample-deck";
  columns.name = "agv_columns";
  columns.position.y = 0.29;
  body.add(deck, columns);
  const setDeckLift = (lift: number) => {
    deck.position.y = AGV_DECK_HEIGHT + lift;
    columns.scale.y = deck.position.y - columns.position.y;
  };
  setDeckLift(0);
  return {
    body,
    deck,
    setDeckLift,
    dispose() {
      body.removeFromParent();
    },
  };
}
export type LabAgvModel = ReturnType<typeof createLabAgvModel>;
