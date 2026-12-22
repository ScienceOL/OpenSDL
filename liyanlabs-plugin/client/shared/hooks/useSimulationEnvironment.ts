import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
} from "@tanstack/react-query";
import type { SimulationEnvironment } from "../core/sceneEdits";
import type { SimulationStatus } from "../contract";
import { callOpenSDLTool } from "../core/opensdlClient";
import { useSurfaceVisible } from "../core/viewActive";
import { refreshDevices, simulationAddress, useOpenSDL } from "../runtime";
import {
  cancelSimulationQueriesForMutation,
  commitSimulationMutationOutcome,
  executeSimulationMutationRpc,
  fetchGuardedSimulationEnvironment,
  reconcileSimulationMutationSettlement,
  simulationEnvironmentQueryKey,
  simulationGuard,
  simulationIdentityGuardKey,
  simulationSceneScopeKey,
  simulationScopeGuardKey,
  simulationStatusQueryKey,
  type SimulationEnvironmentInspection,
  type SimulationMutationOutcome,
  type SimulationMutationRequest,
  type SimulationRuntimeStatus,
} from "./simulationMutationReconcile";
import { scenesGuard } from "./useScenes";
import { readOpenSDLAccessSnapshot } from "../core/openSDLScope";
import {
  useSimulationRoomFallback,
  useStableQuerySnapshot,
} from "./useSimulationRoomFallback";

export {
  addSceneInstrument,
  editSceneInstrument,
  freeBenchPosition,
  isFiniteSceneVector,
  moveSceneInstrument,
  normalizeAngleRad,
  rotateSceneInstrument,
  setSceneInstrumentPose,
  type SceneInstrument,
  type SceneVector,
  type SimulationEnvironment,
} from "../core/sceneEdits";
export {
  SimulationRevisionConflictError,
  isSimulationRevisionConflictError,
  simulationEnvironmentQueryKey,
  simulationSceneScopeKey,
  simulationRootQueryKey,
  simulationStatusQueryKey,
  type SimulationEnvironmentRpcResponse,
  type SimulationMutationRequest,
  type SimulationRuntimeStatus,
  type SimulationSaveRpcResponse,
} from "./simulationMutationReconcile";

export interface UseSimulationEnvironmentOptions {
  readonly enabled?: boolean;
}

function useStableMutationSnapshot<TData, TError, TVariables>(
  rawMutation: UseMutationResult<TData, TError, TVariables>,
) {
  const {
    data,
    error,
    variables,
    isPending,
    isError,
    isSuccess,
    isIdle,
    status,
    reset,
    mutate,
    mutateAsync,
  } = rawMutation;
  return useMemo(
    () => ({
      data,
      error,
      variables,
      isPending,
      isError,
      isSuccess,
      isIdle,
      status,
      reset,
      mutate,
      mutateAsync,
    }),
    [
      data,
      error,
      variables,
      isPending,
      isError,
      isSuccess,
      isIdle,
      status,
      reset,
      mutate,
      mutateAsync,
    ],
  );
}

