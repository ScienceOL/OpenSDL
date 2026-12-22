import { useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import {
  Pressable,
  spacing,
  typography,
  useThemeColors,
} from "@liyanlabs/plugin-ui";
import {
  connectionGuideKey,
  connectionGuides,
  type ConnectionMode,
} from "../shared/connectionPresentation";
import { useOpenSDL } from "../shared/runtime";

export function ConnectionGuide({ mode }: { mode: ConnectionMode }) {
  const { t } = useTranslation();
  const { colors } = useThemeColors();
  const { backendUrl } = useOpenSDL().environment;
  const [openHost, setOpenHost] = useState<ConnectionMode>();
  const { key, sections } = connectionGuides[mode];
  const guide = `${connectionGuideKey}.${key}`;
  const hostExpanded = openHost === mode;
  const heading = [typography.bodySemibold, { color: colors.text }];
  const secondary = { color: colors.textSecondary };

  return (
    <View style={{ gap: spacing.md }}>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "flex-start",
          gap: spacing.sm,
        }}
      >
        {sections.map(({ side, steps }) => (
          <View
            key={side ?? "local"}
            style={{
              flexGrow: 1,
              flexShrink: 1,
              flexBasis: 240,
              gap: spacing.sm,
              minWidth: 0,
              ...(side && {
                paddingHorizontal: spacing.md,
                paddingBottom:
                  side === "host" && !hostExpanded ? 0 : spacing.md,
                borderRadius: spacing.md,
                borderWidth: 1,
                borderColor: colors.separator,
                backgroundColor: colors.surface,
              }),
            }}
          >
            {side === "host" && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: hostExpanded }}
                onPress={() => setOpenHost(hostExpanded ? undefined : mode)}
                style={{
                  minHeight: 44,
                  gap: spacing.sm,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text style={[heading, { flexShrink: 1 }]}>
                  {t(`${guide}.hostTitle`)}
                </Text>
                <Text accessible={false} style={secondary}>
                  {hostExpanded ? "▴" : "▾"}
                </Text>
              </Pressable>
            )}
            {side === "client" && (
              <Text
                accessibilityRole="header"
                style={[heading, { paddingTop: spacing.md }]}
              >
                {t(`${guide}.clientTitle`)}
              </Text>
            )}
            {(side !== "host" || hostExpanded) &&
              steps.map(({ id: step, commands, expires }) => (
                <View key={step} style={{ gap: spacing.xs }}>
                  <Text style={heading}>{t(`${guide}.${step}Title`)}</Text>
                  <Text style={secondary}>{t(`${guide}.${step}Hint`)}</Text>
                  {commands?.(backendUrl).map((command) => (
                    <Text
                      key={command}
                      selectable
                      style={{
                        color: colors.text,
                        padding: spacing.sm,
                        borderRadius: spacing.sm,
                        backgroundColor: colors.bg,
                      }}
                    >
                      {command}
                    </Text>
                  ))}
                  {expires && (
                    <Text style={secondary}>{t(`${guide}.expired`)}</Text>
                  )}
                </View>
              ))}
          </View>
        ))}
      </View>
    </View>
  );
}
