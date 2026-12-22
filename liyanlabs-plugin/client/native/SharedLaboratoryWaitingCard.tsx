import { StyleSheet, Text, View } from "react-native";
import { Button, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { resolveSharedLaboratoryWaitingViewModel } from "../shared/core/sharedLaboratoryState";

export interface SharedLaboratoryWaitingCardProps {
  readonly reason: "offline" | "disconnected";
  readonly ownerName?: string;
  readonly deviceName?: string;
  readonly teamName?: string;
  readonly shareName?: string;
  readonly busy?: boolean;
  readonly onRefresh?: () => void;
}

export function SharedLaboratoryWaitingCard({
  reason,
  ownerName,
  deviceName,
  teamName,
  shareName,
  busy = false,
  onRefresh,
}: SharedLaboratoryWaitingCardProps) {
  const { t: translate } = useTranslation();
  const { colors: themeColors } = useThemeColors();
  const viewModel = resolveSharedLaboratoryWaitingViewModel(
    { reason, ownerName, deviceName, teamName, shareName },
    translate,
  );

  return (
    <View testID="shared-laboratory-waiting" style={styles.container}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: themeColors.surface,
            borderColor: themeColors.separatorStrong,
          },
        ]}
      >
        <View style={styles.statusRow}>
          <Text
            style={[
              styles.statusBadge,
              {
                backgroundColor: themeColors.surfaceRaised,
                color: themeColors.textSecondary,
              },
            ]}
          >
            {viewModel.statusLabel}
          </Text>
          {Boolean(viewModel.shareName) && (
            <Text
              numberOfLines={1}
              style={[styles.shareName, { color: themeColors.textSecondary }]}
            >
              {viewModel.shareName}
            </Text>
          )}
        </View>
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: themeColors.text }]}
        >
          {viewModel.title}
        </Text>
        <Text
          style={[styles.description, { color: themeColors.textSecondary }]}
        >
          {viewModel.description}
        </Text>
        {viewModel.hasMetadata && (
          <View
            style={[
              styles.metaBox,
              {
                borderColor: themeColors.separator,
                backgroundColor: themeColors.surfaceRaised,
              },
            ]}
          >
            {Boolean(viewModel.ownerName) && (
              <View style={styles.metaRow}>
                <Text
                  style={[
                    styles.metaLabel,
                    { color: themeColors.textSecondary },
                  ]}
                >
                  {viewModel.ownerLabel}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.metaValue, { color: themeColors.text }]}
                >
                  {viewModel.ownerName}
                </Text>
              </View>
            )}
            {Boolean(viewModel.deviceName) && (
              <View style={styles.metaRow}>
                <Text
                  style={[
                    styles.metaLabel,
                    { color: themeColors.textSecondary },
                  ]}
                >
                  {viewModel.deviceLabel}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.metaValue, { color: themeColors.text }]}
                >
                  {viewModel.deviceName}
                </Text>
              </View>
            )}
            {Boolean(viewModel.teamName) && (
              <View style={styles.metaRow}>
                <Text
                  style={[
                    styles.metaLabel,
                    { color: themeColors.textSecondary },
                  ]}
                >
                  {viewModel.teamLabel}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.metaValue, { color: themeColors.text }]}
                >
                  {viewModel.teamName}
                </Text>
              </View>
            )}
          </View>
        )}
        {reason !== "offline" && onRefresh && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onPress={onRefresh}
          >
            {viewModel.refreshLabel}
          </Button>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 24,
  },
  card: {
    width: "100%",
    maxWidth: 440,
    borderWidth: 1,
    borderRadius: 12,
    padding: 18,
    gap: 12,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  statusBadge: {
    fontSize: 12,
    fontWeight: "600",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: "hidden",
  },
  shareName: {
    flexShrink: 1,
    fontSize: 12,
  },
  title: {
    fontSize: 16,
    fontWeight: "600",
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
  },
  metaBox: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  metaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  metaLabel: {
    fontSize: 12,
  },
  metaValue: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "600",
  },
});
