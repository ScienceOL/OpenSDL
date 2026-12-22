import React, { useCallback, useEffect, useState } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useTranslation } from "react-i18next";
import {
  Button,
  FrostedScene,
  FrostedSceneSurface,
  Pressable,
  useReducedMotion,
  useThemeColors,
} from "@liyanlabs/plugin-ui";
import { isOperationCancelled } from "../shared/cancellation";
import type { HubConfigSnapshot } from "../shared/contract";
import { translateRuntimeFailure } from "../shared/core/runtimeError";
import {
  deriveSimulationViewModel,
  resolveSimulationSelectionKind,
  type SimulationEntitySource,
} from "../shared/core/simulationSelection";
import type { LiveTwinSceneEntity } from "../shared/core/liveLabSimulation";
import { useLiveLabTwins } from "../shared/hooks/useLiveLabTwins";
import { useSceneArchiveDialogs } from "../shared/hooks/useSceneArchiveDialogs";
import { useScenes } from "../shared/hooks/useScenes";
import { useSimulationDraft } from "../shared/hooks/useSimulationDraft";
import { useSimulationLifecycleController } from "../shared/hooks/useSimulationLifecycleController";
import { useSimulationWorld } from "../shared/hooks/useSimulationWorld";
import { useSimulationEnvironment } from "../shared/hooks/useSimulationEnvironment";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import {
  instrumentName,
  type SimulationCameraView,
} from "../shared/core/simulationSceneDisplay";
import { SceneArchiveModals } from "./SceneArchiveModals";
import { SimulationAlertBanners } from "./SimulationAlertBanners";
import { SimulationCameraToolbar } from "./SimulationCameraToolbar";
import { SimulationConfirmOverlay } from "./SimulationConfirmOverlay";
import { SimulationDeviceList } from "./SimulationDeviceList";
import { SimulationEnvironmentBuilder } from "./SimulationEnvironmentBuilder";
import { SimulationHeaderDock } from "./SimulationHeaderDock";
import { SimulationSceneView } from "./SimulationSceneView";
import { useCatalogDrag } from "./useCatalogDrag";
import { SimulationInspector } from "./SimulationInspector";
import { SimulationLiveTwinInspector } from "./SimulationLiveTwinInspector";
import { SimulationHubModels } from "./SimulationHubModels";
import { simulationStyles as simStyles } from "./simulationStyles";

type Panel = "devices" | "instrument" | "hub" | null;
const EMPTY_LIVE_TWINS: LiveTwinSceneEntity[] = [];

export interface SimulationTabProps {
  readonly hasPhysical: boolean;
  readonly profileId?: string | null;
  readonly hub?: HubConfigSnapshot | null;
}

