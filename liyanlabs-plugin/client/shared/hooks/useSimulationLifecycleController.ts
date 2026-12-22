import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isOperationCancelled } from "../cancellation";
import type { SceneArchiveSummary } from "../contract";
import type { ResolvedEnvironment } from "../core/environmentAsset";
import { translateRuntimeFailure } from "../core/runtimeError";
import type { SimulationEnvironment } from "../core/sceneEdits";
import { useOpenSDLAccess } from "./useOpenSDLAccess";
import type { useSimulationDraft } from "./useSimulationDraft";
import {
  isSimulationRevisionConflictError,
  type SimulationMutationRequest,
  type SimulationRuntimeStatus,
} from "./useSimulationEnvironment";

export type SimulationTranslate = (
  key: string,
  options?: Record<string, unknown>,
) => string;

export interface SimulationLifecycleScenes {
  readonly scenes: readonly SceneArchiveSummary[];
  readonly activeScene: SceneArchiveSummary | null;
  readonly runningSceneId: string | null;
  readonly runningScene: SceneArchiveSummary | null;
}

export interface SimulationLifecycleEnvironment {
  readonly status: {
    readonly data: SimulationRuntimeStatus | undefined;
    readonly isError: boolean;
  };
  readonly environment: {
    readonly data: SimulationEnvironment | undefined;
    readonly isError: boolean;
    readonly refetch: () => Promise<{
      readonly data: SimulationEnvironment | undefined;
    }>;
  };
  readonly room: {
    readonly data: ResolvedEnvironment | undefined;
  };
  readonly mutation: {
    readonly isPending: boolean;
    readonly isSuccess: boolean;
    readonly isError: boolean;
    readonly error: unknown;
    readonly variables: SimulationMutationRequest | undefined;
    readonly reset: () => void;
  };
  readonly saveScene: (nextScene: SimulationEnvironment) => Promise<unknown>;
  readonly startSimulation: () => Promise<unknown>;
  readonly stopSimulation: (targetSceneId?: string | null) => Promise<unknown>;
  readonly resetSimulation: () => Promise<unknown>;
  readonly switchAndStartSimulation: () => Promise<unknown>;
  readonly readCachedScene?: (
    targetSceneId?: string | null,
  ) => SimulationEnvironment | undefined;
}

export type PendingSimulationConfirm =
  | { kind: "stop-to-edit" }
  | { kind: "switch-running"; runningName: string; targetName: string }
  | { kind: "discard" };

export interface SimulationConfirmCopy {
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly confirmLoadingLabel: string;
  readonly tone: "default" | "destructive";
  readonly testID: string;
}

export function resolveSimulationConfirmCopy(
  dialog: PendingSimulationConfirm | null,
  translate: SimulationTranslate,
): SimulationConfirmCopy | null {
  if (!dialog) return null;
  if (dialog.kind === "stop-to-edit") {
    return {
      title: translate("capsule.simulation.lifecycle.stopToEditTitle"),
      description: translate(
        "capsule.simulation.lifecycle.stopToEditDescription",
      ),
      confirmLabel: translate("capsule.simulation.lifecycle.stopToEditConfirm"),
      confirmLoadingLabel: translate("capsule.simulation.builder.stopping"),
      tone: "default",
      testID: "simulation-confirm-dialog",
    };
  }
  if (dialog.kind === "switch-running") {
    return {
      title: translate("capsule.simulation.lifecycle.switchRunningTitle"),
      description: translate(
        "capsule.simulation.lifecycle.switchRunningDescription",
        {
          runningName: dialog.runningName,
          targetName: dialog.targetName,
        },
      ),
      confirmLabel: translate(
        "capsule.simulation.lifecycle.switchRunningConfirm",
      ),
      confirmLoadingLabel: translate("capsule.simulation.builder.starting"),
      tone: "default",
      testID: "simulation-switch-confirm",
    };
  }
  return {
    title: translate("capsule.simulation.lifecycle.discardTitle"),
    description: translate("capsule.simulation.lifecycle.discardDescription"),
    confirmLabel: translate("capsule.simulation.lifecycle.discardConfirm"),
    confirmLoadingLabel: translate(
      "capsule.simulation.lifecycle.discardConfirm",
    ),
    tone: "destructive",
    testID: "simulation-confirm-dialog",
  };
}

