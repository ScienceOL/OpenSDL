import { Button, SvgXml, useThemeColors } from "@liyanlabs/plugin-ui";
import { Image, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import openSDLIcon from "../../assets/icon.png";

// The plugin bundle inlines the PNG. Native source tooling uses a Metro asset ID.
export const laboratoryIcon =
  typeof openSDLIcon === "string" ? openSDLIcon : undefined;
const logoSource = laboratoryIcon ? { uri: laboratoryIcon } : openSDLIcon;

const panel = "app.devicesPanel";
const icons = {
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  settings: '<path d="M4 7h16M4 17h16M9 4v6m6 4v6"/>',
  refresh:
    '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 7a7 7 0 0 1 11.55-.9L20 9M4 15l2.35 2.9A7 7 0 0 0 17.9 17"/>',
};

function HeaderIcon({ name }: { name: keyof typeof icons }) {
  const { colors } = useThemeColors();
  return (
    <SvgXml
      width={20}
      height={20}
      xml={`<svg viewBox="0 0 24 24" fill="none" stroke="${colors.text}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`}
    />
  );
}

export function LaboratoryHeader({
  name,
  description,
  connected = false,
  onSettings,
  showingSettings = false,
  onRefresh,
  refreshing = false,
}: {
  name: string;
  description: string;
  connected?: boolean;
  onSettings?: () => void;
  showingSettings?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const { t } = useTranslation();
  const { colors } = useThemeColors();
  return (
    <View
      style={[
        styles.header,
        { backgroundColor: colors.surface, borderColor: colors.separator },
      ]}
    >
      <View style={[styles.brand, { backgroundColor: colors.surfaceRaised }]}>
        <Image
          source={logoSource}
          style={styles.logo}
          resizeMode="contain"
          accessible={false}
        />
      </View>
      <View style={styles.identity}>
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          style={[styles.title, { color: colors.text }]}
        >
          {name}
        </Text>
        <View style={styles.status}>
          {connected && (
            <View style={[styles.dot, { backgroundColor: colors.success }]} />
          )}
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            {description}
          </Text>
        </View>
      </View>
      {onRefresh && (
        <Button
          variant="ghost"
          fullWidth={false}
          style={styles.action}
          accessibilityLabel={t(`${panel}.refresh`)}
          icon={<HeaderIcon name="refresh" />}
          onPress={onRefresh}
          loading={refreshing}
        />
      )}
      {onSettings && (
        <Button
          variant="secondary"
          fullWidth={false}
          style={styles.action}
          accessibilityLabel={t(
            `${panel}.${showingSettings ? "labServer.backToDevices" : "viewSettings"}`,
          )}
          icon={<HeaderIcon name={showingSettings ? "close" : "settings"} />}
          onPress={onSettings}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  brand: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  logo: { width: 34, height: 34 },
  identity: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 20, fontWeight: "700", letterSpacing: -0.5 },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  caption: { fontSize: 12, flexShrink: 1 },
  action: { width: 44, paddingHorizontal: 0 },
});