export function SimulationTab({
  hasPhysical,
  profileId = null,
  hub = null,
}: SimulationTabProps) {
  const { t: translate, i18n } = useTranslation();
  const { colors: themeColors, isDark } = useThemeColors();
  const reducedMotion = useReducedMotion();
  const access = useOpenSDLAccess();
  const scenes = useScenes({ enabled: true, profileId });
  const [sceneSelectError, setSceneSelectError] = useState("");
  const sceneDialogs = useSceneArchiveDialogs({
    scenesController: scenes,
    onCreated: () => setSceneSelectError(""),
    onUpdated: () => setSceneSelectError(""),
    onDeleted: () => setSceneSelectError(""),
  });
  const activeSceneId = scenes.activeScene?.id ?? scenes.activeSceneId ?? null;
  const draft = useSimulationDraft(activeSceneId);
  const environment = useSimulationEnvironment(
    activeSceneId,
    draft.editing ? draft.draftScene?.room : undefined,
    { enabled: true },
  );
  const [panel, setPanel] = useState<Panel>(null);
  const [selectedSavedId, setSelectedSavedId] = useState<string | null>(null);
  const [selectedSavedSource, setSelectedSavedSource] =
    useState<SimulationEntitySource | null>(null);
  const openHubPanel = useCallback(() => setPanel("hub"), []);
  const closeHubPanel = useCallback(
    () => setPanel((current) => (current === "hub" ? null : current)),
    [],
  );
  const handleSceneChanged = useCallback(() => {
    setPanel((current) =>
      current === "hub" || current === "instrument" ? null : current,
    );
    setSelectedSavedId(null);
    setSelectedSavedSource(null);
  }, []);
  const controller = useSimulationLifecycleController({
    hasPhysical,
    scenes,
    draft,
    environment,
    translate,
    onOpenHub: openHubPanel,
    onCloseHub: closeHubPanel,
    onSceneChanged: handleSceneChanged,
  });
  const world = useSimulationWorld(true, !controller.isThisSceneRunning);
  const liveTwins = useLiveLabTwins(
    controller.activeRoom?.layout,
    controller.allowLiveTwins,
    { pollRuntimeInspection: false },
  );
  const visibleTwins =
    controller.allowLiveTwins && liveTwins.showLiveLabTwins
      ? liveTwins.twins
      : EMPTY_LIVE_TWINS;
  const catalogDrag = useCatalogDrag(
    world.installationId,
    controller.editing && panel === "hub" && !controller.actionBusy,
    controller.activeScene?.revision,
  );
  const hasPanel = panel !== null;
  const { confirmDialog, cancelConfirmDialog } = controller;
  const hasSceneModal =
    access.canManage &&
    (sceneDialogs.dialogState !== null || sceneDialogs.deleteTarget !== null);
  const hasOverlay = hasPanel || confirmDialog !== null || hasSceneModal;
  const hasTabBackOverlay = hasPanel || confirmDialog !== null;
  useEffect(() => {
    if (!hasTabBackOverlay || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (confirmDialog !== null) {
          cancelConfirmDialog();
          return true;
        }
        setPanel(null);
        return true;
      },
    );
    return () => subscription.remove();
  }, [hasTabBackOverlay, confirmDialog, cancelConfirmDialog]);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<SimulationCameraView>("overview");
  const [viewRevision, setViewRevision] = useState(0);
  const [showGrid, setShowGrid] = useState(false);
  const available = world.available;
  const viewModel = deriveSimulationViewModel({
    runtimeState: controller.effectiveRuntimeState,
    editing: controller.editing,
    scene: controller.savedScene,
    draftScene: draft.draftScene,
    previews: environment.previews,
    draftPreviews: draft.draftPreviews,
    pendingEnvironment: environment.mutation.variables?.environment,
    mutationPending: environment.mutation.isPending,
    roomError: environment.room.isError,
    worldAvailable: available,
    worldEntities: world.entities,
    selectedWorldEntity: world.selectedEntity,
    commandPending: world.command.isPending,
    devicesPending: world.devicesQuery.isPending,
    devicesSuccess: world.devicesQuery.isSuccess,
    devicesError: world.devicesQuery.isError,
    selectedSceneId: selectedSavedId,
    selectedSceneSource: selectedSavedSource,
    visibleTwins,
  });
  useEffect(() => {
    if (viewModel.lifecycleState !== "editing") {
      setPanel((current) => (current === "hub" ? null : current));
    }
  }, [viewModel.lifecycleState]);

  const selectedTarget = viewModel.selectedTarget;
  const selectedInstrument = viewModel.selectedInstrument;
  const canEditSelected =
    Boolean(controller.activeScene) &&
    viewModel.lifecycleState === "editing" &&
    selectedTarget !== null &&
    selectedTarget.kind !== "live-twin" &&
    !controller.actionBusy;
  const inspector = panel === "instrument" && selectedTarget !== null;
  const language = i18n.resolvedLanguage?.split("-")[0];

  function selectDevice(entityId: string, source?: SimulationEntitySource) {
    const selectionKind = resolveSimulationSelectionKind(entityId, {
      running: viewModel.running,
      visibleTwins,
      worldEntities: world.entities,
      scene: controller.activeScene,
      preferredSource: source,
    });
    if (selectionKind === null) {
      return;
    }
    if (selectionKind === "live-twin") {
      if (world.selectedEntity) {
        world.selectDevice(null);
      }
      setSelectedSavedSource("live-twin");
    } else if (selectionKind === "running") {
      world.selectDevice(entityId);
      setSelectedSavedSource("simulation");
    } else {
      setSelectedSavedSource("simulation");
    }
    setSelectedSavedId(entityId);
    setPanel((current) => (current === "hub" ? current : "instrument"));
  }

  function handleEditSelected(action: "rotate" | "remove") {
    if (
      viewModel.lifecycleState !== "editing" ||
      !selectedTarget ||
      selectedTarget.kind === "live-twin"
    ) {
      return;
    }
    if (action === "rotate") {
      draft.rotateInstrument(selectedTarget.entity.id, Math.PI / 2);
      return;
    }
    draft.removeInstrument(selectedTarget.entity.id);
    setSelectedSavedId(null);
    setSelectedSavedSource(null);
    setPanel("devices");
  }

  function handleMoveInstrument(
    entityId: string,
    position: [number, number, number],
    _revision: number,
  ) {
    if (viewModel.lifecycleState !== "editing") return;
    if (!viewModel.sceneEntities.some((entity) => entity.id === entityId)) {
      return;
    }
    draft.moveInstrument(entityId, position);
  }

  const backgroundOverlayProps = {
    pointerEvents: hasOverlay ? ("none" as const) : ("box-none" as const),
    accessibilityElementsHidden: hasOverlay,
    importantForAccessibility: hasOverlay
      ? ("no-hide-descendants" as const)
      : ("auto" as const),
  };

  const hubModelsNode =
    viewModel.editing && selectedInstrument ? (
      <SimulationHubModels
        key={selectedInstrument.id}
        instrument={selectedInstrument}
        disabled={viewModel.modelReplaceDisabled}
        onApply={async (asset) => {
          draft.replaceInstrumentAsset(selectedInstrument.id, asset);
        }}
      />
    ) : null;

  function renderPanelBody() {
    if (inspector && selectedTarget?.kind === "live-twin") {
      return (
        <SimulationLiveTwinInspector
          key={selectedTarget.twin.id}
          twin={selectedTarget.twin}
        />
      );
    }
    if (inspector && selectedTarget?.kind === "running") {
      return (
        <SimulationInspector
          key={selectedTarget.entity.id}
          entity={selectedTarget.entity}
          available={viewModel.deviceAvailable}
          disabled={viewModel.actionDisabled}
          canOperate={access.canOperate}
          feedback={world.feedback}
          onSubmit={world.dispatchAction}
          actionName={world.selectedActionName}
          onSelectAction={world.selectAction}
        >
          {null}
        </SimulationInspector>
      );
    }
    if (inspector && selectedTarget?.kind === "saved") {
      return (
        <View style={{ gap: 10 }}>
          <Text style={[simStyles.subtitle, { color: themeColors.text }]}>
            {instrumentName(translate, selectedTarget.entity)}
          </Text>
          <Text style={[simStyles.text, { color: themeColors.textSecondary }]}>
            {translate(
              viewModel.editing
                ? "capsule.simulation.stoppedEditingHint"
                : "capsule.simulation.lifecycle.stoppedReadOnlyHint",
            )}
          </Text>
          {hubModelsNode}
        </View>
      );
    }
    return (
      <SimulationDeviceList
        entities={viewModel.listEntities}
        liveTwins={visibleTwins}
        running={viewModel.running}
        available={available}
        selectedId={viewModel.activeSelectedId}
        selectedSource={viewModel.activeSelectedSource}
        onSelect={selectDevice}
      />
    );
  }

  const hubOpen = panel === "hub";
  const headerTitle =
    (controller.editing ? draft.draftScene?.name : undefined) ??
    controller.activeSceneSummary?.name ??
    controller.activeScene?.name ??
    translate("capsule.simulation.title");
  const statusLine = [
    translate(
      viewModel.editing
        ? "capsule.simulation.lifecycle.editing"
        : `capsule.simulation.${viewModel.emptyRoom ? "emptyBench" : viewModel.running && available ? "online" : "offline"}`,
    ),
    translate("capsule.simulation.instrumentCount", {
      count: viewModel.sceneEntities.length,
    }),
    ...(controller.allowLiveTwins && liveTwins.twins.length > 0
      ? [
          translate("capsule.simulation.liveTwins.badge", {
            count: liveTwins.twins.length,
          }),
        ]
      : []),
    ...(draft.dirty
      ? [translate("capsule.simulation.lifecycle.unsavedBadge")]
      : []),
  ].join(" · ");
  const sceneManagementLocked =
    viewModel.lifecycleState !== "stopped" ||
    scenes.busy ||
    controller.actionBusy;
  const activeSceneSummary = scenes.activeScene;
  const canDeleteActiveScene =
    Boolean(activeSceneSummary) &&
    scenes.scenes.length > 1 &&
    !sceneManagementLocked;
  const handleSelectScene = useCallback(
    (nextSceneId: string) => {
      if (
        !access.canOperate ||
        nextSceneId === activeSceneId ||
        sceneManagementLocked
      ) {
        return;
      }
      setSceneSelectError("");
      void scenes.selectScene(nextSceneId).catch((caughtError) => {
        if (!isOperationCancelled(caughtError)) {
          setSceneSelectError(
            translateRuntimeFailure(
              caughtError,
              "capsule.simulation.scenes.selectError",
              translate,
            ),
          );
        }
      });
    },
    [access.canOperate, activeSceneId, sceneManagementLocked, scenes, translate],
  );

  return (
    <View
      ref={catalogDrag.viewport}
      collapsable={false}
      testID="simulation-tab"
      style={[styles.root, { backgroundColor: themeColors.bg }]}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
        catalogDrag.measure();
      }}
      onTouchStart={(event) => {
        if (event.nativeEvent.touches.length > 1) catalogDrag.cancel();
      }}
      onTouchMove={(event) => catalogDrag.update(event, "move")}
      onTouchEnd={(event) => catalogDrag.update(event, "end")}
      onTouchCancel={catalogDrag.cancel}
    >
      <FrostedScene
        scene={
          controller.activeScene ? (
            <SimulationSceneView
              ownerId={world.installationId}
              catalogInput={catalogDrag.send}
              onCatalogDrop={catalogDrag.finish}
              room={controller.activeRoom}
              placementRevision={
                viewModel.placementReady &&
                (panel === null || panel === "instrument")
                  ? controller.activeScene.revision
                  : undefined
              }
              onMove={handleMoveInstrument}
              entities={viewModel.sceneEntities}
              liveTwins={visibleTwins}
              selectedId={viewModel.activeSelectedId}
              selectedSource={viewModel.activeSelectedSource}
              onSelect={selectDevice}
              onModelAction={(entityId, command) => {
                if (
                  access.canOperate &&
                  !viewModel.actionDisabled &&
                  selectedTarget?.kind === "running" &&
                  selectedTarget.entity.id === entityId
                )
                  void world.dispatchAction(command.action, command.params);
              }}
              available={available}
              language={
                language === "zh" || language === "ja" ? language : "en"
              }
              dark={isDark}
              reducedMotion={reducedMotion}
              view={view}
              viewRevision={viewRevision}
              showGrid={showGrid}
            />
          ) : null
        }
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          enabled={panel !== null}
          pointerEvents="box-none"
          style={StyleSheet.absoluteFillObject}
        >
          {(panel === "devices" || panel === "hub") && (
            <Pressable
              accessibilityLabel={translate("common.close")}
              feedback="none"
              testID="simulation-backdrop"
              onPress={() => setPanel(null)}
              style={StyleSheet.absoluteFill}
            >
              {null}
            </Pressable>
          )}
          <View pointerEvents="box-none" style={styles.viewportOverlays}>
            {panel !== "hub" && (
              <View pointerEvents="box-none" style={styles.dock}>
                <SimulationHeaderDock
                  overlayProps={backgroundOverlayProps}
                  headerTitle={headerTitle}
                  statusLine={statusLine}
                  scenes={scenes.scenes}
                  activeSceneSummary={activeSceneSummary}
                  lifecycleState={viewModel.lifecycleState}
                  sceneManagementLocked={sceneManagementLocked}
                  canDeleteActiveScene={canDeleteActiveScene}
                  canOperate={access.canOperate}
                  canManage={access.canManage}
                  hasScene={Boolean(controller.savedScene)}
                  hasInstruments={Boolean(
                    controller.savedScene?.instruments.length,
                  )}
                  pending={controller.actionBusy}
                  loading={
                    environment.status.isPending ||
                    environment.environment.isPending
                  }
                  dirty={draft.dirty}
                  revisionConflict={controller.revisionConflict}
                  canUndo={draft.canUndo}
                  canRedo={draft.canRedo}
                  hubOpen={hubOpen}
                  canReset={controller.canReset}
                  panelOpen={Boolean(panel)}
                  onSelectScene={handleSelectScene}
                  onOpenCreate={sceneDialogs.openCreate}
                  onOpenClone={sceneDialogs.openClone}
                  onOpenEdit={sceneDialogs.openEdit}
                  onOpenDelete={sceneDialogs.openDelete}
                  onEnterLayoutMode={controller.enterLayoutMode}
                  onSaveLayout={controller.saveLayout}
                  onDiscardLayout={controller.requestDiscardLayout}
                  onUndo={draft.undo}
                  onRedo={draft.redo}
                  onBuild={() => {
                    if (!viewModel.editing) return;
                    environment.mutation.reset();
                    setPanel("hub");
                  }}
                  onStart={controller.requestStart}
                  onStop={controller.stopSimulation}
                  onReset={controller.resetSimulation}
                  onRequestStopToEdit={controller.requestStopToEdit}
                  onToggleDevices={() => setPanel(panel ? null : "devices")}
                />
                {!hasOverlay && (
                  <SimulationAlertBanners
                    otherSceneRunningName={
                      controller.otherSceneRunning
                        ? (controller.runningSceneName ??
                          controller.runningSceneId)
                        : null
                    }
                    scenesError={scenes.query.isError}
                    onRetryScenes={() => void scenes.query.refetch()}
                    revisionConflict={controller.revisionConflict}
                    reloadDisabled={
                      controller.actionBusy ||
                      environment.environment.isFetching
                    }
                    onReloadLatest={() => void controller.reloadLatestScene()}
                    environmentFailed={
                      controller.environmentFailed || Boolean(sceneSelectError)
                    }
                    environmentErrorMessage={
                      sceneSelectError || controller.builderError
                    }
                    canRetryEnvironment={
                      environment.status.isError ||
                      environment.environment.isError
                    }
                    onRetryEnvironment={() => {
                      void Promise.all([
                        environment.status.refetch(),
                        environment.environment.refetch(),
                      ]);
                    }}
                  />
                )}
                <View
                  pointerEvents="box-none"
                  style={[
                    styles.panelDock,
                    width >= 640 && styles.panelDockWide,
                  ]}
                >
                  {panel && (
                    <FrostedSceneSurface
                      style={[
                        styles.devicePanel,
                        width >= 640 && styles.devicePanelWide,
                      ]}
                      transition
                      testID="simulation-instrument-panel"
                    >
                      <View style={styles.panelHeading}>
                        {inspector ? (
                          <Button
                            size="sm"
                            fullWidth={false}
                            variant="ghost"
                            onPress={() => setPanel("devices")}
                          >
                            {translate("capsule.simulation.backToDevices")}
                          </Button>
                        ) : (
                          <Text
                            style={[
                              simStyles.subtitle,
                              { color: themeColors.text },
                            ]}
                          >
                            {translate("capsule.simulation.deviceList")}
                          </Text>
                        )}
                        <Button
                          size="sm"
                          fullWidth={false}
                          variant="ghost"
                          accessibilityLabel={translate(
                            "capsule.simulation.closePanel",
                          )}
                          onPress={() => setPanel(null)}
                        >
                          ×
                        </Button>
                      </View>
                      {inspector &&
                        access.canManage &&
                        selectedTarget &&
                        selectedTarget.kind !== "live-twin" && (
                          <View style={simStyles.row}>
                            {(["rotate", "remove"] as const).map((action) => (
                              <Button
                                size="sm"
                                variant="secondary"
                                key={action}
                                disabled={!canEditSelected}
                                onPress={() => handleEditSelected(action)}
                              >
                                {translate("capsule.simulation." + action)}
                              </Button>
                            ))}
                          </View>
                        )}
                      <ScrollView
                        keyboardShouldPersistTaps="handled"
                        keyboardDismissMode="on-drag"
                        contentContainerStyle={styles.panelContent}
                      >
                        {renderPanelBody()}
                      </ScrollView>
                    </FrostedSceneSurface>
                  )}
                </View>
                {!hasPanel && viewModel.status && (
                  <FrostedSceneSurface style={styles.identity}>
                    <Text
                      accessibilityLiveRegion="polite"
                      style={[simStyles.text, { color: themeColors.text }]}
                    >
                      {translate(`capsule.simulation.${viewModel.status}`)}
                    </Text>
                  </FrostedSceneSurface>
                )}
                <SimulationCameraToolbar
                  overlayProps={backgroundOverlayProps}
                  view={view}
                  hasSelection={viewModel.hasSelection}
                  showGrid={showGrid}
                  canConfigureRuntime={access.canConfigureRuntime}
                  allowLiveTwins={controller.allowLiveTwins}
                  laboratoryRunning={liveTwins.laboratoryRunning}
                  hasSavedConnection={Boolean(liveTwins.savedConnection)}
                  connectingLaboratory={liveTwins.connectingLaboratory}
                  connectLaboratoryError={Boolean(
                    liveTwins.connectLaboratoryError,
                  )}
                  liveTwinCount={liveTwins.twins.length}
                  showLiveLabTwins={liveTwins.showLiveLabTwins}
                  showRefresh={
                    world.devicesQuery.isError ||
                    (controller.allowLiveTwins &&
                      liveTwins.devicesQuery.isError)
                  }
                  refreshing={
                    world.devicesQuery.isFetching ||
                    (controller.allowLiveTwins &&
                      liveTwins.devicesQuery.isFetching)
                  }
                  onSelectView={(nextView) => {
                    setView(nextView);
                    setViewRevision((value) => value + 1);
                  }}
                  onToggleGrid={() => setShowGrid((value) => !value)}
                  onConnectLaboratory={() => void liveTwins.connectLaboratory()}
                  onToggleLiveTwins={() =>
                    liveTwins.setShowLiveLabTwins(!liveTwins.showLiveLabTwins)
                  }
                  onRefresh={() => {
                    void world.devicesQuery.refetch();
                    if (controller.allowLiveTwins) {
                      void liveTwins.devicesQuery.refetch();
                    }
                  }}
                />
              </View>
            )}
            <View
              pointerEvents="box-none"
              onAccessibilityEscape={() => setPanel(null)}
              style={[StyleSheet.absoluteFill, styles.hubDock]}
            >
              {viewModel.editing && panel === "hub" && (
                <FrostedSceneSurface
                  style={[styles.hubPanel, catalogDrag.held && { opacity: 0 }]}
                  transition
                  testID="simulation-hub"
                >
                  <ScrollView
                    scrollEnabled={!catalogDrag.held}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="on-drag"
                    contentContainerStyle={styles.panelContent}
                  >
                    <SimulationEnvironmentBuilder
                      draftScene={draft.draftScene}
                      busy={controller.actionBusy}
                      hasRoom={Boolean(controller.activeRoom)}
                      error={controller.builderError}
                      hubWritable={
                        access.canConfigureRuntime && Boolean(hub?.writable)
                      }
                      onAdd={(asset, position) =>
                        controller.activeRoom
                          ? draft.addAsset(
                              asset,
                              controller.activeRoom.layout,
                              position,
                            )
                          : { ok: false, reason: "notEditing" }
                      }
                      onChangeRoom={draft.changeRoom}
                      onRename={draft.rename}
                      beginDrag={catalogDrag.begin}
                    />
                  </ScrollView>
                </FrostedSceneSurface>
              )}
            </View>
            <SimulationConfirmOverlay
              confirmDialog={controller.confirmDialog}
              busy={controller.confirmBusy}
              error={controller.confirmError}
              onCancel={controller.cancelConfirmDialog}
              onConfirm={() => void controller.executeConfirmDialog()}
            />
            {access.canManage && (
              <SceneArchiveModals
                controller={sceneDialogs}
                busy={scenes.busy || controller.actionBusy}
              />
            )}
          </View>
        </KeyboardAvoidingView>
      </FrostedScene>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0, overflow: "hidden" },
  viewportOverlays: { flex: 1 },
  dock: { flex: 1, gap: 8, padding: 10 },
  identity: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 6,
  },
  panelDock: { flex: 1, minHeight: 0, justifyContent: "flex-end" },
  panelDockWide: { alignItems: "flex-end" },
  devicePanel: { width: "100%", maxHeight: "84%" },
  devicePanelWide: { width: 336, maxHeight: "100%" },
  panelHeading: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 10,
  },
  panelContent: { gap: 8, padding: 10 },
  hubDock: {
    alignItems: "center",
    justifyContent: "center",
    padding: 10,
  },
  hubPanel: { width: "100%", maxWidth: 560, maxHeight: "94%" },
});
