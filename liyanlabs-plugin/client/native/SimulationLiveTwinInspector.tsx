import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { spacing, useThemeColors } from "@liyanlabs/plugin-ui";
import {
  buildLiveTwinMetadataRows,
  buildLiveTwinTelemetryRows,
  formatMeters,
  formatYawDegrees,
} from "../shared/core/liveLabPresentation";
import type { LiveTwinSceneEntity } from "../shared/core/liveLabPlacement";
import { simulationStyles as simStyles } from "./simulationStyles";

function InspectorKeyValueRow({
  label,
  value,
  labelColor,
  valueColor,
}: {
  label: string;
  value: string;
  labelColor: string;
  valueColor: string;
}) {
  return (
    <View style={styles.keyValueRow}>
      <Text style={[simStyles.text, styles.rowLabel, { color: labelColor }]}>
        {label}
      </Text>
      <Text
        style={[
          simStyles.text,
          styles.monoValue,
          styles.rowValue,
          { color: valueColor },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

export function SimulationLiveTwinInspector({
  twin,
}: {
  twin: LiveTwinSceneEntity;
}) {
  const { t: translate } = useTranslation();
  const { colors: themeColors } = useThemeColors();
  const metadataRows = buildLiveTwinMetadataRows(twin, translate);
  const telemetryRows = buildLiveTwinTelemetryRows(twin.telemetry, translate);
  const poseRows = [
    {
      key: "positionX",
      label: translate("capsule.simulation.transform.positionX"),
      value: formatMeters(twin.position[0]),
    },
    {
      key: "positionZ",
      label: translate("capsule.simulation.transform.positionZ"),
      value: formatMeters(twin.position[2]),
    },
    {
      key: "yaw",
      label: translate("capsule.simulation.transform.yawDeg"),
      value: formatYawDegrees(twin.rotation[1]),
    },
  ];

  return (
    <View
      style={simStyles.stack}
      accessibilityLabel={translate("capsule.simulation.inspector")}
      testID="simulation-live-twin-inspector"
    >
      <Text style={[simStyles.text, { color: themeColors.textSecondary }]}>
        {translate(
          `capsule.simulation.liveTwins.hardwareModels.${twin.hardwareModelId}`,
          { defaultValue: twin.deviceType },
        )}
      </Text>
      <View style={styles.headerRow}>
        <Text
          style={[
            simStyles.subtitle,
            styles.headerTitle,
            { color: themeColors.text },
          ]}
        >
          {twin.label}
        </Text>
        <Text
          style={[
            simStyles.text,
            styles.statusBadge,
            {
              color: twin.telemetry.online
                ? themeColors.success
                : themeColors.textSecondary,
            },
          ]}
        >
          {translate(
            `app.devicesPanel.${twin.telemetry.online ? "onlineBadge" : "offlineBadge"}`,
          )}
        </Text>
      </View>
      <View style={styles.section}>
        {metadataRows.map((row) => (
          <InspectorKeyValueRow
            key={row.key}
            label={row.label}
            value={row.value}
            labelColor={themeColors.textSecondary}
            valueColor={themeColors.text}
          />
        ))}
        <View style={styles.deviceListSection}>
          <Text style={[simStyles.text, { color: themeColors.textSecondary }]}>
            {translate("capsule.simulation.liveTwins.fusedDevices", {
              count: twin.liveDeviceIds.length,
            })}
          </Text>
          {twin.liveDeviceIds.map((deviceId) => (
            <Text
              key={deviceId}
              style={[
                simStyles.text,
                styles.monoValue,
                { color: themeColors.text },
              ]}
            >
              {deviceId}
            </Text>
          ))}
        </View>
      </View>
      <View style={styles.section}>
        <Text style={[simStyles.subtitle, { color: themeColors.text }]}>
          {translate("capsule.simulation.liveTwins.telemetry")}
        </Text>
        {telemetryRows.map((row) => (
          <InspectorKeyValueRow
            key={row.key}
            label={row.label}
            value={row.value}
            labelColor={themeColors.textSecondary}
            valueColor={themeColors.text}
          />
        ))}
      </View>
      <View style={styles.section}>
        <Text style={[simStyles.subtitle, { color: themeColors.text }]}>
          {translate("capsule.simulation.transform.title")}
        </Text>
        {poseRows.map((row) => (
          <InspectorKeyValueRow
            key={row.key}
            label={row.label}
            value={row.value}
            labelColor={themeColors.textSecondary}
            valueColor={themeColors.text}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  headerTitle: { flex: 1, flexShrink: 1 },
  statusBadge: { flexShrink: 0 },
  section: { gap: spacing.xs },
  deviceListSection: { gap: 2 },
  keyValueRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  rowLabel: { flexShrink: 0 },
  rowValue: { flex: 1, flexShrink: 1, textAlign: "right" },
  monoValue: { fontFamily: "monospace" },
});
