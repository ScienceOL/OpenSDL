import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import {
  Button,
  FrostedSceneSurface,
  Select,
  useThemeColors,
} from "@liyanlabs/plugin-ui";
import type { SceneArchiveSummary } from "../shared/contract";
import type { SimulationLifecycleState } from "../shared/core/simulationSelection";
import { SimulationEnvironmentControls } from "./SimulationEnvironmentControls";
import { simulationStyles as simStyles } from "./simulationStyles";

export interface SimulationOverlayAccessibilityProps {
  readonly pointerEvents: "none" | "box-none";
  readonly accessibilityElementsHidden: boolean;
  readonly importantForAccessibility: "no-hide-descendants" | "auto";
}

export interface SimulationHeaderDockProps {
  readonly overlayProps: SimulationOverlayAccessibilityProps;
  readonly headerTitle: string;
  readonly statusLine: string;
  readonly scenes: readonly SceneArchiveSummary[];
  readonly activeSceneSummary: SceneArchiveSummary | null;
  readonly lifecycleState: SimulationLifecycleState;
  readonly sceneManagementLocked: boolean;
  readonly canDeleteActiveScene: boolean;
  readonly canOperate: boolean;
  readonly canManage: boolean;
  readonly hasScene: boolean;
  readonly hasInstruments: boolean;
  readonly pending: boolean;
  readonly loading: boolean;
  readonly dirty: boolean;
  readonly revisionConflict: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly hubOpen: boolean;
  readonly canReset: boolean;
  readonly panelOpen: boolean;
  readonly onSelectScene: (sceneId: string) => void;
  readonly onOpenCreate: () => void;
  readonly onOpenClone: (scene: SceneArchiveSummary) => void;
  readonly onOpenEdit: (scene: SceneArchiveSummary) => void;
  readonly onOpenDelete: (scene: SceneArchiveSummary) => void;
  readonly onEnterLayoutMode: () => void;
  readonly onSaveLayout: () => void;
  readonly onDiscardLayout: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onBuild: () => void;
  readonly onStart: () => void;
  readonly onStop: () => void;
  readonly onReset: () => void;
  readonly onRequestStopToEdit: () => void;
  readonly onToggleDevices: () => void;
}

export function SimulationHeaderDock({
  overlayProps,
  headerTitle,
  statusLine,
  scenes,
  activeSceneSummary,
  lifecycleState,
  sceneManagementLocked,
  canDeleteActiveScene,
  canOperate,
  canManage,
  hasScene,
  hasInstruments,
  pending,
  loading,
  dirty,
  revisionConflict,
  canUndo,
  canRedo,
  hubOpen,
  canReset,
  panelOpen,
  onSelectScene,
  onOpenCreate,
  onOpenClone,
  onOpenEdit,
  onOpenDelete,
  onEnterLayoutMode,
  onSaveLayout,
  onDiscardLayout,
  onUndo,
  onRedo,
  onBuild,
  onStart,
  onStop,
  onReset,
  onRequestStopToEdit,
  onToggleDevices,
}: SimulationHeaderDockProps) {
  const { t: translate } = useTranslation();
  const { colors: themeColors } = useThemeColors();

  return (
    <View {...overlayProps} style={styles.header}>
      <FrostedSceneSurface style={styles.identity}>
        <Text style={[simStyles.subtitle, { color: themeColors.text }]}>
          {headerTitle}
        </Text>
        <Text style={[simStyles.text, { color: themeColors.textSecondary }]}>
          {statusLine}
        </Text>
        {scenes.length > 0 && (
          <View testID="scene-archive-controls" style={styles.sceneControls}>
            <Select
              label={translate("capsule.simulation.scenes.label")}
              value={activeSceneSummary?.id ?? ""}
              disabled={!canOperate || sceneManagementLocked}
              options={scenes.map((sceneItem) => ({
                value: sceneItem.id,
                label: `${sceneItem.name} · ${translate("capsule.simulation.scenes.instrumentCount", { count: sceneItem.instrument_count })}`,
              }))}
              onChange={onSelectScene}
            />
            {canManage && (
              <View style={styles.sceneActionRow}>
                <Button
                  size="sm"
                  fullWidth={false}
                  variant="ghost"
                  disabled={sceneManagementLocked}
                  onPress={onOpenCreate}
                >
                  {translate("capsule.simulation.scenes.createAction")}
                </Button>
                {activeSceneSummary && (
                  <>
                    <Button
                      size="sm"
                      fullWidth={false}
                      variant="ghost"
                      disabled={sceneManagementLocked}
                      onPress={() => onOpenClone(activeSceneSummary)}
                    >
                      {translate("capsule.simulation.scenes.cloneAction")}
                    </Button>
                    <Button
                      size="sm"
                      fullWidth={false}
                      variant="ghost"
                      disabled={sceneManagementLocked}
                      onPress={() => onOpenEdit(activeSceneSummary)}
                    >
                      {translate("capsule.simulation.scenes.editAction")}
                    </Button>
                    <Button
                      size="sm"
                      fullWidth={false}
                      variant="ghost"
                      disabled={!canDeleteActiveScene}
                      onPress={() => onOpenDelete(activeSceneSummary)}
                    >
                      {translate("capsule.simulation.scenes.deleteAction")}
                    </Button>
                  </>
                )}
              </View>
            )}
            {lifecycleState !== "stopped" && (
              <Text
                style={[simStyles.text, { color: themeColors.textSecondary }]}
              >
                {translate("capsule.simulation.scenes.runningDisabledHint")}
              </Text>
            )}
          </View>
        )}
      </FrostedSceneSurface>
      <FrostedSceneSurface style={styles.toolbar}>
        <SimulationEnvironmentControls
          lifecycleState={lifecycleState}
          canOperate={canOperate}
          canManage={canManage}
          hasScene={hasScene}
          hasInstruments={hasInstruments}
          pending={pending}
          loading={loading}
          dirty={dirty}
          revisionConflict={revisionConflict}
          canUndo={canUndo}
          canRedo={canRedo}
          hubOpen={hubOpen}
          canReset={canReset}
          onEnterLayoutMode={onEnterLayoutMode}
          onSaveLayout={onSaveLayout}
          onDiscardLayout={onDiscardLayout}
          onUndo={onUndo}
          onRedo={onRedo}
          onBuild={onBuild}
          onStart={onStart}
          onStop={onStop}
          onReset={onReset}
          onRequestStopToEdit={onRequestStopToEdit}
        />
        <Button
          size="sm"
          fullWidth={false}
          variant={panelOpen ? "secondary" : "ghost"}
          onPress={onToggleDevices}
        >
          {translate("capsule.simulation.deviceList")}
        </Button>
      </FrostedSceneSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  identity: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 6,
  },
  sceneControls: {
    gap: 6,
  },
  sceneActionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  toolbar: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    maxWidth: "100%",
    padding: 2,
  },
});
