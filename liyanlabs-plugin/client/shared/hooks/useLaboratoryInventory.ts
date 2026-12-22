import { useMemo, useState } from "react";
import {
  filterLaboratoryEntries,
  projectLaboratoryInventory,
  type LaboratoryFilter,
  type LaboratoryTranslate,
} from "../core/laboratoryDevices";
import { useSimulationWorld } from "./useSimulationWorld";

export function useLaboratoryInventory(
  t: LaboratoryTranslate,
  profileId?: string,
  enabled = true,
) {
  const world = useSimulationWorld(false, !enabled, profileId);
  const { devices, devicesQuery, selectedDeviceId } = world;
  const cameras = devicesQuery.data?.cameras;
  const [filter, setFilter] = useState<LaboratoryFilter>("all");
  const [search, setSearch] = useState("");
  const { counts, entries } = useMemo(
    () => projectLaboratoryInventory(devices, cameras),
    [devices, cameras],
  );
  const filtered = useMemo(
    () => filterLaboratoryEntries(entries, filter, search, t),
    [entries, filter, search, t],
  );
  const selected = filtered.find((entry) => entry.id === selectedDeviceId);
  return {
    world,
    counts,
    entries,
    filtered,
    selected,
    filter,
    setFilter,
    search,
    setSearch,
  };
}
