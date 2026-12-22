import React from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Button, FrostedSceneSurface } from "@liyanlabs/plugin-ui";
import {
  SIMULATION_CAMERA_VIEWS,
  type SimulationCameraView,
} from "../shared/core/simulationSceneDisplay";
import type { SimulationOverlayAccessibilityProps } from "./SimulationHeaderDock";

export interface SimulationCameraToolbarProps {
  readonly overlayProps: SimulationOverlayAccessibilityProps;
  readonly view: SimulationCameraView;
  readonly hasSelection: boolean;
  readonly showGrid: boolean;
  readonly canConfigureRuntime: boolean;
  readonly allowLiveTwins: boolean;
  readonly laboratoryRunning: boolean;
  readonly hasSavedConnection: boolean;
  readonly connectingLaboratory: boolean;
  readonly connectLaboratoryError: boolean;
  readonly liveTwinCount: number;
  readonly showLiveLabTwins: boolean;
  readonly showRefresh: boolean;
  readonly refreshing: boolean;
  readonly onSelectView: (nextView: SimulationCameraView) => void;
  readonly onToggleGrid: () => void;
  readonly onConnectLaboratory: () => void;
  readonly onToggleLiveTwins: () => void;
  readonly onRefresh: () => void;
}

export function SimulationCameraToolbar({
  overlayProps,
  view,
  hasSelection,
  showGrid,
  canConfigureRuntime,
  allowLiveTwins,
  laboratoryRunning,
  hasSavedConnection,
  connectingLaboratory,
  connectLaboratoryError,
  liveTwinCount,
  showLiveLabTwins,
  showRefresh,
  refreshing,
  onSelectView,
  onToggleGrid,
  onConnectLaboratory,
  onToggleLiveTwins,
  onRefresh,
}: SimulationCameraToolbarProps) {
  const { t: translate } = useTranslation();

  return (
    <View {...overlayProps}>
      <FrostedSceneSurface style={styles.toolbar}>
        {SIMULATION_CAMERA_VIEWS.map((nextView) => (
          <Button
            key={nextView}
            size="sm"
            fullWidth={false}
            variant={view === nextView ? "secondary" : "ghost"}
            disabled={nextView === "focus" && !hasSelection}
            onPress={() => onSelectView(nextView)}
          >
            {translate(`capsule.simulation.camera.${nextView}`)}
          </Button>
        ))}
        <Button
          size="sm"
          fullWidth={false}
          variant={showGrid ? "secondary" : "ghost"}
          onPress={onToggleGrid}
        >
          {translate("capsule.simulation.grid")}
        </Button>
        {canConfigureRuntime &&
          allowLiveTwins &&
          !laboratoryRunning &&
          hasSavedConnection && (
            <Button
              size="sm"
              fullWidth={false}
              variant="secondary"
              loading={connectingLaboratory}
              disabled={connectingLaboratory}
              onPress={onConnectLaboratory}
            >
              {translate(
                connectingLaboratory
                  ? "capsule.simulation.liveTwins.connectingLiveLab"
                  : connectLaboratoryError
                    ? "capsule.simulation.liveTwins.connectLiveLabFailed"
                    : "capsule.simulation.liveTwins.connectLiveLab",
              )}
            </Button>
          )}
        {allowLiveTwins && liveTwinCount > 0 && (
          <Button
            size="sm"
            fullWidth={false}
            variant={showLiveLabTwins ? "secondary" : "ghost"}
            onPress={onToggleLiveTwins}
          >
            {translate(
              showLiveLabTwins
                ? "capsule.simulation.liveTwins.toggleHide"
                : "capsule.simulation.liveTwins.toggleShow",
            )}
          </Button>
        )}
        {showRefresh && (
          <Button
            size="sm"
            fullWidth={false}
            variant="ghost"
            loading={refreshing}
            onPress={onRefresh}
          >
            {translate("capsule.simulation.refresh")}
          </Button>
        )}
      </FrostedSceneSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    maxWidth: "100%",
    padding: 2,
  },
});
