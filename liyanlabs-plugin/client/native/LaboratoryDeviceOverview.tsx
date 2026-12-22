import { Button, Select, useThemeColors } from "@liyanlabs/plugin-ui";
import type { OpenSDLDashboardSettings } from "../shared/core/openSDLDashboardLayout";
import { useTranslation } from "react-i18next";
import { useEffect } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import type { OsdlWorkerStatus } from "../shared/contract";
import { isPanelWide } from "../shared/core/dashboardGrid";
import {
  laboratoryDashboardSummary,
  laboratoryEntryLabel,
  laboratoryMeasurements,
  laboratoryShortId,
  type LaboratoryEntry,
} from "../shared/core/laboratoryDevices";
import { useLaboratoryDashboard } from "../shared/hooks/useLaboratoryDashboard";
import { LaboratoryCamera } from "./LaboratoryCamera";
import { LaboratoryDeviceMark } from "./LaboratoryDeviceMark";
import { LaboratoryNodeResources } from "./LaboratoryNodeResources";

const copy = "app.devicesPanel.dashboard";

export function LaboratoryDeviceOverview({
  layoutId,
  settings,
  entries,
  workers,
  width,
  onSelect,
}: {
  layoutId: string;
  settings: OpenSDLDashboardSettings;
  entries: readonly LaboratoryEntry[];
  workers?: readonly OsdlWorkerStatus[];
  width: number;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  const wide = width >= 760;
  const layout = useLaboratoryDashboard(layoutId, settings, entries, {
    columns: 6,
    includeWidgets: false,
    scope: "native",
  });
  const summary = laboratoryDashboardSummary(entries, workers);
  const { stopAllPlaying } = layout;
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") stopAllPlaying();
    });
    return () => subscription.remove();
  }, [stopAllPlaying]);

  return (
    <>
      <View style={styles.metrics}>
        {Object.entries(summary).map(([key, value]) => (
          <View
            key={key}
            style={[
              styles.metric,
              {
                flexBasis: wide ? "22%" : "46%",
                backgroundColor: c.surface,
                borderColor: c.separator,
              },
            ]}
          >
            <Text style={[styles.metricValue, { color: c.text }]}>{value}</Text>
            <Text style={[styles.metricLabel, { color: c.textSecondary }]}>
              {t(`${copy}.${key}`)}
            </Text>
          </View>
        ))}
      </View>
      <View style={{ gap: 8 }}>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ color: c.text, fontWeight: "600" }}
          >
            {t(`${copy}.pinnedPanels`)}
          </Text>
          {layout.editing ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Button
                size="sm"
                fullWidth={false}
                variant="secondary"
                onPress={layout.reset}
              >
                {t(`${copy}.resetLayout`)}
              </Button>
              <Button
                size="sm"
                fullWidth={false}
                variant="secondary"
                onPress={layout.cancel}
              >
                {t(`${copy}.cancel`)}
              </Button>
              <Button size="sm" fullWidth={false} onPress={layout.save}>
                {t(`${copy}.save`)}
              </Button>
            </View>
          ) : (
            <Button
              size="sm"
              fullWidth={false}
              variant="secondary"
              onPress={layout.edit}
            >
              {t(`${copy}.edit`)}
            </Button>
          )}
        </View>
        {layout.editing && (
          <Select
            value=""
            placeholder={t(`${copy}.add`)}
            disabled={!layout.availableEntries.length}
            options={layout.availableEntries.map((entry) => ({
              value: entry.id,
              label: `${laboratoryEntryLabel(entry, t)} · ${laboratoryShortId(entry.id)}`,
            }))}
            onChange={layout.add}
          />
        )}
        {!layout.panels.length && (
          <View style={{ gap: 8, alignItems: "flex-start" }}>
            <Text style={{ color: c.textSecondary }}>
              {t(`${copy}.noPanels`)}
            </Text>
            {entries.length > 0 && !layout.editing && (
              <Button
                size="sm"
                fullWidth={false}
                variant="secondary"
                onPress={layout.reset}
              >
                {t(`${copy}.resetLayout`)}
              </Button>
            )}
          </View>
        )}
        <View
          style={{
            flexDirection: wide ? "row" : "column",
            flexWrap: wide ? "wrap" : "nowrap",
            gap: 8,
          }}
        >
          {layout.panels.map(({ sourceId, grid }, index) => {
            const panelWide = isPanelWide(grid, layout.columns);
            const entry = layout.byId.get(sourceId);
            const name = entry
              ? laboratoryEntryLabel(entry, t)
              : laboratoryShortId(sourceId);
            const { device, camera } = entry ?? {};
            const measurements =
              device && !camera ? laboratoryMeasurements(device, t, 3) : [];
            const previous = layout.panels[index - 1];
            const next = layout.panels[index + 1];
            return (
              <View
                key={sourceId}
                style={{
                  width: wide && !panelWide ? "48%" : "100%",
                  gap: 8,
                  borderWidth: 1,
                  borderRadius: 10,
                  borderColor: c.separator,
                  backgroundColor: c.surface,
                  padding: 12,
                }}
              >
                <View style={styles.panelHeader}>
                  {entry && <LaboratoryDeviceMark entry={entry} />}
                  <Text style={[styles.panelName, { color: c.text }]}>
                    {name}
                  </Text>
                  {entry && !layout.editing && (
                    <Button
                      size="sm"
                      variant="secondary"
                      fullWidth={false}
                      onPress={() => onSelect(sourceId)}
                    >
                      {t(`${copy}.openDetails`)}
                    </Button>
                  )}
                </View>
                {!entry && (
                  <Text style={{ color: c.textSecondary }}>
                    {t(`${copy}.unavailable`)}
                  </Text>
                )}
                {camera && (
                  <LaboratoryCamera
                    sourceId={camera.id}
                    device={device}
                    label={name}
                    online={device?.online !== false}
                    canSnapshot={Boolean(
                      device?.actions.some(
                        (action) => action.name === "snapshot",
                      ),
                    )}
                    editing={layout.editing}
                    playback={{
                      watching: layout.isPlaying(sourceId),
                      onWatchChange: (watch) =>
                        layout.setPlaying(sourceId, watch),
                    }}
                    compact
                  />
                )}
                {layout.editing ? (
                  <View
                    style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}
                  >
                    {previous && (
                      <Button
                        size="sm"
                        variant="secondary"
                        fullWidth={false}
                        onPress={() => layout.move(sourceId, previous.sourceId)}
                      >
                        {t(`${copy}.earlier`)}
                      </Button>
                    )}
                    {next && (
                      <Button
                        size="sm"
                        variant="secondary"
                        fullWidth={false}
                        onPress={() => layout.move(sourceId, next.sourceId)}
                      >
                        {t(`${copy}.later`)}
                      </Button>
                    )}
                    {wide && (
                      <Button
                        size="sm"
                        variant="secondary"
                        fullWidth={false}
                        onPress={() => layout.resize(sourceId)}
                      >
                        {t(`${copy}.${panelWide ? "standardWidth" : "wide"}`)}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      fullWidth={false}
                      onPress={() => layout.remove(sourceId)}
                    >
                      {t(`${copy}.remove`)}
                    </Button>
                  </View>
                ) : (
                  measurements.map(({ key, label, value }) => (
                    <Text key={key} style={{ color: c.textSecondary }}>
                      {label} · {value}
                    </Text>
                  ))
                )}
              </View>
            );
          })}
        </View>
      </View>
      <LaboratoryNodeResources workers={workers} wide={wide} />
    </>
  );
}

const styles = StyleSheet.create({
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  metric: {
    flexGrow: 1,
    minWidth: 0,
    gap: 3,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  metricValue: {
    fontSize: 22,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  metricLabel: { fontSize: 12 },
  panelHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  panelName: { fontWeight: "600", flex: 1, minWidth: 0 },
});
