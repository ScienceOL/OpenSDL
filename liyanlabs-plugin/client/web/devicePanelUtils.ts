import type { OsdlDevice } from "../shared/contract";
import {
  BeakerIcon,
  BoltIcon,
  CpuChipIcon,
  SignalIcon,
  VideoCameraIcon,
} from "@heroicons/react/24/outline";

export function formatStatusTime(ts: number): string {
  // Rust side serializes i64 seconds since epoch; be defensive if it's ms.
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function prettyJson(value: unknown): string {
  if (value === null || value === undefined) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** Pick an icon by semantic role; fall back to the generic chip. */
export function iconForDevice(device: OsdlDevice) {
  const role = device.role?.toLowerCase() ?? "";
  const deviceType = device.device_type.toLowerCase();
  if (role.includes("camera") || deviceType.includes("camera"))
    return VideoCameraIcon;
  if (role.includes("pump") || deviceType.includes("pump")) return BeakerIcon;
  if (role.includes("stir") || role.includes("motor")) return BoltIcon;
  if (role.includes("valve") || role.includes("drain")) return SignalIcon;
  return CpuChipIcon;
}
