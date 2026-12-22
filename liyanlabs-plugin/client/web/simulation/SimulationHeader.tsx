import { useTranslation } from "react-i18next";
import {
  Copy,
  Download,
  Globe,
  LayoutGrid,
  PanelRight,
  Pencil,
  Play,
  Plus,
  Radio,
  Redo2,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatefulButton,
} from "@liyanlabs/plugin-ui";
import type { SimulationLifecycleState } from "../../shared/core/simulationSelection";
import type { useLiveLabTwins } from "../../shared/hooks/useLiveLabTwins";
import type { SceneArchiveDialogsController } from "../../shared/hooks/useSceneArchiveDialogs";
import type { useScenes } from "../../shared/hooks/useScenes";
import type { useSimulationDraft } from "../../shared/hooks/useSimulationDraft";
import type { useSimulationEnvironment } from "../../shared/hooks/useSimulationEnvironment";
import type {
  SimulationPanel,
  UseSimulationSelectionResult,
} from "./useSimulationSelection";

export interface SimulationHeaderProps {
  panel: SimulationPanel;
  surfaceClassName: string;
  environment: ReturnType<typeof useSimulationEnvironment>;
  draft: ReturnType<typeof useSimulationDraft>;
  liveTwins: ReturnType<typeof useLiveLabTwins>;
  selection: UseSimulationSelectionResult;
  scenes?: ReturnType<typeof useScenes>;
  sceneDialogs?: SceneArchiveDialogsController;
  onSelectScene?: (sceneId: string) => void;
  canOperate: boolean;
  canManage: boolean;
  canConfigureRuntime: boolean;
  canReset?: boolean;
  onResetSimulation?: () => void;
  allowLiveTwins: boolean;
  worldAvailable: boolean;
  hubOrigin: string;
  activeHubHost: string;
  builderError: string;
  revisionConflict?: boolean;
  onEnterLayoutMode: () => void;
  onRequestStopToEdit: () => void;
  onRequestStart: () => void;
  onStopSimulation: () => void;
  onSaveLayout: () => void;
  onRequestDiscardLayout: () => void;
  onToggleHub: () => void;
  onToggleDevices: () => void;
}

const LIFECYCLE_BADGE_STYLES: Readonly<
  Record<SimulationLifecycleState, { pill: string; dot: string }>
> = {
  stopped: {
    pill: "osdl:border-border/80 osdl:bg-muted/60 osdl:text-muted-foreground",
    dot: "osdl:bg-neutral-400",
  },
  editing: {
    pill: "osdl:border-amber-500/35 osdl:bg-amber-500/12 osdl:text-amber-700 osdl:dark:text-amber-300",
    dot: "osdl:bg-amber-500",
  },
  running: {
    pill: "osdl:border-emerald-500/35 osdl:bg-emerald-500/12 osdl:text-emerald-700 osdl:dark:text-emerald-400",
    dot: "osdl:bg-emerald-500",
  },
};

