import { useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { isCustomLaboratoryIcon } from "../shared/contract";

export function LaboratoryCustomIconBadge({
  icon,
}: {
  readonly icon?: string;
}) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  if (!isCustomLaboratoryIcon(icon) || failedIcon === icon) {
    return null;
  }
  return (
    <View
      style={[
        styles.badge,
        {
          borderColor: colors.accent,
          backgroundColor: colors.surfaceRaised,
        },
      ]}
    >
      <Image
        source={{ uri: icon }}
        style={styles.preview}
        onError={() => setFailedIcon(icon)}
      />
      <Text style={[styles.label, { color: colors.text }]}>
        {translate("app.devicesPanel.profile.iconUpload.customSelected")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  preview: {
    width: 28,
    height: 28,
    borderRadius: 4,
  },
  label: {
    fontSize: 12,
  },
});