export interface UseSimulationLifecycleControllerOptions {
  readonly hasPhysical: boolean;
  readonly scenes: SimulationLifecycleScenes;
  readonly draft: ReturnType<typeof useSimulationDraft>;
  readonly environment: SimulationLifecycleEnvironment;
  readonly translate: SimulationTranslate;
  readonly onOpenHub: () => void;
  readonly onCloseHub: () => void;
  readonly onSceneChanged?: () => void;
}

export function useSimulationLifecycleController({
  hasPhysical,
  scenes,
  draft,
  environment,
  translate,
  onOpenHub,
  onCloseHub,
  onSceneChanged,
}: UseSimulationLifecycleControllerOptions) {
  const access = useOpenSDLAccess();
  const accessRef = useRef(access);
  accessRef.current = access;
  const activeSceneSummary = scenes.activeScene;
  const activeSceneId = activeSceneSummary?.id ?? null;
  const statusData = environment.status.data;
  const statusState = statusData?.state;
  const runningSceneId =
    statusData?.running_scene_id ?? scenes.runningSceneId ?? null;
  const runningSceneName =
    (runningSceneId
      ? scenes.scenes.find((item) => item.id === runningSceneId)?.name
      : null) ??
    scenes.runningScene?.name ??
    null;
  const effectiveSceneId = activeSceneId ?? statusData?.active_scene_id ?? null;
  const otherSceneRunning = Boolean(
    runningSceneId && effectiveSceneId && runningSceneId !== effectiveSceneId,
  );
  const isThisSceneRunning =
    !otherSceneRunning &&
    (statusState === "running" || statusState === "starting");
  const effectiveRuntimeState = otherSceneRunning ? "stopped" : statusState;
  const canReset =
    !otherSceneRunning &&
    (statusState === "running" || statusState === "error");
  const allowLiveTwins = Boolean(hasPhysical);
  const savedScene = environment.environment.data;
  const editing = access.canManage && draft.editing;
  const activeScene = editing
    ? (draft.draftScene ?? savedScene)
    : savedScene;
  const activeRoom = environment.room.data;

  const [confirmDialog, setConfirmDialog] =
    useState<PendingSimulationConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState("");

  const activeSceneIdRef = useRef(activeSceneId);
  const previousSceneIdRef = useRef(activeSceneId);
  const effectiveSceneIdRef = useRef(effectiveSceneId);
  const savedSceneRef = useRef(savedScene);
  const confirmBusyRef = useRef(confirmBusy);
  const onOpenHubRef = useRef(onOpenHub);
  const onCloseHubRef = useRef(onCloseHub);
  const onSceneChangedRef = useRef(onSceneChanged);

  useEffect(() => {
    activeSceneIdRef.current = activeSceneId;
    effectiveSceneIdRef.current = effectiveSceneId;
    savedSceneRef.current = savedScene;
    onOpenHubRef.current = onOpenHub;
    onCloseHubRef.current = onCloseHub;
    onSceneChangedRef.current = onSceneChanged;
  }, [
    activeSceneId,
    effectiveSceneId,
    savedScene,
    onOpenHub,
    onCloseHub,
    onSceneChanged,
  ]);

  const saveInProgressOrSettled =
    (environment.mutation.isPending || environment.mutation.isSuccess) &&
    environment.mutation.variables?.operation === "simulation.save";
  const revisionConflict =
    editing &&
    draft.draftScene !== null &&
    !saveInProgressOrSettled &&
    (isSimulationRevisionConflictError(environment.mutation.error) ||
      (savedScene !== undefined &&
        savedScene.revision > draft.draftScene.revision));

  useEffect(() => {
    if (
      !otherSceneRunning &&
      !confirmBusy &&
      confirmDialog?.kind === "switch-running"
    ) {
      setConfirmDialog(null);
      setConfirmError("");
    }
  }, [otherSceneRunning, confirmBusy, confirmDialog?.kind]);

  useEffect(() => {
    if (previousSceneIdRef.current === activeSceneId) {
      return;
    }
    previousSceneIdRef.current = activeSceneId;
    onSceneChangedRef.current?.();
    if (!confirmBusyRef.current) {
      setConfirmDialog(null);
      setConfirmError("");
    }
  }, [activeSceneId]);

  const actionBusy = environment.mutation.isPending || confirmBusy;

  const builderError =
    !revisionConflict &&
    environment.mutation.isError &&
    !isOperationCancelled(environment.mutation.error)
      ? translateRuntimeFailure(
          environment.mutation.error,
          "capsule.simulation.builder.unavailable",
          translate,
        )
      : "";

  const environmentFailed =
    !revisionConflict &&
    (environment.status.isError ||
      environment.environment.isError ||
      (confirmDialog === null &&
        environment.mutation.isError &&
        !isOperationCancelled(environment.mutation.error)));

  const enterLayoutMode = useCallback(() => {
    if (!access.canManage || !savedScene || actionBusy) return;
    environment.mutation.reset();
    draft.enterLayoutMode(savedScene, effectiveSceneId);
    if (savedScene.instruments.length === 0) {
      onOpenHubRef.current();
    }
  }, [
    access.canManage,
    savedScene,
    actionBusy,
    environment.mutation,
    draft,
    effectiveSceneId,
  ]);

  const reloadLatestScene = useCallback(async () => {
    if (!access.canManage || actionBusy) return;
    const targetSceneId = activeSceneIdRef.current;
    const refetched = await environment.environment.refetch();
    if (
      activeSceneIdRef.current !== targetSceneId ||
      !accessRef.current.canManage
    )
      return;
    const latestScene = refetched.data ?? savedSceneRef.current;
    if (!latestScene) return;
    environment.mutation.reset();
    draft.rebaseToLatest(latestScene);
  }, [
    access.canManage,
    actionBusy,
    environment.environment,
    environment.mutation,
    draft,
  ]);

  const saveLayout = useCallback(() => {
    if (
      !access.canManage ||
      !draft.draftScene ||
      !draft.dirty ||
      actionBusy ||
      revisionConflict
    ) {
      return;
    }
    const targetSceneId = activeSceneIdRef.current;
    void environment
      .saveScene(draft.draftScene)
      .then(() => {
        if (activeSceneIdRef.current !== targetSceneId) return;
        draft.exitLayoutMode();
        onCloseHubRef.current();
      })
      .catch(() => {});
  }, [access.canManage, draft, actionBusy, revisionConflict, environment]);

  const requestDiscardLayout = useCallback(() => {
    if (!access.canManage || actionBusy) return;
    if (draft.dirty) {
      setConfirmError("");
      setConfirmDialog({ kind: "discard" });
      return;
    }
    draft.exitLayoutMode();
    onCloseHubRef.current();
  }, [access.canManage, actionBusy, draft]);

  const requestStart = useCallback(() => {
    if (!access.canOperate || actionBusy) return;
    if (otherSceneRunning) {
      setConfirmError("");
      setConfirmDialog({
        kind: "switch-running",
        runningName: runningSceneName ?? runningSceneId ?? "",
        targetName:
          activeSceneSummary?.name ??
          savedScene?.name ??
          translate("capsule.simulation.title"),
      });
      return;
    }
    void environment.startSimulation().catch(() => {});
  }, [
    access.canOperate,
    actionBusy,
    otherSceneRunning,
    runningSceneName,
    runningSceneId,
    activeSceneSummary?.name,
    savedScene?.name,
    translate,
    environment,
  ]);

  const stopSimulation = useCallback(() => {
    if (!access.canOperate || actionBusy) return;
    void environment.stopSimulation().catch(() => {});
  }, [access.canOperate, actionBusy, environment]);

  const resetSimulation = useCallback(() => {
    if (!access.canOperate || actionBusy || !canReset) return;
    void environment.resetSimulation().catch(() => {});
  }, [access.canOperate, actionBusy, canReset, environment]);

  const requestStopToEdit = useCallback(() => {
    if (!access.canManage || actionBusy) return;
    setConfirmError("");
    setConfirmDialog({ kind: "stop-to-edit" });
  }, [access.canManage, actionBusy]);

  const cancelConfirmDialog = useCallback(() => {
    if (confirmBusyRef.current) return;
    setConfirmDialog(null);
    setConfirmError("");
  }, []);

  const { editing: draftEditing, exitLayoutMode } = draft;
  const previousCanManageRef = useRef(access.canManage);

  useEffect(() => {
    const wasCanManage = previousCanManageRef.current;
    previousCanManageRef.current = access.canManage;
    if (!access.canManage) {
      if (draftEditing) {
        exitLayoutMode();
      }
      if (draftEditing || wasCanManage) {
        onCloseHubRef.current();
      }
      if (
        confirmDialog?.kind === "stop-to-edit" ||
        confirmDialog?.kind === "discard"
      ) {
        cancelConfirmDialog();
      }
    }
    if (!access.canOperate && confirmDialog !== null) {
      cancelConfirmDialog();
    }
  }, [
    access.canManage,
    access.canOperate,
    cancelConfirmDialog,
    confirmBusy,
    confirmDialog,
    draftEditing,
    exitLayoutMode,
  ]);

  const executeConfirmDialog = useCallback(async () => {
    if (!confirmDialog || confirmBusyRef.current) return;
    const requiresManage =
      confirmDialog.kind === "stop-to-edit" || confirmDialog.kind === "discard";
    if (requiresManage && !accessRef.current.canManage) {
      setConfirmDialog(null);
      setConfirmError("");
      return;
    }
    if (!requiresManage && !accessRef.current.canOperate) {
      setConfirmDialog(null);
      setConfirmError("");
      return;
    }
    const targetSceneId = activeSceneIdRef.current;
    const targetEffectiveSceneId = effectiveSceneIdRef.current;
    confirmBusyRef.current = true;
    setConfirmBusy(true);
    setConfirmError("");
    try {
      if (confirmDialog.kind === "stop-to-edit") {
        await environment.stopSimulation();
        if (
          activeSceneIdRef.current !== targetSceneId ||
          !accessRef.current.canManage
        ) {
          setConfirmDialog(null);
          setConfirmError("");
          return;
        }
        setConfirmDialog(null);
        const freshScene =
          environment.readCachedScene?.(targetSceneId) ?? savedSceneRef.current;
        if (freshScene) {
          draft.enterLayoutMode(freshScene, targetEffectiveSceneId);
          if (freshScene.instruments.length === 0) {
            onOpenHubRef.current();
          }
        }
      } else if (confirmDialog.kind === "switch-running") {
        await environment.switchAndStartSimulation();
        setConfirmDialog(null);
        setConfirmError("");
      } else {
        draft.exitLayoutMode();
        onCloseHubRef.current();
        setConfirmDialog(null);
      }
    } catch (error) {
      if (
        activeSceneIdRef.current !== targetSceneId ||
        (requiresManage && !accessRef.current.canManage) ||
        (!requiresManage && !accessRef.current.canOperate)
      ) {
        setConfirmDialog(null);
        setConfirmError("");
      } else if (!isOperationCancelled(error)) {
        setConfirmError(
          translateRuntimeFailure(
            error,
            "capsule.simulation.builder.unavailable",
            translate,
          ),
        );
      }
    } finally {
      confirmBusyRef.current = false;
      setConfirmBusy(false);
    }
  }, [confirmDialog, environment, draft, translate]);

  const confirmCopy = useMemo(
    () => resolveSimulationConfirmCopy(confirmDialog, translate),
    [confirmDialog, translate],
  );

  return {
    editing,
    activeSceneId,
    activeSceneSummary,
    runningSceneId,
    runningSceneName,
    effectiveSceneId,
    otherSceneRunning,
    isThisSceneRunning,
    effectiveRuntimeState,
    canReset,
    hasPhysical,
    allowLiveTwins,
    savedScene,
    activeScene,
    activeRoom,
    revisionConflict,
    actionBusy,
    confirmDialog,
    confirmCopy,
    confirmBusy,
    confirmError,
    builderError,
    environmentFailed,
    enterLayoutMode,
    reloadLatestScene,
    saveLayout,
    requestDiscardLayout,
    requestStart,
    stopSimulation,
    resetSimulation,
    requestStopToEdit,
    cancelConfirmDialog,
    executeConfirmDialog,
  };
}
