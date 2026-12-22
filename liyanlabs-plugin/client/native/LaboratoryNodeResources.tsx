import { ProgressBar, useThemeColors } from "@liyanlabs/plugin-ui";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import type { OsdlWorkerStatus } from "../shared/contract";
import {
  laboratoryWorkerLoadFormatter,
  workerOsLabel,
} from "../shared/core/laboratoryDevices";

const panel = "app.devicesPanel";

export function LaboratoryNodeResources({
  workers,
  wide,
}: {
  workers?: readonly OsdlWorkerStatus[];
  wide: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { colors: themeColors, isDark } = useThemeColors();
  const readLoad = useMemo(
    () => laboratoryWorkerLoadFormatter(i18n.resolvedLanguage),
    [i18n.resolvedLanguage],
  );

  return (
    <View style={{ gap: 8 }}>
      <Text
        accessibilityRole="header"
        style={{ color: themeColors.text, fontWeight: "600" }}
      >
        {t(`${panel}.dashboard.nodeResources`)}
      </Text>
      {workers?.length ? (
        <View
          style={{
            flexDirection: wide ? "row" : "column",
            flexWrap: wide ? "wrap" : "nowrap",
            gap: 8,
          }}
        >
          {workers.map((worker) => {
            const {
              cpuRatio,
              cpuLabel,
              memoryRatio,
              memoryPercentLabel,
              memoryLabel,
            } = readLoad(worker);
            const osName = workerOsLabel(worker.os);
            const metrics = [
              {
                name: t(`${panel}.dashboard.cpu`, { defaultValue: "CPU" }),
                value: cpuLabel,
                detail: undefined,
                ratio: cpuRatio,
              },
              {
                name: t(`${panel}.dashboard.memory`),
                value: memoryPercentLabel,
                detail: memoryRatio !== undefined ? memoryLabel : undefined,
                ratio: memoryRatio,
              },
            ];
            return (
              <View
                key={worker.id}
                style={{
                  flexGrow: 1,
                  flexBasis: wide ? 216 : undefined,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  gap: 6,
                  borderWidth: 1,
                  borderRadius: 10,
                  borderColor: themeColors.separator,
                  backgroundColor: themeColors.surface,
                  opacity: worker.available ? 1 : 0.65,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      alignItems: "center",
                      flexShrink: 1,
                      gap: 6,
                    }}
                  >
                    <Text
                      style={{
                        color: themeColors.text,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {worker.id}
                    </Text>
                    {worker.control_plane && (
                      <View
                        testID="worker-control-plane-badge"
                        style={{
                          borderWidth: 1,
                          borderRadius: 4,
                          paddingHorizontal: 5,
                          paddingVertical: 1,
                          borderColor: isDark
                            ? "rgba(56, 189, 248, 0.38)"
                            : "rgba(2, 132, 199, 0.35)",
                          backgroundColor: isDark
                            ? "rgba(56, 189, 248, 0.14)"
                            : "rgba(2, 132, 199, 0.1)",
                        }}
                      >
                        <Text
                          style={{
                            color: isDark ? "#7dd3fc" : "#0369a1",
                            fontSize: 10,
                            fontWeight: "600",
                          }}
                        >
                          {t(`${panel}.dashboard.controlPlaneBadge`, {
                            defaultValue: "Control Plane",
                          })}
                        </Text>
                      </View>
                    )}
                    {osName && (
                      <View
                        style={{
                          borderRadius: 4,
                          paddingHorizontal: 5,
                          paddingVertical: 1,
                          backgroundColor: themeColors.surfaceRaised,
                        }}
                      >
                        <Text
                          style={{
                            color: themeColors.textSecondary,
                            fontSize: 10,
                          }}
                        >
                          {osName}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text
                    style={{
                      fontSize: 11,
                      color: worker.available
                        ? themeColors.success
                        : themeColors.textSecondary,
                    }}
                  >
                    {t(
                      `${panel}.${worker.available ? "onlineBadge" : "offlineBadge"}`,
                    )}
                  </Text>
                </View>
                <View
                  style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}
                >
                  {metrics.map(({ name, value, detail, ratio }) => (
                    <View
                      key={name}
                      style={{ flexGrow: 1, flexBasis: 106, gap: 4 }}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          gap: 4,
                        }}
                      >
                        <Text
                          style={{
                            color: themeColors.textSecondary,
                            fontSize: 11,
                          }}
                        >
                          {name}
                        </Text>
                        <Text
                          style={{
                            color: themeColors.text,
                            fontSize: 11,
                            fontWeight: "600",
                            fontVariant: ["tabular-nums"],
                          }}
                        >
                          {value}
                        </Text>
                      </View>
                      {ratio !== undefined && (
                        <ProgressBar
                          value={ratio * 100}
                          accessibilityLabel={`${worker.id} ${name}`}
                          tone="neutral"
                        />
                      )}
                      {detail && (
                        <Text
                          style={{
                            color: themeColors.textSecondary,
                            fontSize: 10,
                            fontVariant: ["tabular-nums"],
                          }}
                        >
                          {detail}
                        </Text>
                      )}
                    </View>
                  ))}
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={{ color: themeColors.textSecondary }}>
          {t(`${panel}.dashboard.nodeResourcesUnavailable`)}
        </Text>
      )}
    </View>
  );
}
