import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeft, RefreshCw, X } from "lucide-react";
import { Button, useIsDarkMode } from "@liyanlabs/plugin-ui";
import type { HubConfigSnapshot } from "../shared/contract";
import { isOperationCancelled } from "../shared/cancellation";
import { translateRuntimeFailure } from "../shared/core/runtimeError";
import { useSceneArchiveDialogs } from "../shared/hooks/useSceneArchiveDialogs";
import { useScenes } from "../shared/hooks/useScenes";
import { useSimulationDraft } from "../shared/hooks/useSimulationDraft";
import { useSimulationLifecycleController } from "../shared/hooks/useSimulationLifecycleController";
import { useSimulationWorld } from "../shared/hooks/useSimulationWorld";
import { useLiveLabTwins } from "../shared/hooks/useLiveLabTwins";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import { hubOriginHost, useHubOrigin } from "../shared/service/hubService";
import {
  SimulationScene,
  type SimulationCameraView,
} from "./simulation/SimulationScene";
import type { RenderQuality, StudioPreset } from "./simulation/studio";
import { SimulationInspector } from "./simulation/SimulationInspector";
import { SimulationHubModels } from "./simulation/SimulationHubModels";
import { SimulationToolbar } from "./simulation/SimulationToolbar";
import { SimulationDeviceList } from "./simulation/SimulationDeviceList";
import { SimulationEnvironmentBuilder } from "./simulation/SimulationEnvironmentBuilder";
import { SimulationHeader } from "./simulation/SimulationHeader";
import { SimulationConfirmDialog } from "./simulation/SimulationConfirmDialog";
import { SceneArchiveDialogs } from "./simulation/SceneArchiveDialogs";
import {
  SimulationTopBanners,
  SimulationViewportStatus,
} from "./simulation/SimulationStatusBanners";
import {
  useSimulationSelection,
  type SimulationPanel,
} from "./simulation/useSimulationSelection";
import {
  useSimulationShortcuts,
  type SimulationShortcutsHandlers,
} from "./simulation/useSimulationShortcuts";
import { useSimulationEnvironment } from "../shared/hooks/useSimulationEnvironment";

const HUD_SURFACE_CLASS =
  "osdl:pointer-events-auto osdl:rounded-sm osdl:border osdl:border-foreground/10 osdl:bg-background/92 osdl:shadow-sm";

const NOOP = () => {};

export interface SimulationTabProps {
  readonly hasPhysical: boolean;
  readonly profileId?: string | null;
  readonly hub?: HubConfigSnapshot | null;
}

function SimulationShortcuts(props: SimulationShortcutsHandlers) {
  useSimulationShortcuts(props);
  return null;
}

