import {
  instrumentName,
  type SimulationSceneEntity,
} from "../../shared/core/simulationSceneDisplay";
import type {
  HardwareModelId,
  LiveTwinSceneEntity,
} from "../../shared/core/liveLabSimulation";
import {
  isSimulationItemSelected,
  type SimulationEntitySource,
} from "../../shared/core/simulationSelection";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BeakerIcon,
  BoltIcon,
  CpuChipIcon,
  SignalIcon,
  VideoCameraIcon,
} from "@heroicons/react/24/outline";
import { Button, Input } from "@liyanlabs/plugin-ui";
import type {
  SimulationEntity,
  SimulationEntityKind,
} from "../../shared/core/simulationWorld";
import { iconForDevice } from "../devicePanelUtils";

function iconForKind(kind: SimulationEntityKind) {
  if (kind === "stirrer") return BoltIcon;
  if (kind === "valve") return SignalIcon;
  if (kind === "heater" || kind === "probe") return BeakerIcon;
  return CpuChipIcon;
}

function iconForHardwareModel(hardwareModelId: HardwareModelId) {
  switch (hardwareModelId) {
    case "onvif-ptz-camera":
    case "orbbec-gemini-335":
      return VideoCameraIcon;
    case "prcxi-sc9300-workstation":
    case "laiyu-xyz-pipette":
      return BeakerIcon;
    case "elite-es66-robot":
    case "jlm-qpcr":
      return BoltIcon;
    default:
      return CpuChipIcon;
  }
}

function isRunningEntity(
  entity: SimulationEntity | SimulationSceneEntity,
): entity is SimulationEntity {
  return "device" in entity;
}

