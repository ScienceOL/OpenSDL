import prcxi from "../brand/prcxi.png";
import jialeme from "../brand/jialeme.png";
import elite from "../brand/elite.png";
import orbbec from "../brand/orbbec.png";
import arm from "../device-glyphs/arm.png";
import camera from "../device-glyphs/camera.png";
import instrument from "../device-glyphs/instrument.png";
import motor from "../device-glyphs/motor.png";
import pipette from "../device-glyphs/pipette.png";
import pump from "../device-glyphs/pump.png";
import valve from "../device-glyphs/valve.png";
import type { OsdlDevice } from "../contract";
import { isLaboratoryCamera, type LaboratoryEntry } from "./laboratoryDevices";

export const laboratoryDeviceTile = { width: 56, height: 32, glyph: 22 };

interface Manufacturer {
  name: string;
  shortName?: string;
  mark: string | number;
  darkBackground?: boolean;
}

const manufacturers = new Map<string, Manufacturer>([
  ["prcxi.sc9300", { name: "PRCXI", shortName: "PRCXI", mark: prcxi }],
  [
    "jialeme.qpcr",
    { name: "Jialeme", shortName: "JLM", mark: jialeme, darkBackground: true },
  ],
  [
    "elite.es66",
    {
      name: "Elite Robots",
      shortName: "ELITE",
      mark: elite,
      darkBackground: true,
    },
  ],
]);

const orbbecManufacturer: Manufacturer = {
  name: "Orbbec",
  shortName: "ORBBEC",
  mark: orbbec,
};

function laboratoryManufacturer(device?: OsdlDevice) {
  if (!device) return undefined;
  if (
    device.device_type === "v4l2.depth_camera" &&
    device.description.trim() === "Orbbec Gemini 335"
  )
    return orbbecManufacturer;
  return manufacturers.get(device.device_type);
}

type DeviceIdentity =
  | { kind: "manufacturer"; manufacturer: Manufacturer }
  | { kind: "axis"; axis: string }
  | { kind: "glyph"; glyph: string | number };

export function laboratoryDeviceIdentity(
  entry?: LaboratoryEntry,
): DeviceIdentity {
  const device = entry?.device;
  const manufacturer = laboratoryManufacturer(device);
  if (manufacturer) return { kind: "manufacturer", manufacturer };

  const type = device?.device_type.toLowerCase() ?? "";
  const role = device?.role?.toLowerCase() ?? "";
  const axis = /^stepper_motor\.laiyu_xyz\.([xyz])$/.exec(type)?.[1];
  if (axis) return { kind: "axis", axis: axis.toUpperCase() };
  if (
    (entry && isLaboratoryCamera(entry)) ||
    type.includes("camera") ||
    type === "onvif_ptz"
  )
    return { kind: "glyph", glyph: camera };
  if (type.startsWith("pipette") || role === "pipette")
    return { kind: "glyph", glyph: pipette };
  if (["robot", "robot_arm", "arm"].includes(role) || type === "robot_arm")
    return { kind: "glyph", glyph: arm };
  if (role.includes("pump") || type.includes("pump"))
    return { kind: "glyph", glyph: pump };
  if (role.includes("stir") || role.includes("motor"))
    return { kind: "glyph", glyph: motor };
  if (role.includes("valve") || role.includes("drain"))
    return { kind: "glyph", glyph: valve };
  return { kind: "glyph", glyph: instrument };
}