export function SimulationTab({
  hasPhysical,
  profileId = null,
  hub = null,
}: SimulationTabProps) {
  const { t: translate } = useTranslation();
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
  const [panel, setPanel] = useState<SimulationPanel>(null);
  const openHubPanel = useCallback(() => setPanel("hub"), []);
  const closeHubPanel = useCallback(
    () => setPanel((current) => (current === "hub" ? null : current)),
    [],
  );
  const clearPanelOnSceneChange = useCallback(
    () =>
      setPanel((current) =>
        current === "hub" || current === "instrument" ? null : current,
      ),
    [],
  );
  const controller = useSimulationLifecycleController({
    hasPhysical,
    scenes,
    draft,
    environment,
    translate,
    onOpenHub: openHubPanel,
    onCloseHub: closeHubPanel,
    onSceneChanged: clearPanelOnSceneChange,
  });
  const world = useSimulationWorld(true, !controller.isThisSceneRunning);
  const liveTwins = useLiveLabTwins(
    controller.activeRoom?.layout,
    controller.allowLiveTwins,
    { pollRuntimeInspection: false },
  );
  const hubOrigin = useHubOrigin();
  const activeHubHost = hubOriginHost(hubOrigin);
  const [view, setView] = useState<SimulationCameraView>("overview");
  const [viewRevision, setViewRevision] = useState(0);
  const [showGrid, setShowGrid] = useState(false);
  const [studioPreset, setStudioPreset] = useState<StudioPreset>("cycles");
  const [renderQuality, setRenderQuality] = useState<RenderQuality>("high");
  const [showCameraFrustums, setShowCameraFrustums] = useState(false);
  const dark = useIsDarkMode();
  const reducedMotion = Boolean(useReducedMotion());

  const selection = useSimulationSelection({
    sceneId: activeSceneId,
    environment,
    draft,
    editing: controller.editing,
    world,
    liveTwins,
    roomLayout: controller.activeRoom?.layout,
    effectiveRuntimeState: controller.effectiveRuntimeState,
    allowLiveTwins: controller.allowLiveTwins,
    setPanel,
  });

  useEffect(() => {
    if (selection.lifecycleState !== "editing") {
      setPanel((current) => (current === "hub" ? null : current));
    }
  }, [selection.lifecycleState]);

  const selectCameraView = useCallback((nextView: SimulationCameraView) => {
    setView(nextView);
    setViewRevision((value) => value + 1);
  }, []);
  const closePanel = useCallback(() => {
    setPanel(null);
    selection.clearCatalogGesture();
  }, [selection]);
  const toggleGrid = useCallback(() => setShowGrid((value) => !value), []);
  const handleSelectScene = useCallback(
    (nextSceneId: string) => {
      if (
        !access.canOperate ||
        nextSceneId === activeSceneId ||
        selection.lifecycleState !== "stopped" ||
        scenes.busy ||
        environment.mutation.isPending
      ) {
        return;
      }
      setSceneSelectError("");
      void scenes.selectScene(nextSceneId).catch((error) => {
        if (!isOperationCancelled(error)) {
          setSceneSelectError(
            translateRuntimeFailure(
              error,
              "capsule.simulation.scenes.selectError",
              translate,
            ),
          );
        }
      });
    },
    [
      access.canOperate,
      activeSceneId,
      environment.mutation.isPending,
      scenes,
      selection.lifecycleState,
      translate,
    ],
  );

  const selectedTarget = selection.selectedTarget;
  const selectedInstrument = selection.selectedInstrument;
  const isLiveTwin = selectedTarget?.kind === "live-twin";
  const panelOpen = panel === "devices" || panel === "instrument";
  const listVisible = panel !== "instrument" || !selection.hasSelection;

  const panelMotion = {
    initial: { opacity: 0 },
    animate: { opacity: 1, pointerEvents: "auto" as const },
    exit: { opacity: 0, pointerEvents: "none" as const },
    transition: { duration: reducedMotion ? 0 : 0.14 },
  };
  const placement =
    controller.activeScene &&
    selection.placementReady &&
    panel !== "devices" &&
    !selection.catalogGesture
      ? {
          revision: controller.activeScene.revision,
          onMove: selection.moveInstrument,
        }
      : undefined;
  const onMoveLiveTwin =
    selection.lifecycleState === "editing" &&
    controller.allowLiveTwins
      ? liveTwins.moveTwin
      : undefined;
  const retryQueries = () =>
    void Promise.all([
      environment.status.refetch(),
      environment.environment.refetch(),
    ]);
  const refreshDevices = () => {
    void world.devicesQuery.refetch();
    if (controller.allowLiveTwins) {
      void liveTwins.devicesQuery.refetch();
    }
  };

  const confirmProps = controller.confirmCopy;

  return (
    <div
      className="osdl:@container/simulation osdl:relative osdl:isolate osdl:h-full osdl:min-h-0 osdl:w-full osdl:flex-1 osdl:overflow-hidden osdl:bg-background osdl:text-foreground"
      data-lifecycle-state={selection.lifecycleState}
      data-testid="simulation-tab"
    >
      <SimulationShortcuts
        enabled={controller.confirmDialog === null}
        hasPanel={panel !== null}
        hasSelection={selection.hasSelection}
        canRemoveSelected={
          selection.editing &&
          selectedTarget !== null &&
          !isLiveTwin
        }
        onClosePanel={closePanel}
        onUndo={selection.editing ? draft.undo : NOOP}
        onRedo={selection.editing ? draft.redo : NOOP}
        onRotateSelected={
          selection.editing ? selection.rotateSelected : NOOP
        }
        onRemoveSelected={
          selection.editing ? selection.removeSelected : NOOP
        }
        onSelectCameraView={selectCameraView}
        onToggleGrid={toggleGrid}
      />
      <main
        className="osdl:absolute osdl:inset-0 osdl:z-0"
        inert={panel === "devices"}
        data-testid="simulation-viewport"
      >
        {controller.activeScene && controller.activeRoom && (
          <SimulationScene
            room={controller.activeRoom}
            catalogGesture={
              selection.editing && panel === "hub"
                ? selection.catalogGesture
                : null
            }
            placement={placement}
            entities={selection.sceneEntities}
            selectedId={selection.activeSelectedId}
            selectedSource={selection.activeSelectedSource}
            onSelect={selection.selectEntity}
            onModelAction={
              access.canOperate &&
              selection.lifecycleState === "running" &&
              panel !== "hub"
                ? selection.dispatchModelAction
                : undefined
            }
            available={world.available}
            view={view}
            viewRevision={viewRevision}
            showGrid={showGrid}
            dark={dark}
            reducedMotion={reducedMotion}
            studioPreset={studioPreset}
            renderQuality={renderQuality}
            showCameraFrustums={showCameraFrustums}
            liveTwins={selection.visibleTwins}
            onMoveLiveTwin={onMoveLiveTwin}
          />
        )}
      </main>
      {panel === "devices" && (
        <div
          aria-hidden="true"
          data-testid="simulation-backdrop"
          className="osdl:absolute osdl:inset-0 osdl:z-20"
          onClick={() => setPanel(null)}
        />
      )}
      <div className="osdl:pointer-events-none osdl:absolute osdl:inset-0 osdl:flex osdl:flex-col osdl:gap-2 osdl:p-3">
        <SimulationHeader
          panel={panel}
          surfaceClassName={HUD_SURFACE_CLASS}
          environment={environment}
          draft={draft}
          liveTwins={liveTwins}
          selection={selection}
          scenes={scenes}
          sceneDialogs={access.canManage ? sceneDialogs : undefined}
          onSelectScene={access.canOperate ? handleSelectScene : undefined}
          canOperate={access.canOperate}
          canManage={access.canManage}
          canConfigureRuntime={access.canConfigureRuntime}
          canReset={controller.canReset}
          onResetSimulation={controller.resetSimulation}
          allowLiveTwins={controller.allowLiveTwins}
          worldAvailable={world.available}
          hubOrigin={hubOrigin}
          activeHubHost={activeHubHost}
          builderError={controller.builderError}
          revisionConflict={controller.revisionConflict}
          onEnterLayoutMode={controller.enterLayoutMode}
          onRequestStopToEdit={controller.requestStopToEdit}
          onRequestStart={controller.requestStart}
          onStopSimulation={controller.stopSimulation}
          onSaveLayout={controller.saveLayout}
          onRequestDiscardLayout={controller.requestDiscardLayout}
          onToggleHub={() => {
            if (!selection.editing) return;
            environment.mutation.reset();
            setPanel((current) => (current === "hub" ? null : "hub"));
          }}
          onToggleDevices={() => setPanel(panelOpen ? null : "devices")}
        />
        <SimulationTopBanners
          surfaceClassName={HUD_SURFACE_CLASS}
          otherLabRunningName={
            controller.otherSceneRunning
              ? (controller.runningSceneName ?? controller.runningSceneId)
              : null
          }
          directoryError={scenes.query.isError}
          directoryFetching={scenes.query.isFetching}
          onRetryDirectory={() => void scenes.query.refetch()}
          importNotice={selection.importNotice}
          onDismissImportNotice={selection.dismissImportNotice}
          environmentError={sceneSelectError || controller.builderError}
          hasQueryError={
            environment.status.isError || environment.environment.isError
          }
          onRetryQueries={retryQueries}
        />
        {controller.revisionConflict && (
          <div
            role="alert"
            data-testid="simulation-revision-conflict-banner"
            className={`${HUD_SURFACE_CLASS} osdl:flex osdl:shrink-0 osdl:items-center osdl:gap-2 osdl:self-start osdl:px-3 osdl:py-1.5 osdl:text-xs osdl:text-destructive`}
          >
            <span>
              {translate("capsule.simulation.lifecycle.revisionConflict")}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={
                controller.actionBusy || environment.environment.isFetching
              }
              onClick={() => void controller.reloadLatestScene()}
            >
              <RefreshCw className="osdl:size-3" aria-hidden="true" />
              {translate("capsule.simulation.lifecycle.reloadLatest")}
            </Button>
          </div>
        )}
        <div className="osdl:flex osdl:min-h-0 osdl:flex-1 osdl:items-end osdl:justify-end osdl:@[640px]/simulation:items-start">
          <AnimatePresence>
            {panelOpen && (
              <motion.aside
                key="instruments"
                {...panelMotion}
                aria-label={translate("capsule.simulation.deviceList")}
                className={`${HUD_SURFACE_CLASS} osdl:relative osdl:z-30 osdl:flex osdl:min-h-0 osdl:w-full osdl:max-h-[72%] osdl:flex-col osdl:overflow-hidden osdl:@[640px]/simulation:max-h-full osdl:@[640px]/simulation:max-w-[20rem]`}
              >
                <div className="osdl:flex osdl:shrink-0 osdl:items-center osdl:justify-between osdl:gap-2 osdl:border-b osdl:border-border osdl:px-3 osdl:py-2">
                  {listVisible ? (
                    <h2 className="osdl:text-xs osdl:font-medium">
                      {translate("capsule.simulation.deviceList")}
                    </h2>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setPanel("devices")}
                    >
                      <ArrowLeft className="osdl:size-3.5" aria-hidden="true" />
                      {translate("capsule.simulation.backToDevices")}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={translate("capsule.simulation.closePanel")}
                    onClick={() => setPanel(null)}
                  >
                    <X className="osdl:size-3.5" aria-hidden="true" />
                  </Button>
                </div>
                <div
                  className={
                    listVisible
                      ? "osdl:flex osdl:min-h-0 osdl:flex-1 osdl:flex-col"
                      : "osdl:hidden"
                  }
                >
                  <SimulationDeviceList
                    entities={selection.listEntities}
                    liveTwins={selection.visibleTwins}
                    available={world.available}
                    stopped={!selection.running}
                    selectedId={selection.activeSelectedId}
                    selectedSource={selection.activeSelectedSource}
                    onSelect={selection.selectEntity}
                  />
                </div>
                {selectedTarget && (
                  <div
                    className={
                      listVisible
                        ? "osdl:hidden"
                        : "custom-scrollbar osdl:min-h-0 osdl:flex-1 osdl:overflow-y-auto"
                    }
                  >
                    <SimulationInspector
                      key={`${world.installationId}:${selection.activeSelectedSource ?? ""}:${selection.activeSelectedId}`}
                      target={selectedTarget}
                      lifecycleState={selection.lifecycleState}
                      canOperate={access.canOperate}
                      onRotate={
                        selection.editing ? selection.rotateSelected : undefined
                      }
                      onChangePose={
                        selection.editing
                          ? selection.changeSelectedPose
                          : undefined
                      }
                      onRemove={
                        selection.editing && !isLiveTwin
                          ? selection.removeSelected
                          : undefined
                      }
                      onResetTwinLayout={
                        selection.editing && isLiveTwin
                          ? liveTwins.resetTwinLayout
                          : undefined
                      }
                      transformDisabled={
                        !selection.editing ||
                        (!isLiveTwin && environment.mutation.isPending)
                      }
                      available={selection.deviceAvailable}
                      disabled={selection.actionDisabled}
                      feedback={world.feedback}
                      onSubmit={world.dispatchAction}
                      actionName={world.selectedActionName}
                      onSelectAction={world.selectAction}
                    >
                      {selection.editing && selectedInstrument && (
                        <SimulationHubModels
                          key={selectedInstrument.id}
                          instrument={selectedInstrument}
                          disabled={selection.modelReplaceDisabled}
                          onApply={selection.replaceSelectedAsset}
                        />
                      )}
                    </SimulationInspector>
                  </div>
                )}
              </motion.aside>
            )}
          </AnimatePresence>
        </div>
        <div
          inert={panel === "devices"}
          className="osdl:flex osdl:shrink-0 osdl:flex-wrap osdl:items-end osdl:justify-between osdl:gap-2"
        >
          <div className={`${HUD_SURFACE_CLASS} osdl:max-w-full`}>
            <SimulationToolbar
              view={view}
              hasSelection={selection.hasSelection}
              onView={selectCameraView}
              studioPreset={studioPreset}
              onStudioPreset={setStudioPreset}
              renderQuality={renderQuality}
              onRenderQuality={setRenderQuality}
              showCameraFrustums={showCameraFrustums}
              onToggleCameraFrustums={() =>
                setShowCameraFrustums((value) => !value)
              }
              showGrid={showGrid}
              onToggleGrid={toggleGrid}
              available={world.available}
              fetching={world.devicesQuery.isFetching}
              failed={world.devicesQuery.isError}
              onRefresh={refreshDevices}
            />
          </div>
          <SimulationViewportStatus
            surfaceClassName={HUD_SURFACE_CLASS}
            unknownPose={selection.unknownPose}
            status={selection.status}
            worldAvailable={world.available}
            hasLiveTwinsVisible={selection.visibleTwins.length > 0}
          />
        </div>
      </div>
      <div className="osdl:pointer-events-none osdl:absolute osdl:inset-0 osdl:z-30 osdl:flex osdl:items-start osdl:justify-end osdl:px-3 osdl:pt-16 osdl:pb-4">
        <AnimatePresence>
          {selection.editing && panel === "hub" && (
            <motion.div
              key="hub"
              {...panelMotion}
              className={`${HUD_SURFACE_CLASS} osdl:relative osdl:flex osdl:max-h-full osdl:min-h-0 osdl:w-[min(22rem,90vw)] osdl:flex-col osdl:overflow-hidden`}
            >
              <div className="osdl:flex osdl:shrink-0 osdl:items-center osdl:justify-between osdl:gap-2 osdl:border-b osdl:border-border osdl:px-3 osdl:py-1.5">
                <span className="osdl:text-xs osdl:font-medium osdl:text-muted-foreground">
                  {translate("capsule.simulation.hubModel")}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={translate("capsule.simulation.closePanel")}
                  onClick={closePanel}
                >
                  <X className="osdl:size-3.5" />
                </Button>
              </div>
              <SimulationEnvironmentBuilder
                initial={draft.draftScene ?? null}
                busy={environment.mutation.isPending}
                error={controller.builderError || selection.placementError}
                hubWritable={
                  access.canConfigureRuntime && Boolean(hub?.writable)
                }
                onAdd={selection.addAsset}
                onPick={selection.beginCatalogDrag}
                onChangeRoom={selection.changeRoom}
                onRename={selection.renameScene}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <SimulationConfirmDialog
        open={confirmProps !== null}
        title={confirmProps?.title ?? ""}
        description={confirmProps?.description ?? ""}
        confirmLabel={confirmProps?.confirmLabel ?? ""}
        confirmLoadingLabel={confirmProps?.confirmLoadingLabel}
        tone={confirmProps?.tone}
        positioning="absolute"
        busy={controller.confirmBusy}
        error={controller.confirmError}
        onConfirm={controller.executeConfirmDialog}
        onCancel={controller.cancelConfirmDialog}
      />
      {access.canManage && (
        <SceneArchiveDialogs controller={sceneDialogs} busy={scenes.busy} />
      )}
    </div>
  );
}
