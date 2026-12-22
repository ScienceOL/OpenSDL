import { StyleSheet, Text, View } from "react-native";
import {
  Button,
  FrostedSceneSurface,
  Pressable,
  useThemeColors,
} from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import {
  resolveSimulationConfirmCopy,
  type PendingSimulationConfirm,
} from "../shared/hooks/useSimulationLifecycleController";
import { simulationStyles as simStyles } from "./simulationStyles";

export interface SimulationConfirmOverlayProps {
  readonly confirmDialog: PendingSimulationConfirm | null;
  readonly busy: boolean;
  readonly error: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function SimulationConfirmOverlay({
  confirmDialog,
  busy,
  error,
  onCancel,
  onConfirm,
}: SimulationConfirmOverlayProps) {
  const { t: translate } = useTranslation();
  const { colors: themeColors } = useThemeColors();
  const confirmCopy = resolveSimulationConfirmCopy(confirmDialog, translate);
  if (!confirmCopy) return null;
  return (
    <View
      pointerEvents="box-none"
      onAccessibilityEscape={() => {
        if (!busy) onCancel();
      }}
      style={[StyleSheet.absoluteFill, styles.confirmOverlay]}
    >
      <Pressable
        accessibilityLabel={translate("common.cancel")}
        feedback="none"
        testID="simulation-confirm-backdrop"
        onPress={() => {
          if (!busy) onCancel();
        }}
        style={StyleSheet.absoluteFill}
      >
        {null}
      </Pressable>
      <FrostedSceneSurface
        style={styles.confirmCard}
        transition
        testID={confirmCopy.testID}
      >
        <Text style={[simStyles.subtitle, { color: themeColors.text }]}>
          {confirmCopy.title}
        </Text>
        <Text style={[simStyles.text, { color: themeColors.textSecondary }]}>
          {confirmCopy.description}
        </Text>
        {Boolean(error) && (
          <Text
            accessibilityRole="alert"
            style={[simStyles.text, { color: themeColors.error }]}
          >
            {error}
          </Text>
        )}
        <View style={simStyles.row}>
          <Button size="sm" variant="ghost" disabled={busy} onPress={onCancel}>
            {translate("common.cancel")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={busy}
            disabled={busy}
            onPress={onConfirm}
          >
            {confirmCopy.confirmLabel}
          </Button>
        </View>
      </FrostedSceneSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  confirmOverlay: {
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  confirmCard: {
    width: "100%",
    maxWidth: 400,
    padding: 14,
    gap: 10,
  },
});
