import type { OsdlDevice, OsdlDeviceAction } from "../contract";
import { actionForm } from "./actionParameters";
import { isSimulationAssetAction } from "./osdlSimulation";

const groups = {
  readouts: {
    readStatus: ["status", "query_status", "get_status"],
    readPosition: ["position", "query_position", "get_position"],
    readTelemetry: ["telemetry"],
  },
  motion: {
    absoluteMove: ["move_absolute", "move"],
    jog: ["jog"],
    stop: ["stop"],
  },
  liquid: { aspirate: ["aspirate"], dispense: ["dispense"] },
  tips: {
    readTip: ["query_tip"],
    pickUpTips: ["pick_up_tips"],
    ejectTip: ["set_back_tips", "eject_tip"],
  },
};

const emptyObjectKeywords = new Set([
  "type",
  "properties",
  "additionalProperties",
  "required",
  "$schema",
  "title",
  "description",
]);

interface PipettingControl {
  label: string;
  action: OsdlDeviceAction;
  compact: boolean;
}

export interface PipettingControlGroup {
  label: string;
  controls: PipettingControl[];
}

export function laboratoryActionLayout(device: OsdlDevice) {
  const actions = device.actions.filter(
    (action) => !isSimulationAssetAction(action.name),
  );
  const type = device.device_type.toLowerCase();
  const role = device.role?.toLowerCase();
  const sc9300 = type === "prcxi.sc9300";
  const pipetting =
    sc9300 ||
    type.startsWith("pipette.") ||
    type === "pipetting_station" ||
    role === "pipette" ||
    role === "pipetting_station";
  if (!pipetting || type.startsWith("simulation."))
    return { primary: [], additional: actions };

  const byName = new Map(actions.map((action) => [action.name, action]));
  const promoted = new Set<string>();
  const primary: PipettingControlGroup[] = [];
  for (const [group, definitions] of Object.entries(groups)) {
    const controls: PipettingControl[] = [];
    for (const [label, names] of Object.entries(definitions)) {
      // The SC9300's bare `move` is documented as absolute. Other devices
      // must declare the explicit operation before we label it that way.
      const name = names.find(
        (name) => (name !== "move" || sc9300) && byName.has(name),
      );
      const action = name && byName.get(name);
      if (!action) continue;
      const compact =
        (group === "readouts" || label === "stop" || label === "readTip") &&
        takesNoParameters(action);
      controls.push({ label, action, compact });
      promoted.add(action.name);
    }
    if (controls.length) primary.push({ label: group, controls });
  }
  return {
    primary,
    additional: actions.filter((action) => !promoted.has(action.name)),
  };
}

function takesNoParameters(action: OsdlDeviceAction) {
  const schema = action.params_schema;
  if (schema == null) return true;
  if (
    typeof schema !== "object" ||
    Object.keys(schema).some((key) => !emptyObjectKeywords.has(key))
  )
    return false;
  const form = actionForm(action);
  return form.kind === "fields" && form.fields.length === 0;
}
