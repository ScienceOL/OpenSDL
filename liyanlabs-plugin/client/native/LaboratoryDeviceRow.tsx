import { Pressable, SvgXml, useThemeColors } from "@liyanlabs/plugin-ui";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import {
  laboratoryEntryLabel,
  laboratoryShortId,
  type LaboratoryEntry,
} from "../shared/core/laboratoryDevices";
import { LaboratoryDeviceMark } from "./LaboratoryDeviceMark";

export function LaboratoryDeviceRow({
  entry,
  selected = false,
  onPress,
}: {
  entry: LaboratoryEntry;
  selected?: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useThemeColors();
  const label = laboratoryEntryLabel(entry, t);
  const availability = entry.device?.online;
  const status =
    availability === undefined
      ? t("app.devicesPanel.cameraStatusUnknown")
      : t(`app.devicesPanel.${availability ? "onlineBadge" : "offlineBadge"}`);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${laboratoryShortId(entry.id)}, ${status}`}
      accessibilityState={{ selected }}
      style={[
        styles.row,
        {
          backgroundColor: selected ? colors.surfaceRaised : colors.surface,
          borderColor: selected ? colors.accent : colors.separator,
        },
      ]}
    >
      <LaboratoryDeviceMark entry={entry} />
      <View style={styles.identity}>
        <Text numberOfLines={2} style={[styles.name, { color: colors.text }]}>
          {label}
        </Text>
        <Text
          numberOfLines={1}
          style={[styles.id, { color: colors.textSecondary }]}
        >
          {laboratoryShortId(entry.id)}
        </Text>
      </View>
      <View style={styles.status}>
        <View
          style={[
            styles.dot,
            {
              backgroundColor: availability
                ? colors.success
                : colors.textTertiary,
            },
          ]}
        />
        <Text style={[styles.caption, { color: colors.textSecondary }]}>
          {status}
        </Text>
      </View>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <SvgXml
          width={15}
          height={15}
          xml={`<svg viewBox="0 0 24 24" fill="none" stroke="${colors.textTertiary}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>`}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 68,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  identity: { flex: 1, minWidth: 0, gap: 3 },
  name: { fontSize: 14, fontWeight: "600" },
  id: { fontSize: 12 },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    maxWidth: "28%",
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  caption: { flexShrink: 1, fontSize: 11 },
});
