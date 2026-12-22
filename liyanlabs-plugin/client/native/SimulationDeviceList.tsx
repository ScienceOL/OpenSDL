import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Pressable, useThemeColors } from "@liyanlabs/plugin-ui";
import type { LiveTwinSceneEntity } from "../shared/core/liveLabSimulation";
import {
  instrumentName,
  type SimulationSceneEntity,
} from "../shared/core/simulationSceneDisplay";
import {
  isSimulationItemSelected,
  type SimulationEntitySource,
} from "../shared/core/simulationSelection";
import type { SimulationEntity } from "../shared/core/simulationWorld";
import { simulationStyles as simStyles } from "./simulationStyles";

function OutlinerRow({
  label,
  status,
  selected,
  statusColor,
  dotColor,
  textColor,
  surfaceColor,
  borderColor,
  onPress,
}: {
  label: string;
  status: string;
  selected: boolean;
  statusColor: string;
  dotColor?: string;
  textColor: string;
  surfaceColor: string;
  borderColor: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${status}`}
      accessibilityState={{ selected }}
      style={[
        styles.outlinerRow,
        { backgroundColor: surfaceColor, borderColor },
      ]}
    >
      <Text
        style={[simStyles.text, styles.outlinerLabel, { color: textColor }]}
      >
        {label}
      </Text>
      <View style={styles.outlinerStatus}>
        {dotColor && (
          <View style={[styles.outlinerDot, { backgroundColor: dotColor }]} />
        )}
        <Text
          style={[
            simStyles.text,
            styles.outlinerStatusText,
            { color: statusColor },
          ]}
        >
          {status}
        </Text>
      </View>
    </Pressable>
  );
}

export function SimulationDeviceList({
  entities,
  liveTwins,
  running,
  available,
  selectedId,
  selectedSource,
  onSelect,
}: {
  entities: readonly (SimulationEntity | SimulationSceneEntity)[];
  liveTwins: readonly LiveTwinSceneEntity[];
  running: boolean;
  available: boolean;
  selectedId: string | null;
  selectedSource: SimulationEntitySource | null;
  onSelect: (entityId: string, source: SimulationEntitySource) => void;
}) {
  const { t: translate } = useTranslation();
  const { colors: themeColors } = useThemeColors();

  if (entities.length === 0 && liveTwins.length === 0) {
    return (
      <Text style={[simStyles.text, { color: themeColors.textSecondary }]}>
        {translate("capsule.simulation.noWorld")}
      </Text>
    );
  }

  const entityIds = new Set(entities.map((entity) => entity.id));
  const selectedSurface = themeColors.surfaceRaised ?? themeColors.surface;

  return (
    <View style={simStyles.stack}>
      {entities.length > 0 && (
        <View style={simStyles.stack}>
          <Text style={[simStyles.text, { color: themeColors.textSecondary }]}>
            {translate("capsule.simulation.outliner.hubInstruments")} (
            {entities.length})
          </Text>
          {entities.map((entity) => {
            const entityOnline = running && available && entity.online;
            const statusText = !running
              ? translate("capsule.simulation.savedBadge")
              : translate(
                  `capsule.simulation.${entityOnline ? "online" : "offline"}`,
                );
            const selected = isSimulationItemSelected(
              entity.id,
              "simulation",
              selectedId,
              selectedSource,
            );
            return (
              <OutlinerRow
                key={entity.id}
                label={instrumentName(translate, entity)}
                status={statusText}
                selected={selected}
                statusColor={
                  entityOnline ? themeColors.success : themeColors.textSecondary
                }
                textColor={themeColors.text}
                surfaceColor={selected ? selectedSurface : themeColors.surface}
                borderColor={
                  selected ? themeColors.accent : themeColors.separator
                }
                onPress={() => onSelect(entity.id, "simulation")}
              />
            );
          })}
        </View>
      )}
      {liveTwins.length > 0 && (
        <View style={simStyles.stack}>
          <Text style={[simStyles.text, { color: themeColors.textSecondary }]}>
            {translate("capsule.simulation.outliner.liveTwins")} (
            {liveTwins.length})
          </Text>
          {liveTwins.map((twin) => {
            const selected = isSimulationItemSelected(
              twin.id,
              "live-twin",
              selectedId,
              selectedSource,
              entityIds.has(twin.id),
            );
            return (
              <OutlinerRow
                key={twin.id}
                label={twin.label}
                status={translate(
                  `app.devicesPanel.${twin.telemetry.online ? "onlineBadge" : "offlineBadge"}`,
                )}
                selected={selected}
                statusColor={
                  twin.telemetry.online
                    ? themeColors.success
                    : themeColors.textSecondary
                }
                dotColor={
                  twin.telemetry.running
                    ? themeColors.accent
                    : twin.telemetry.online
                      ? themeColors.success
                      : themeColors.textTertiary
                }
                textColor={themeColors.text}
                surfaceColor={selected ? selectedSurface : themeColors.surface}
                borderColor={
                  selected ? themeColors.accent : themeColors.separator
                }
                onPress={() => onSelect(twin.id, "live-twin")}
              />
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  outlinerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  outlinerLabel: { flex: 1, minWidth: 0 },
  outlinerStatus: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: 5,
  },
  outlinerDot: { width: 6, height: 6, borderRadius: 3 },
  outlinerStatusText: { flexShrink: 0 },
});
