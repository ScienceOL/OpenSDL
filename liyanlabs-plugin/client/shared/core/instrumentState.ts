import { replaceEqualDeep } from "@tanstack/react-query";
import {
  parseModelState,
  type ModelState,
} from "@opensdl/instrument-model/contract";
import type { OsdlDevicesResponse, OsdlDeviceStatus } from "../contract";

export function instrumentState(properties: unknown): ModelState | null {
  if (
    !properties ||
    typeof properties !== "object" ||
    !("model_state" in properties)
  )
    return null;
  return parseModelState(properties.model_state);
}

/** Patch only the affected current device; out-of-order observations cannot rewind its model. */
export function applyInstrumentObservation(
  current: OsdlDevicesResponse | undefined,
  status: OsdlDeviceStatus,
): OsdlDevicesResponse | undefined {
  if (!current) return current;
  const next = instrumentState(status.properties);
  if (!next) return current;
  const index = current.devices.findIndex(
    (device) => device.device_id === status.device_id,
  );
  if (index < 0) return current;
  const device = current.devices[index];
  const previous = instrumentState(device.last_status?.properties);
  if (device.last_status && staleModelStatus(device.last_status, status))
    return current;
  const existing = device.last_status?.properties;
  const incoming =
    status.properties && typeof status.properties === "object"
      ? status.properties
      : {};
  if (
    previous?.run_id === next.run_id &&
    previous.revision === next.revision &&
    Object.keys(incoming).length === 1
  )
    return current;
  const devices = current.devices.slice();
  devices[index] = {
    ...device,
    last_status: {
      ...status,
      properties: {
        ...(existing && typeof existing === "object" ? existing : {}),
        ...incoming,
        model_state: next,
      },
    },
  };
  return { ...current, devices };
}

function staleModelStatus(previous: OsdlDeviceStatus, next: OsdlDeviceStatus) {
  const before = instrumentState(previous.properties);
  const after = instrumentState(next.properties);
  if (!before || !after) return false;
  return (
    next.timestamp < previous.timestamp ||
    (before.run_id === after.run_id &&
      before.model_id === after.model_id &&
      after.revision < before.revision)
  );
}

export function reconcileInstrumentSnapshot(
  previous: OsdlDevicesResponse | undefined,
  incoming: OsdlDevicesResponse,
): OsdlDevicesResponse {
  if (!previous) return incoming;
  const previousDevices = new Map(
    previous.devices.map((device) => [device.device_id, device]),
  );
  const merged: OsdlDevicesResponse = {
    ...incoming,
    devices: incoming.devices.map((device) => {
      const previousDevice = previousDevices.get(device.device_id);
      return previousDevice?.last_status &&
        device.last_status &&
        staleModelStatus(previousDevice.last_status, device.last_status)
        ? { ...device, last_status: previousDevice.last_status }
        : device;
    }),
  };
  return replaceEqualDeep(previous, merged);
}
