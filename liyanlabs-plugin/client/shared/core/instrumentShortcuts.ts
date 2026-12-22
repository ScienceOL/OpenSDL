import type { OsdlDeviceAction } from "../contract";
import { actionForm } from "./actionParameters";

/** Each shortcut is a complete command admitted by the reported action schema. */
export function instrumentShortcuts(actions: OsdlDeviceAction[]) {
  const shortcuts: {
    action: OsdlDeviceAction;
    label: string;
    params: Record<string, string | number>;
  }[] = [];
  for (const action of actions) {
    const form = actionForm(action);
    if (form.kind !== "fields") continue;
    if (!form.fields.length)
      shortcuts.push({ action, label: action.name, params: {} });
    if (action.name !== "set_door") continue;
    const doors = form.fields.find((f) => f.key === "door")?.enum;
    const opening = form.fields.find((f) => f.key === "opening_m");
    if (
      !doors ||
      opening?.minimum === undefined ||
      opening.maximum === undefined
    )
      continue;
    for (const door of doors) {
      if (typeof door !== "string") continue;
      shortcuts.push(
        {
          action,
          label: "openDoor",
          params: { door, opening_m: opening.maximum },
        },
        {
          action,
          label: "closeDoor",
          params: { door, opening_m: opening.minimum },
        },
      );
    }
  }
  return shortcuts;
}
