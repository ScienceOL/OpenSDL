import { useMemo } from "react";
import type { OsdlDevice } from "../contract";
import { stripLaboratoryScopePrefix } from "../core/laboratoryDevices";
import { useOsdlDevices } from "./queries/useOsdlDevicesQuery";

const NO_PHYSICAL_DEVICES: readonly OsdlDevice[] = [];

export function filterPhysicalOsdlDevices(
  devices: readonly OsdlDevice[] | undefined,
): readonly OsdlDevice[] {
  if (!devices || devices.length === 0) return NO_PHYSICAL_DEVICES;
  const filtered = devices.filter(
    (device) => !stripLaboratoryScopePrefix(device.device_id).startsWith("sim:"),
  );
  return filtered.length > 0 ? filtered : NO_PHYSICAL_DEVICES;
}

export function usePhysicalLaboratoryDevices(
  enabled: boolean,
  profileId?: string,
) {
  const devicesQuery = useOsdlDevices(false, !enabled, profileId);
  const snapshotDevices = devicesQuery.data?.devices;
  const devices = useMemo(
    () =>
      enabled
        ? filterPhysicalOsdlDevices(snapshotDevices)
        : NO_PHYSICAL_DEVICES,
    [enabled, snapshotDevices],
  );
  return { devices, devicesQuery };
}