export function SimulationDeviceList({
  entities,
  liveTwins = [],
  selectedId,
  selectedSource = null,
  available,
  stopped = false,
  onSelect,
}: {
  entities: readonly (SimulationEntity | SimulationSceneEntity)[];
  liveTwins?: readonly LiveTwinSceneEntity[];
  selectedId: string | null;
  selectedSource?: SimulationEntitySource | null;
  available: boolean;
  stopped?: boolean;
  onSelect(id: string, source?: SimulationEntitySource): void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const entityIds = new Set(entities.map((entity) => entity.id));

  const visibleEntities = entities.filter((entity) =>
    `${instrumentName(t, entity)} ${entity.id} ${t(`capsule.simulation.instrument.${entity.kind}`)}`
      .toLocaleLowerCase()
      .includes(query),
  );
  const visibleTwins = liveTwins.filter((twin) =>
    `${twin.label} ${twin.id} ${twin.deviceType} ${twin.workerId ?? ""} ${twin.liveDeviceIds.join(" ")} ${t(`capsule.simulation.liveTwins.hardwareModels.${twin.hardwareModelId}`, { defaultValue: twin.hardwareModelId })}`
      .toLocaleLowerCase()
      .includes(query),
  );
  const totalItems = entities.length + liveTwins.length;
  const visibleTotal = visibleEntities.length + visibleTwins.length;

  return (
    <section
      aria-label={t("capsule.simulation.deviceList")}
      className="osdl:flex osdl:min-h-0 osdl:flex-1 osdl:flex-col"
    >
      <div className="osdl:p-3">
        <Input
          aria-label={t("app.devicesPanel.searchDevices")}
          placeholder={t("app.devicesPanel.searchDevices")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="osdl:text-xs"
        />
      </div>
      <div className="custom-scrollbar osdl:min-h-0 osdl:flex-1 osdl:space-y-3 osdl:overflow-y-auto osdl:px-2 osdl:pb-3">
        {visibleEntities.length > 0 && (
          <div className="osdl:space-y-1">
            <div className="osdl:flex osdl:items-center osdl:justify-between osdl:px-2 osdl:pt-1">
              <h3 className="osdl:text-2xs osdl:font-medium osdl:text-muted-foreground">
                {t("capsule.simulation.outliner.hubInstruments")}
              </h3>
              <span className="osdl:font-mono osdl:text-2xs osdl:text-muted-foreground">
                {visibleEntities.length}
              </span>
            </div>
            <ul className="osdl:space-y-1">
              {visibleEntities.map((entity) => {
                const Icon = isRunningEntity(entity)
                  ? iconForDevice(entity.device)
                  : iconForKind(entity.kind);
                const isOnline = !stopped && available && entity.online;
                const isSelected = isSimulationItemSelected(
                  entity.id,
                  "simulation",
                  selectedId,
                  selectedSource,
                );
                return (
                  <li key={entity.id}>
                    <Button
                      variant={isSelected ? "secondary" : "ghost"}
                      aria-pressed={isSelected}
                      title={entity.id}
                      onClick={() => onSelect(entity.id, "simulation")}
                      className="osdl:h-auto osdl:w-full osdl:justify-start osdl:gap-2 osdl:whitespace-normal osdl:px-2.5 osdl:py-2 osdl:text-left"
                    >
                      <Icon className="osdl:size-4 osdl:shrink-0 osdl:text-muted-foreground" />
                      <span className="osdl:min-w-0 osdl:flex-1">
                        <span className="osdl:block osdl:break-all osdl:text-xs osdl:font-medium">
                          {instrumentName(t, entity)}
                        </span>
                      </span>
                      <span
                        className={`osdl:shrink-0 osdl:text-2xs osdl:font-normal ${
                          isOnline
                            ? "osdl:text-emerald-700 osdl:dark:text-emerald-400"
                            : "osdl:text-muted-foreground"
                        }`}
                      >
                        {stopped
                          ? t("capsule.simulation.savedBadge")
                          : t(
                              `app.devicesPanel.${isOnline ? "onlineBadge" : "offlineBadge"}`,
                            )}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {visibleTwins.length > 0 && (
          <div className="osdl:space-y-1">
            <div className="osdl:flex osdl:items-center osdl:justify-between osdl:px-2 osdl:pt-1">
              <h3 className="osdl:text-2xs osdl:font-medium osdl:text-muted-foreground">
                {t("capsule.simulation.outliner.liveTwins")}
              </h3>
              <span className="osdl:font-mono osdl:text-2xs osdl:text-muted-foreground">
                {visibleTwins.length}
              </span>
            </div>
            <ul className="osdl:space-y-1">
              {visibleTwins.map((twin) => {
                const Icon = iconForHardwareModel(twin.hardwareModelId);
                const isSelected = isSimulationItemSelected(
                  twin.id,
                  "live-twin",
                  selectedId,
                  selectedSource,
                  entityIds.has(twin.id),
                );
                const subtitle =
                  twin.liveDeviceIds.length > 1
                    ? t("capsule.simulation.liveTwins.fusedCount", {
                        count: twin.liveDeviceIds.length,
                      })
                    : twin.workerId ||
                      t(
                        `capsule.simulation.liveTwins.hardwareModels.${twin.hardwareModelId}`,
                        { defaultValue: twin.deviceType },
                      );
                return (
                  <li key={twin.id}>
                    <Button
                      variant={isSelected ? "secondary" : "ghost"}
                      aria-pressed={isSelected}
                      title={twin.id}
                      onClick={() => onSelect(twin.id, "live-twin")}
                      className="osdl:h-auto osdl:w-full osdl:justify-start osdl:gap-2 osdl:whitespace-normal osdl:px-2.5 osdl:py-2 osdl:text-left"
                    >
                      <Icon className="osdl:size-4 osdl:shrink-0 osdl:text-muted-foreground" />
                      <span className="osdl:min-w-0 osdl:flex-1">
                        <span className="osdl:block osdl:truncate osdl:text-xs osdl:font-medium">
                          {twin.label}
                        </span>
                        <span className="osdl:block osdl:truncate osdl:text-2xs osdl:font-normal osdl:text-muted-foreground">
                          {subtitle}
                        </span>
                      </span>
                      <span className="osdl:inline-flex osdl:shrink-0 osdl:items-center osdl:gap-1 osdl:text-2xs osdl:font-normal">
                        <span
                          className={`osdl:size-1.5 osdl:rounded-full ${
                            twin.telemetry.running
                              ? "osdl:bg-amber-500"
                              : twin.telemetry.online
                                ? "osdl:bg-emerald-500"
                                : "osdl:bg-neutral-400"
                          }`}
                        />
                        <span
                          className={
                            twin.telemetry.online
                              ? "osdl:text-emerald-700 osdl:dark:text-emerald-400"
                              : "osdl:text-muted-foreground"
                          }
                        >
                          {t(
                            `app.devicesPanel.${twin.telemetry.online ? "onlineBadge" : "offlineBadge"}`,
                          )}
                        </span>
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {visibleTotal === 0 && (
          <p
            role="status"
            className="osdl:px-3 osdl:py-6 osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground"
          >
            {t(
              totalItems > 0
                ? "app.devicesPanel.noMatches"
                : "capsule.simulation.noWorld",
            )}
          </p>
        )}
      </div>
    </section>
  );
}
