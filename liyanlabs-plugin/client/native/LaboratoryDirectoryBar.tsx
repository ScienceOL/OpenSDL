import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import type { SavedLaboratoryConnection } from "../shared/contract";

function resolveConnectionChipLabel(
  profile: SavedLaboratoryConnection,
  translate: (key: string, options?: Record<string, unknown>) => string,
): string {
  const named = profile.name?.trim();
  if (named) return named;
  if (profile.connection.mode === "remote") {
    return profile.connection.endpoint;
  }
  return translate("app.devicesPanel.labServer.localMode");
}

export interface LaboratoryDirectoryBarProps {
  readonly connections: readonly SavedLaboratoryConnection[];
  readonly activeProfileId: string | null;
  readonly addingConnection: boolean;
  readonly busy: boolean;
  readonly inspectionStale: boolean;
  readonly loading?: boolean;
  readonly error?: boolean;
  readonly onSelect: (profile: SavedLaboratoryConnection) => void;
  readonly onCreateSimulation: () => void;
  readonly onAddPhysical: () => void;
  readonly onCancelAddPhysical: () => void;
}

export function LaboratoryDirectoryBar({
  connections,
  activeProfileId,
  addingConnection,
  busy,
  inspectionStale,
  loading = false,
  error = false,
  onSelect,
  onCreateSimulation,
  onAddPhysical,
  onCancelAddPhysical,
}: LaboratoryDirectoryBarProps) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();

  return (
    <View
      testID="laboratory-directory-bar"
      style={[styles.bar, { borderColor: colors.separator }]}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {connections.map((profile) => {
          const isActive = !addingConnection && profile.id === activeProfileId;
          const badge = translate(
            profile.has_physical
              ? "laboratories.physicalBadge"
              : "laboratories.virtualBadge",
          );
          return (
            <Button
              key={profile.id}
              size="sm"
              fullWidth={false}
              variant={isActive ? "secondary" : "ghost"}
              disabled={busy}
              onPress={() => onSelect(profile)}
            >
              {`${resolveConnectionChipLabel(profile, translate)} · ${badge}`}
            </Button>
          );
        })}
        {connections.length === 0 && !loading && !error && (
          <Text style={[styles.emptyLabel, { color: colors.textSecondary }]}>
            {translate("laboratories.emptyTitle")}
          </Text>
        )}
      </ScrollView>
      <View style={styles.actions}>
        <Button
          size="sm"
          fullWidth={false}
          variant="secondary"
          disabled={busy}
          onPress={onCreateSimulation}
        >
          {translate("laboratories.createVirtual")}
        </Button>
        <Button
          size="sm"
          fullWidth={false}
          variant="ghost"
          disabled={busy || (!addingConnection && inspectionStale)}
          onPress={addingConnection ? onCancelAddPhysical : onAddPhysical}
        >
          {translate(
            addingConnection ? "connections.cancel" : "connections.add",
          )}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    gap: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  scrollContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  emptyLabel: {
    fontSize: 12,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
});
