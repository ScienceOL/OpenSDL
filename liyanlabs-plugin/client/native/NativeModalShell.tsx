import { useCallback, useEffect, type ReactNode } from "react";
import { BackHandler, Platform, StyleSheet, View } from "react-native";
import { Pressable, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";

export interface NativeModalShellProps {
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly backdropTestID: string;
  readonly dialogTestID: string;
  readonly compact?: boolean;
  readonly children: ReactNode;
}

export function NativeModalShell({
  busy,
  onClose,
  backdropTestID,
  dialogTestID,
  compact = false,
  children,
}: NativeModalShellProps) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();

  const dismiss = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        dismiss();
        return true;
      },
    );
    return () => subscription.remove();
  }, [dismiss]);

  return (
    <View
      style={[StyleSheet.absoluteFill, styles.backdrop]}
      onAccessibilityEscape={dismiss}
    >
      <Pressable
        accessibilityLabel={translate("connections.cancel")}
        feedback="none"
        testID={backdropTestID}
        onPress={dismiss}
        style={StyleSheet.absoluteFill}
      >
        {null}
      </Pressable>
      <View
        testID={dialogTestID}
        style={[
          styles.card,
          compact && styles.compactCard,
          {
            backgroundColor: colors.bg,
            borderColor: colors.separatorStrong ?? colors.separator,
          },
        ]}
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    zIndex: 40,
  },
  card: {
    width: "100%",
    maxWidth: 460,
    maxHeight: "88%",
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  compactCard: {
    maxWidth: 380,
  },
});