export function SimulationHeader({
  panel,
  surfaceClassName,
  environment,
  draft,
  liveTwins,
  selection,
  scenes,
  sceneDialogs,
  onSelectScene,
  canOperate,
  canManage,
  canConfigureRuntime,
  canReset = false,
  onResetSimulation,
  allowLiveTwins,
  worldAvailable,
  hubOrigin,
  activeHubHost,
  builderError,
  revisionConflict = false,
  onEnterLayoutMode,
  onRequestStopToEdit,
  onRequestStart,
  onStopSimulation,
  onSaveLayout,
  onRequestDiscardLayout,
  onToggleHub,
  onToggleDevices,
}: SimulationHeaderProps) {
  const { t: translate } = useTranslation();
  const savedScene = environment.environment.data;
  const mutationPending = environment.mutation.isPending;
  const resetPending =
    mutationPending &&
    environment.mutation.variables?.operation === "simulation.reset";
  const panelOpen = panel === "devices" || panel === "instrument";
  const liveTwinCount = allowLiveTwins ? liveTwins.twins.length : 0;
  const lifecycleState = selection.lifecycleState;
  const lifecycleStyle = LIFECYCLE_BADGE_STYLES[lifecycleState];
  const sceneList = scenes?.scenes ?? [];
  const activeScene = scenes?.activeScene ?? null;
  const sceneManagementLocked =
    lifecycleState !== "stopped" || Boolean(scenes?.busy) || mutationPending;
  const sceneLockedHint =
    lifecycleState !== "stopped"
      ? translate("capsule.simulation.scenes.runningDisabledHint")
      : undefined;
  const canDeleteActiveScene =
    Boolean(activeScene) && sceneList.length > 1 && !sceneManagementLocked;
  const deleteSceneTitle =
    sceneLockedHint ??
    (sceneList.length <= 1
      ? translate("capsule.simulation.scenes.lastSceneDisabled")
      : translate("capsule.simulation.scenes.deleteAction"));
  const importDisabled =
    selection.importingTwins ||
    !draft.draftScene ||
    !environment.room.data ||
    mutationPending;
  const layoutEntryDisabled =
    !savedScene ||
    environment.status.isPending ||
    environment.environment.isPending ||
    environment.status.isError ||
    environment.environment.isError ||
    mutationPending;
  const saveDisabled =
    !draft.dirty || !draft.draftScene || mutationPending || revisionConflict;

  return (
    <header
      inert={panel === "devices"}
      className="osdl:flex osdl:shrink-0 osdl:flex-wrap osdl:items-start osdl:justify-between osdl:gap-2"
    >
      <div
        className={`${surfaceClassName} osdl:min-w-0 osdl:space-y-1 osdl:px-3 osdl:py-2`}
      >
        <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
          <span
            data-testid="simulation-lifecycle-badge"
            data-state={lifecycleState}
            className={`osdl:inline-flex osdl:items-center osdl:gap-1 osdl:rounded-sm osdl:border osdl:px-1.5 osdl:py-0.5 osdl:text-2xs osdl:font-medium ${lifecycleStyle.pill}`}
          >
            <span
              className={`osdl:size-1.5 osdl:rounded-full ${lifecycleStyle.dot}`}
            />
            {translate(`capsule.simulation.lifecycle.${lifecycleState}`)}
          </span>
          {lifecycleState === "editing" && draft.dirty && (
            <span
              data-testid="simulation-unsaved-badge"
              className="osdl:inline-flex osdl:items-center osdl:rounded-sm osdl:border osdl:border-indigo-500/35 osdl:bg-indigo-500/10 osdl:px-1.5 osdl:py-0.5 osdl:text-2xs osdl:font-medium osdl:text-indigo-700 osdl:dark:text-indigo-300"
            >
              {translate("capsule.simulation.lifecycle.unsavedBadge")}
            </span>
          )}
          {liveTwinCount > 0 && (
            <span
              data-testid="live-twin-badge"
              className="osdl:inline-flex osdl:items-center osdl:gap-1 osdl:rounded-sm osdl:border osdl:border-emerald-500/30 osdl:bg-emerald-500/10 osdl:px-1.5 osdl:py-0.5 osdl:text-2xs osdl:font-medium osdl:text-emerald-700 osdl:dark:text-emerald-400"
            >
              <span className="osdl:size-1.5 osdl:rounded-full osdl:bg-emerald-500" />
              {translate("capsule.simulation.liveTwins.badge", {
                count: liveTwinCount,
              })}
            </span>
          )}
          {activeHubHost && (
            <span
              data-testid="active-hub-pill"
              title={hubOrigin}
              className="osdl:inline-flex osdl:items-center osdl:gap-1 osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-muted/50 osdl:px-1.5 osdl:py-0.5 osdl:font-mono osdl:text-2xs osdl:text-muted-foreground"
            >
              <Globe className="osdl:size-3" aria-hidden="true" />
              {activeHubHost}
            </span>
          )}
        </div>
        <p className="osdl:flex osdl:items-center osdl:gap-2 osdl:text-xs osdl:text-muted-foreground">
          <span
            className={`osdl:size-1.5 osdl:rounded-full ${selection.running && worldAvailable ? "osdl:bg-emerald-500" : "osdl:bg-neutral-400"}`}
          />
          {translate(
            `capsule.simulation.${selection.emptyRoom ? "emptyBench" : selection.running && worldAvailable ? "online" : "offline"}`,
          )}
          <span>·</span>
          {translate("capsule.simulation.instrumentCount", {
            count: selection.sceneEntities.length,
          })}
        </p>
        {scenes && sceneList.length > 0 && (
          <div
            data-testid="scene-archive-controls"
            className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-1 osdl:pt-0.5"
          >
            <Select
              value={activeScene?.id ?? ""}
              disabled={!canOperate || sceneManagementLocked}
              onValueChange={(nextSceneId) => onSelectScene?.(nextSceneId)}
            >
              <SelectTrigger
                size="sm"
                aria-label={translate(
                  "capsule.simulation.scenes.switcherAria",
                )}
                title={sceneLockedHint}
                className="osdl:h-7 osdl:max-w-[14rem] osdl:bg-background osdl:px-2 osdl:text-xs"
              >
                <SelectValue
                  placeholder={translate("capsule.simulation.scenes.label")}
                />
              </SelectTrigger>
              <SelectContent>
                {sceneList.map((sceneItem) => (
                  <SelectItem key={sceneItem.id} value={sceneItem.id}>
                    {sceneItem.name} ·{" "}
                    {translate("capsule.simulation.scenes.instrumentCount", {
                      count: sceneItem.instrument_count,
                    })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canManage && sceneDialogs && (
              <div className="osdl:flex osdl:items-center osdl:gap-0.5">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={sceneManagementLocked}
                  aria-label={translate(
                    "capsule.simulation.scenes.createAction",
                  )}
                  title={
                    sceneLockedHint ??
                    translate("capsule.simulation.scenes.createAction")
                  }
                  onClick={sceneDialogs.openCreate}
                >
                  <Plus className="osdl:size-3.5" aria-hidden="true" />
                </Button>
                {activeScene && (
                  <>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={sceneManagementLocked}
                      aria-label={translate(
                        "capsule.simulation.scenes.cloneAction",
                      )}
                      title={
                        sceneLockedHint ??
                        translate("capsule.simulation.scenes.cloneAction")
                      }
                      onClick={() => sceneDialogs.openClone(activeScene)}
                    >
                      <Copy className="osdl:size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={sceneManagementLocked}
                      aria-label={translate(
                        "capsule.simulation.scenes.editAction",
                      )}
                      title={
                        sceneLockedHint ??
                        translate("capsule.simulation.scenes.editAction")
                      }
                      onClick={() => sceneDialogs.openEdit(activeScene)}
                    >
                      <Pencil className="osdl:size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={!canDeleteActiveScene}
                      aria-label={translate(
                        "capsule.simulation.scenes.deleteAction",
                      )}
                      title={deleteSceneTitle}
                      onClick={() => sceneDialogs.openDelete(activeScene)}
                    >
                      <Trash2 className="osdl:size-3.5" aria-hidden="true" />
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <div
        className={`${surfaceClassName} osdl:flex osdl:max-w-full osdl:flex-wrap osdl:items-center osdl:gap-1 osdl:p-1`}
      >
        {canConfigureRuntime &&
          allowLiveTwins &&
          !liveTwins.laboratoryRunning &&
          liveTwins.savedConnection && (
            <StatefulButton
              size="sm"
              variant="outline"
              state={
                liveTwins.connectingLaboratory
                  ? "loading"
                  : liveTwins.connectLaboratoryError
                    ? "error"
                    : "idle"
              }
              icon={<Radio className="osdl:size-3.5" aria-hidden="true" />}
              loadingText={translate(
                "capsule.simulation.liveTwins.connectingLiveLab",
              )}
              errorText={translate(
                "capsule.simulation.liveTwins.connectLiveLabFailed",
              )}
              disabled={liveTwins.connectingLaboratory}
              onClick={() => void liveTwins.connectLaboratory()}
              className="osdl:gap-1.5 osdl:whitespace-nowrap osdl:text-xs"
            >
              {translate("capsule.simulation.liveTwins.connectLiveLab")}
            </StatefulButton>
          )}
        {liveTwinCount > 0 && (
          <Button
            size="sm"
            variant={liveTwins.showLiveLabTwins ? "secondary" : "ghost"}
            aria-pressed={liveTwins.showLiveLabTwins}
            onClick={() =>
              liveTwins.setShowLiveLabTwins(!liveTwins.showLiveLabTwins)
            }
            className="osdl:gap-1.5 osdl:whitespace-nowrap osdl:text-xs"
          >
            <Radio className="osdl:size-3.5" aria-hidden="true" />
            {translate(
              liveTwins.showLiveLabTwins
                ? "capsule.simulation.liveTwins.toggleHide"
                : "capsule.simulation.liveTwins.toggleShow",
            )}
          </Button>
        )}

        {lifecycleState === "stopped" && (
          <>
            {canManage && (
              <Button
                size="sm"
                variant="outline"
                disabled={layoutEntryDisabled}
                onClick={onEnterLayoutMode}
                className="osdl:gap-1.5 osdl:whitespace-nowrap"
              >
                <LayoutGrid className="osdl:size-3.5" aria-hidden="true" />
                {translate("capsule.simulation.lifecycle.enterLayoutMode")}
              </Button>
            )}
            {canOperate && Boolean(savedScene?.instruments.length) && (
              <StatefulButton
                variant="default"
                size="sm"
                icon={<Play className="osdl:size-3.5" aria-hidden="true" />}
                state={
                  mutationPending ? "loading" : builderError ? "error" : "idle"
                }
                loadingText={translate("capsule.simulation.builder.starting")}
                errorText={translate("capsule.simulation.builder.retry")}
                disabled={mutationPending}
                onClick={onRequestStart}
                className="osdl:whitespace-nowrap"
              >
                {translate("capsule.simulation.builder.start")}
              </StatefulButton>
            )}
            {canOperate && canReset && onResetSimulation && (
              <StatefulButton
                variant="outline"
                size="sm"
                data-testid="simulation-reset-button"
                icon={<RotateCcw className="osdl:size-3.5" aria-hidden="true" />}
                state={
                  resetPending ? "loading" : builderError ? "error" : "idle"
                }
                loadingText={translate("capsule.simulation.builder.resetting")}
                errorText={translate("capsule.simulation.builder.retry")}
                disabled={mutationPending}
                onClick={onResetSimulation}
                className="osdl:whitespace-nowrap"
              >
                {translate("capsule.simulation.builder.reset")}
              </StatefulButton>
            )}
          </>
        )}

        {canManage && lifecycleState === "editing" && (
          <>
            {liveTwinCount > 0 && (
              <StatefulButton
                size="sm"
                variant="outline"
                state={selection.importingTwins ? "loading" : "idle"}
                icon={<Download className="osdl:size-3.5" aria-hidden="true" />}
                loadingText={translate(
                  "capsule.simulation.liveTwins.importing",
                )}
                disabled={importDisabled}
                onClick={() => void selection.importLiveLabToHub()}
                className="osdl:gap-1.5 osdl:whitespace-nowrap osdl:text-xs"
              >
                {translate("capsule.simulation.liveTwins.importButton")}
              </StatefulButton>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={translate("capsule.simulation.undo")}
              title={translate("capsule.simulation.undo")}
              disabled={!draft.canUndo || mutationPending}
              onClick={draft.undo}
            >
              <Undo2 className="osdl:size-3.5" aria-hidden="true" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={translate("capsule.simulation.redo")}
              title={translate("capsule.simulation.redo")}
              disabled={!draft.canRedo || mutationPending}
              onClick={draft.redo}
            >
              <Redo2 className="osdl:size-3.5" aria-hidden="true" />
            </Button>
            <Button
              variant={panel === "hub" ? "secondary" : "outline"}
              size="sm"
              disabled={mutationPending}
              onClick={onToggleHub}
              className="osdl:gap-1 osdl:whitespace-nowrap"
            >
              <Plus className="osdl:size-3.5" aria-hidden="true" />
              {translate("capsule.simulation.builder.title")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={mutationPending}
              onClick={onRequestDiscardLayout}
              className="osdl:whitespace-nowrap"
            >
              {translate("capsule.simulation.lifecycle.discardChanges")}
            </Button>
            <StatefulButton
              size="sm"
              variant="default"
              icon={<Save className="osdl:size-3.5" aria-hidden="true" />}
              state={
                mutationPending ? "loading" : builderError ? "error" : "idle"
              }
              loadingText={translate(
                "capsule.simulation.lifecycle.savingLayout",
              )}
              errorText={translate("capsule.simulation.builder.retry")}
              disabled={saveDisabled}
              onClick={onSaveLayout}
              className="osdl:whitespace-nowrap"
            >
              {translate("capsule.simulation.lifecycle.saveLayout")}
            </StatefulButton>
          </>
        )}

        {lifecycleState === "running" && (
          <>
            {canManage && (
              <Button
                size="sm"
                variant="outline"
                disabled={mutationPending}
                onClick={onRequestStopToEdit}
                className="osdl:gap-1.5 osdl:whitespace-nowrap"
              >
                <LayoutGrid className="osdl:size-3.5" aria-hidden="true" />
                {translate("capsule.simulation.lifecycle.adjustLayout")}
              </Button>
            )}
            {canOperate && canReset && onResetSimulation && (
              <StatefulButton
                variant="outline"
                size="sm"
                data-testid="simulation-reset-button"
                icon={<RotateCcw className="osdl:size-3.5" aria-hidden="true" />}
                state={
                  resetPending ? "loading" : builderError ? "error" : "idle"
                }
                loadingText={translate("capsule.simulation.builder.resetting")}
                errorText={translate("capsule.simulation.builder.retry")}
                disabled={mutationPending}
                onClick={onResetSimulation}
                className="osdl:whitespace-nowrap"
              >
                {translate("capsule.simulation.builder.reset")}
              </StatefulButton>
            )}
            {canOperate && (
              <StatefulButton
                variant="secondary"
                size="sm"
                icon={<Square className="osdl:size-3" aria-hidden="true" />}
                state={
                  mutationPending && !resetPending
                    ? "loading"
                    : builderError
                      ? "error"
                      : "idle"
                }
                loadingText={translate("capsule.simulation.builder.stopping")}
                errorText={translate("capsule.simulation.builder.retry")}
                disabled={mutationPending}
                onClick={onStopSimulation}
                className="osdl:whitespace-nowrap"
              >
                {translate("capsule.simulation.builder.stop")}
              </StatefulButton>
            )}
          </>
        )}

        <Button
          variant={panelOpen ? "secondary" : "ghost"}
          size="sm"
          aria-expanded={panelOpen}
          onClick={onToggleDevices}
          className="osdl:whitespace-nowrap"
        >
          <PanelRight className="osdl:size-4" aria-hidden="true" />
          {translate("capsule.simulation.deviceList")}
        </Button>
      </div>
    </header>
  );
}
