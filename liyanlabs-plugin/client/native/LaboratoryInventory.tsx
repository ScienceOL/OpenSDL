import { useRef, useState, type RefObject } from "react";
import {
  FlatList,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Button, Input, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { LaboratoryCamera } from "./LaboratoryCamera";
import {
  laboratoryEntryLabel,
  laboratoryMeasurements,
  type LaboratoryEntry,
} from "../shared/core/laboratoryDevices";
import type { useLaboratoryInventory } from "../shared/hooks/useLaboratoryInventory";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import { LaboratoryDeviceMark } from "./LaboratoryDeviceMark";
import { LaboratoryDeviceRow } from "./LaboratoryDeviceRow";
import { LaboratoryDeviceActions } from "./LaboratoryDeviceActions";
import { laboratoryActionLayout } from "../shared/core/pipettingControls";

type Inventory = ReturnType<typeof useLaboratoryInventory>;
const panel = "app.devicesPanel";

export function LaboratoryInventory({
  wide,
  inventory,
}: {
  wide: boolean;
  inventory: Inventory;
}) {
  const { selected, world } = inventory;
  const listPosition = useRef(0);

  return (
    <View style={[styles.pane, wide && styles.split]}>
      {(wide || !selected) && (
        <DeviceList inventory={inventory} scrollPosition={listPosition} />
      )}
      {selected && (
        <DeviceDetail
          key={selected.id}
          entry={selected}
          world={world}
          onBack={wide ? undefined : () => world.selectDevice(null)}
        />
      )}
    </View>
  );
}

function DeviceList({
  inventory,
  scrollPosition,
}: {
  inventory: Inventory;
  scrollPosition: RefObject<number>;
}) {
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  const {
    counts,
    filter,
    filtered,
    search,
    selected,
    setFilter,
    setSearch,
    world,
  } = inventory;
  const [initialOffset] = useState(() => ({ x: 0, y: scrollPosition.current }));

  return (
    <View style={[styles.pane, styles.list]}>
      <Input
        value={search}
        onChangeText={setSearch}
        placeholder={t(`${panel}.searchDevices`)}
        accessibilityLabel={t(`${panel}.searchDevices`)}
        returnKeyType="search"
      />
      <View style={styles.filters}>
        {(["all", "instruments", "cameras"] as const).map((value) => (
          <Button
            key={value}
            fullWidth={false}
            size="sm"
            style={styles.filter}
            variant={filter === value ? "secondary" : "ghost"}
            onPress={() => setFilter(value)}
          >
            {t(`${panel}.filters.${value}`)} {counts[value]}
          </Button>
        ))}
      </View>
      <FlatList
        style={styles.pane}
        contentContainerStyle={styles.listContent}
        contentOffset={initialOffset}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        data={filtered}
        keyExtractor={(entry) => entry.id}
        renderItem={({ item }) => (
          <LaboratoryDeviceRow
            entry={item}
            selected={selected?.id === item.id}
            onPress={() => {
              Keyboard.dismiss();
              world.selectDevice(item.id);
            }}
          />
        )}
        onScroll={(event) => {
          scrollPosition.current = Math.max(
            0,
            event.nativeEvent.contentOffset.y,
          );
        }}
        scrollEventThrottle={64}
        ListEmptyComponent={
          world.devicesQuery.isSuccess ? (
            <Text style={{ color: c.textSecondary }}>
              {t(`${panel}.${counts.all ? "noMatches" : "empty"}`)}
            </Text>
          ) : null
        }
      />
    </View>
  );
}

function DeviceDetail({
  entry,
  world,
  onBack,
}: {
  entry: LaboratoryEntry;
  world: Inventory["world"];
  onBack?: () => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  const access = useOpenSDLAccess();
  const [technical, setTechnical] = useState(false);
  const { camera, device } = entry;
  const label = laboratoryEntryLabel(entry, t);
  const layout = device && laboratoryActionLayout(device);
  const actions = access.canOperate && device && layout && (
    <LaboratoryDeviceActions
      online={device.online}
      layout={layout}
      world={world}
    />
  );
  const measurements = device ? laboratoryMeasurements(device, t) : [];

  return (
    <ScrollView
      style={styles.pane}
      contentContainerStyle={styles.detailContent}
      keyboardShouldPersistTaps="handled"
    >
      {onBack && (
        <Button
          size="sm"
          fullWidth={false}
          variant="secondary"
          onPress={onBack}
          style={styles.back}
        >
          {t(`${panel}.backToList`)}
        </Button>
      )}
      <View style={[styles.identity, { backgroundColor: c.surface }]}>
        <LaboratoryDeviceMark entry={entry} />
        <View style={styles.identityText}>
          <Text
            accessibilityRole="header"
            style={[styles.name, { color: c.text }]}
          >
            {label}
          </Text>
          <Text selectable style={[styles.caption, { color: c.textSecondary }]}>
            {entry.id}
          </Text>
        </View>
      </View>
      {camera && world.available && device?.online !== false && (
        <LaboratoryCamera
          sourceId={camera.id}
          device={device}
          label={label}
          online
          canSnapshot={Boolean(device) && access.canOperate}
        />
      )}
      {!camera && device?.role === "camera" && (
        <Text style={{ color: c.textSecondary }}>
          {t(`${panel}.cameraSourceUnavailable`)}
        </Text>
      )}
      {!!layout?.primary.length && actions}
      {!!measurements.length && (
        <View style={styles.measurements}>
          {measurements.map(({ key, label, value }) => (
            <View key={key} style={styles.measurement}>
              <Text style={{ color: c.textSecondary }}>{label}</Text>
              <Text style={{ color: c.text, flexShrink: 1 }}>{value}</Text>
            </View>
          ))}
        </View>
      )}
      {!layout?.primary.length && actions}
      {device && (
        <Button variant="secondary" onPress={() => setTechnical(!technical)}>
          {t(`${panel}.technicalDetails`)}
        </Button>
      )}
      {device && technical && (
        <View style={styles.technical}>
          <Text style={{ color: c.textSecondary }}>{device.description}</Text>
          <Text selectable style={{ color: c.textSecondary }}>
            {JSON.stringify(device.last_status?.properties ?? {}, null, 2)}
          </Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pane: { flex: 1, minHeight: 0, minWidth: 0 },
  split: { flexDirection: "row", gap: 16 },
  list: { gap: 8 },
  filters: { flexDirection: "row", gap: 4 },
  filter: { flex: 1, minWidth: 0, paddingHorizontal: 4 },
  listContent: { gap: 8, paddingBottom: 24 },
  detailContent: { gap: 12, paddingBottom: 24 },
  back: { alignSelf: "flex-start" },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 16,
  },
  identityText: { flex: 1, minWidth: 0, gap: 4 },
  name: { fontWeight: "700", fontSize: 16 },
  caption: { fontSize: 12 },
  measurements: { gap: 12 },
  measurement: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  technical: { gap: 8 },
});