export function useSimulationEnvironment(
  sceneId?: string | null,
  roomRefOverride?: string | null,
  options?: UseSimulationEnvironmentOptions,
) {
  const context = useOpenSDL();
  const cache = useQueryClient();
  const inFlight = useRef(false);
  const pollingActive = useSurfaceVisible();
  const queryEnabled = pollingActive && (options?.enabled ?? true);
  const sceneScopeKey = simulationSceneScopeKey(sceneId);
  const roomScopeKey = `${context.identity}:${sceneScopeKey}`;
  const sceneKey = useMemo(
    () => simulationEnvironmentQueryKey(context.identity, sceneId),
    [context.identity, sceneId],
  );
  const statusKey = useMemo(
    () => simulationStatusQueryKey(context.identity),
    [context.identity],
  );
  const inspection = useQuery<SimulationEnvironmentInspection | null>({
    queryKey: sceneKey,
    enabled: queryEnabled,
    queryFn: ({ signal }) =>
      fetchGuardedSimulationEnvironment(context, cache, sceneId, signal),
    staleTime: Infinity,
    retry: false,
  });
  const refetchScene = inspection.refetch;
  const refetchEnvironment = useCallback(async () => {
    const result = await refetchScene();
    return { ...result, data: result.data?.scene };
  }, [refetchScene]);
  const environmentSnapshot = useStableQuerySnapshot(
    inspection,
    inspection.data?.scene,
  );
  const environment = useMemo(
    () => ({
      ...environmentSnapshot,
      refetch: refetchEnvironment,
    }),
    [environmentSnapshot, refetchEnvironment],
  );
  const statusQuery = useQuery({
    queryKey: statusKey,
    enabled: queryEnabled,
    queryFn: ({ signal }) => {
      const targetIdentity = context.identity;
      const identityGuardKey = simulationIdentityGuardKey(targetIdentity);
      return simulationGuard.runGuardedQuery({
        keys: [identityGuardKey],
        signal,
        readCached: () =>
          cache.getQueryData<SimulationRuntimeStatus>(statusKey),
        fetchValue: () =>
          callOpenSDLTool<SimulationStatus>(
            context,
            "simulation.status",
            {},
            { signal },
          ),
      });
    },
    refetchInterval: (query) =>
      queryEnabled
        ? query.state.data?.state === "starting"
          ? 1000
          : 5000
        : false,
    retry: false,
  });
  const status = useStableQuerySnapshot(statusQuery, statusQuery.data);
  const reportedRevision = status.data?.scene_revision;
  const reportedSceneId =
    status.data?.running_scene_id ?? status.data?.active_scene_id ?? null;
  const statusMatchesScene =
    !sceneId || !reportedSceneId || reportedSceneId === sceneId;
  useEffect(() => {
    if (!queryEnabled || !status.isSuccess) return;
    const read =
      cache.getQueryState<SimulationEnvironmentInspection | null>(sceneKey);
    if (read?.fetchStatus !== "idle") return;
    if (
      read.status === "error" ||
      (statusMatchesScene &&
        reportedRevision !== undefined &&
        ((read.data && reportedRevision > read.data.scene.revision) ||
          (read.data === null && reportedRevision >= 1)))
    )
      void refetchScene({ cancelRefetch: false });
  }, [
    cache,
    queryEnabled,
    sceneKey,
    statusMatchesScene,
    reportedRevision,
    status.isSuccess,
    status.dataUpdatedAt,
    refetchScene,
  ]);

  const beginAwaitingSavedRoomRef = useRef<
    (scopeKey: string, roomRef: string) => () => void
  >(() => () => {});

  const rawMutation = useMutation({
    mutationFn: async (
      request: SimulationMutationRequest,
    ): Promise<SimulationMutationOutcome> => {
      const snapshot = readOpenSDLAccessSnapshot(context.access);
      if (request.operation === "simulation.save") {
        if (!snapshot.canManage) {
          throw new Error("Manager role required to save simulation scenes");
        }
      } else if (!snapshot.canOperate) {
        throw new Error("Operator role required to control simulation");
      }
      if (inFlight.current) {
        throw new Error("Simulation operation already running");
      }
      if (request.operation === "simulation.save" && !request.environment) {
        throw new Error("No scene changes to apply");
      }
      if (
        request.operation === "simulation.save" &&
        request.environment &&
        request.environment.revision < 1
      ) {
        throw new Error("Scene revision must be at least 1");
      }
      inFlight.current = true;
      const invocationContext = context;
      const targetIdentity = invocationContext.identity;
      const targetSceneId =
        request.sceneId === undefined ? (sceneId ?? null) : request.sceneId;
      const targetSceneScopeKey = simulationSceneScopeKey(targetSceneId);
      const scopeGuardKey = simulationScopeGuardKey(
        targetIdentity,
        targetSceneScopeKey,
      );
      const identityGuardKey = simulationIdentityGuardKey(targetIdentity);
      const scenesGeneration = scenesGuard.begin(targetIdentity);
      const scopeGeneration = simulationGuard.begin(scopeGuardKey);
      const identityGeneration = simulationGuard.begin(identityGuardKey);
      let outcome: SimulationMutationOutcome | undefined;
      let stateApplied = false;
      try {
        await cancelSimulationQueriesForMutation({
          cache,
          targetIdentity,
          targetSceneId,
          operation: request.operation,
        });
        const { response, savedInspection } = await executeSimulationMutationRpc(
          invocationContext,
          request,
          targetSceneId,
        );
        outcome = {
          response,
          savedInspection,
          targetIdentity,
          targetSceneId,
          targetSceneScopeKey,
        };
        stateApplied = commitSimulationMutationOutcome({
          cache,
          request,
          outcome,
          scopeGuardKey,
          identityGuardKey,
          scenesGeneration,
          scopeGeneration,
          identityGeneration,
          beginAwaitingSavedRoom: beginAwaitingSavedRoomRef.current,
        });
        return outcome;
      } finally {
        try {
          refreshDevices(invocationContext, simulationAddress);
          reconcileSimulationMutationSettlement({
            cache,
            targetIdentity,
            targetSceneId,
            scopeGuardKey,
            identityGuardKey,
            outcome,
            stateApplied,
          });
        } finally {
          inFlight.current = false;
        }
      }
    },
  });
  const mutation = useStableMutationSnapshot(rawMutation);
  const mutateAsync = mutation.mutateAsync;

  const { room, beginAwaitingSavedRoom } = useSimulationRoomFallback({
    roomScopeKey,
    savedRoomRef: environment.data?.room,
    savedRoomLayout: inspection.data?.roomLayout,
    savedRoomPreviews: inspection.data?.previews,
    roomRefOverride,
    enabled: queryEnabled,
    mutationPending: mutation.isPending,
  });
  useEffect(() => {
    beginAwaitingSavedRoomRef.current = beginAwaitingSavedRoom;
  }, [beginAwaitingSavedRoom]);

  const saveScene = useCallback(
    async (nextScene: SimulationEnvironment) =>
      (
        await mutateAsync({
          operation: "simulation.save",
          environment: nextScene,
          sceneId,
        })
      ).response,
    [mutateAsync, sceneId],
  );

  const startSimulation = useCallback(
    async () =>
      (
        await mutateAsync({
          operation: "simulation.start",
          sceneId,
        })
      ).response,
    [mutateAsync, sceneId],
  );

  const stopSimulation = useCallback(
    async (targetSceneId?: string | null) =>
      (
        await mutateAsync({
          operation: "simulation.stop",
          sceneId: targetSceneId === undefined ? sceneId : targetSceneId,
        })
      ).response,
    [mutateAsync, sceneId],
  );

  const resetSimulation = useCallback(
    async () =>
      (
        await mutateAsync({
          operation: "simulation.reset",
          sceneId,
        })
      ).response,
    [mutateAsync, sceneId],
  );

  const switchAndStartSimulation = useCallback(
    async () =>
      (
        await mutateAsync({
          operation: "simulation.switch-start",
          sceneId,
        })
      ).response,
    [mutateAsync, sceneId],
  );

  const readCachedScene = useCallback(
    (targetSceneId?: string | null) =>
      cache.getQueryData<SimulationEnvironmentInspection | null>(
        simulationEnvironmentQueryKey(
          context.identity,
          targetSceneId === undefined ? sceneId : targetSceneId,
        ),
      )?.scene,
    [cache, context.identity, sceneId],
  );

  const previews = inspection.data?.previews;
  return useMemo(
    () => ({
      environment,
      previews,
      room,
      status,
      mutation,
      saveScene,
      startSimulation,
      stopSimulation,
      resetSimulation,
      switchAndStartSimulation,
      readCachedScene,
    }),
    [
      environment,
      previews,
      room,
      status,
      mutation,
      saveScene,
      startSimulation,
      stopSimulation,
      resetSimulation,
      switchAndStartSimulation,
      readCachedScene,
    ],
  );
}
