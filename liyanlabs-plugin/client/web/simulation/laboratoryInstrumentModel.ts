import { Quaternion, Vector3 } from "three";
import type { SimulationDisplayEntity } from "../../shared/core/simulationSceneDisplay";
import type { LaboratoryKit } from "./laboratoryKitResources";
import { createInstrumentDisplay } from "./InstrumentDisplay";
import { stirAngularSpeed } from "./simulationGeometry";
const vertical = new Vector3(0, 1, 0);
/** Instance nodes are mutable; kit GPU resources remain owned by the scene boundary. */
export function createLaboratoryInstrumentModel(
  kit: LaboratoryKit,
  kind: SimulationDisplayEntity["kind"],
) {
  const root = kit.clonePart(`instrument_${kind}`);
  const slot = root.getObjectByName("display_surface");
  if (!slot) throw new Error(`Missing ${kind} display surface`);
  const bar = root.getObjectByName("stirring_bar"),
    handle = root.getObjectByName("valve_handle");
  if (kind === "stirrer" && !bar) throw new Error("Missing stirring_bar");
  if (kind === "valve" && !handle) throw new Error("Missing valve_handle");
  const display = createInstrumentDisplay(slot);
  root.add(display.mesh);
  const handleRest = handle?.quaternion.clone(),
    turn = new Quaternion();
  const measurement =
    kind === "stirrer"
      ? "speed"
      : kind === "heater" || kind === "probe"
        ? "temperature"
        : null;
  const unit =
    measurement === "speed" ? "rpm" : measurement === "temperature" ? "°C" : "";
  return {
    root,
    display,
    update(entity: SimulationDisplayEntity, available: boolean) {
      const online = available && entity.online;
      display.update(
        online && measurement ? entity[measurement] : null,
        unit,
        online,
      );
      if (handle && handleRest) {
        const open = online ? entity.valveOpen : null;
        const angle =
          open === true ? 0 : open === false ? Math.PI / 2 : Math.PI / 4;
        handle.quaternion
          .copy(turn.setFromAxisAngle(vertical, angle))
          .multiply(handleRest);
      }
    },
    step(
      delta: number,
      entity: SimulationDisplayEntity,
      available: boolean,
      reducedMotion: boolean,
    ) {
      const speed = stirAngularSpeed(entity, available, reducedMotion);
      if (bar && speed > 0)
        bar.rotateOnWorldAxis(vertical, Math.min(delta, 0.05) * speed);
    },
    dispose() {
      root.removeFromParent();
      display.dispose();
    },
  };
}
