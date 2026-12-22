import { StyleSheet, Text } from "react-native";
import {
  Button,
  FrostedSceneSurface,
  useThemeColors,
} from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { simulationStyles as simStyles } from "./simulationStyles";

export interface SimulationAlertBannersProps {
  readonly otherSceneRunningName: string | null;
  readonly scenesError: boolean;
  readonly onRetryScenes: () => void;
  readonly revisionConflict: boolean;
  readonly reloadDisabled: boolean;
  readonly onReloadLatest: () => void;
  readonly environmentFailed: boolean;
  readonly environmentErrorMessage?: string;
  readonly canRetryEnvironment: boolean;
  readonly onRetryEnvironment: () => void;
}

export function SimulationAlertBanners({
  otherSceneRunningName,
  scenesError,
  onRetryScenes,
  revisionConflict,
  reloadDisabled,
  onReloadLatest,
  environmentFailed,
  environmentErrorMessage,
  canRetryEnvironment,
  onRetryEnvironment,
}: SimulationAlertBannersProps) {
  const { t: translate } = useTranslation();
  const { colors: themeColors } = useThemeColors();
  return (
    <>
      {otherSceneRunningName && (
        <FrostedSceneSurface style={styles.banner}>
          <Text
            accessibilityLiveRegion="polite"
            style={[simStyles.text, { color: themeColors.text }]}
          >
            {translate("capsule.simulation.lifecycle.otherLabRunningBanner", {
              name: otherSceneRunningName,
            })}
          </Text>
        </FrostedSceneSurface>
      )}
      {scenesError && (
        <FrostedSceneSurface
          style={styles.banner}
          testID="simulation-scenes-error"
        >
          <Text
            accessibilityRole="alert"
            style={[simStyles.text, { color: themeColors.error }]}
          >
            {translate("capsule.simulation.scenes.loadError")}
          </Text>
          <Button
            size="sm"
            fullWidth={false}
            variant="ghost"
            onPress={onRetryScenes}
          >
            {translate("common.tryAgain")}
          </Button>
        </FrostedSceneSurface>
      )}
      {revisionConflict && (
        <FrostedSceneSurface
          style={styles.banner}
          testID="simulation-revision-conflict-banner"
        >
          <Text
            accessibilityRole="alert"
            style={[simStyles.text, { color: themeColors.error }]}
          >
            {translate("capsule.simulation.lifecycle.revisionConflict")}
          </Text>
          <Button
            size="sm"
            fullWidth={false}
            variant="secondary"
            disabled={reloadDisabled}
            onPress={onReloadLatest}
          >
            {translate("capsule.simulation.lifecycle.reloadLatest")}
          </Button>
        </FrostedSceneSurface>
      )}
      {environmentFailed && (
        <FrostedSceneSurface style={styles.banner}>
          <Text
            accessibilityRole="alert"
            style={[simStyles.text, { color: themeColors.error }]}
          >
            {environmentErrorMessage ||
              translate("capsule.simulation.builder.unavailable")}
          </Text>
          {canRetryEnvironment && (
            <Button
              size="sm"
              fullWidth={false}
              variant="ghost"
              onPress={onRetryEnvironment}
            >
              {translate("capsule.simulation.refresh")}
            </Button>
          )}
        </FrostedSceneSurface>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  banner: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 2,
  },
});
