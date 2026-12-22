import type { TFunction } from "i18next";
import type { LiveTwinSceneEntity } from "./liveLabPlacement";
import type { HardwareTwinTelemetry } from "./liveLabTelemetry";

const RAD_TO_DEG = 180 / Math.PI;

export interface LiveTwinPresentationRow {
  key: string;
  label: string;
  value: string;
}

export function formatMeters(value: number): string {
  return Number.isFinite(value) ? Number(value.toFixed(2)).toString() : "0";
}

export function formatTenths(value: number): number {
  return Number(value.toFixed(1));
}

export function formatYawDegrees(yawRad: number): string {
  if (!Number.isFinite(yawRad)) return "0";
  const normalized = (((yawRad * RAD_TO_DEG) % 360) + 360) % 360;
  const rounded = Math.round(normalized * 10) / 10;
  return (rounded === 360 ? 0 : rounded).toString();
}

function formatOptionalAxes(
  entries: readonly [string, number | undefined][],
  suffix = "",
): string | null {
  const parts = entries.flatMap(([axisLabel, value]) =>
    value === undefined ? [] : [`${axisLabel} ${formatTenths(value)}${suffix}`],
  );
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function buildLiveTwinMetadataRows(
  twin: Pick<LiveTwinSceneEntity, "deviceType" | "workerId">,
  translate: TFunction,
): LiveTwinPresentationRow[] {
  const rows: LiveTwinPresentationRow[] = [
    {
      key: "deviceType",
      label: translate("capsule.simulation.liveTwins.deviceType"),
      value: twin.deviceType,
    },
  ];
  if (twin.workerId) {
    rows.push({
      key: "workerNode",
      label: translate("capsule.simulation.liveTwins.workerNode"),
      value: twin.workerId,
    });
  }
  return rows;
}

export function buildLiveTwinTelemetryRows(
  telemetry: HardwareTwinTelemetry,
  translate: TFunction,
): LiveTwinPresentationRow[] {
  const axisText = telemetry.axisMm
    ? formatOptionalAxes([
        ["X", telemetry.axisMm.x],
        ["Y", telemetry.axisMm.y],
        ["Z", telemetry.axisMm.z],
      ])
    : null;
  const ptzText = formatOptionalAxes(
    [
      ["Pan", telemetry.panDeg],
      ["Tilt", telemetry.tiltDeg],
    ],
    "°",
  );
  const candidates: readonly {
    key: string;
    labelKey: string;
    value: string | null;
  }[] = [
    {
      key: "status",
      labelKey: "capsule.simulation.liveTwins.status",
      value: telemetry.statusText,
    },
    {
      key: "temperature",
      labelKey: "capsule.simulation.temperature",
      value:
        telemetry.temperatureC !== undefined
          ? `${formatTenths(telemetry.temperatureC)} °C`
          : null,
    },
    {
      key: "pipetteVolume",
      labelKey: "capsule.simulation.liveTwins.pipetteVolume",
      value:
        telemetry.pipetteVolumeUl !== undefined
          ? `${formatTenths(telemetry.pipetteVolumeUl)} µL`
          : null,
    },
    {
      key: "axes",
      labelKey: "capsule.simulation.liveTwins.axes",
      value: axisText ? `${axisText} mm` : null,
    },
    {
      key: "joints",
      labelKey: "capsule.simulation.liveTwins.joints",
      value:
        telemetry.jointsRad && telemetry.jointsRad.length > 0
          ? telemetry.jointsRad
              .map(
                (angle, index) =>
                  `J${index + 1} ${Math.round(angle * RAD_TO_DEG)}°`,
              )
              .join("  ")
          : null,
    },
    {
      key: "gripper",
      labelKey: "capsule.simulation.liveTwins.gripper",
      value:
        telemetry.gripperRatio !== undefined
          ? `${Math.round(telemetry.gripperRatio * 100)}%`
          : null,
    },
    {
      key: "drawerOpen",
      labelKey: "capsule.simulation.liveTwins.drawerOpen",
      value:
        telemetry.drawerOpen !== undefined
          ? `${Math.round(telemetry.drawerOpen * 100)}%`
          : null,
    },
    {
      key: "ptz",
      labelKey: "capsule.simulation.liveTwins.ptzAngles",
      value: ptzText,
    },
  ];
  return candidates.flatMap((row) =>
    row.value === null
      ? []
      : [{ key: row.key, label: translate(row.labelKey), value: row.value }],
  );
}
