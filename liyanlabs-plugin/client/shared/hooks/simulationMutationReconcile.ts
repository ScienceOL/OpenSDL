import type {
  InvalidateQueryFilters,
  QueryClient,
} from "@tanstack/react-query";
import {
  PluginFailureError,
  type PluginFailure,
} from "@liyanlabs/plugin-sdk";
import type { SimulationStatus } from "../contract";
import {
  resolveBuiltinRoom,
  type ResolvedEnvironment,
  type RoomLayout,
} from "../core/environmentAsset";
import { callOpenSDLAction, callOpenSDLTool } from "../core/opensdlClient";
import type { SceneInstrument, SimulationEnvironment } from "../core/sceneEdits";
import type { OpenSDLContext } from "../runtime";
import { createMutationSyncGuard } from "./mutationSyncGuard";
import {
  simulationEnvironmentQueryKey,
  simulationRootQueryKey,
  simulationSceneScopeKey,
  simulationStatusQueryKey,
} from "./simulationQueryKeys";
import { scenesGuard, scenesRootQueryKey } from "./useScenes";
import { roomAssetQueryKey } from "./useRoomAsset";

export {
  simulationEnvironmentQueryKey,
  simulationRootQueryKey,
  simulationSceneScopeKey,
  simulationStatusQueryKey,
};

export type SimulationRuntimeStatus = SimulationStatus;

export interface SimulationEnvironmentRpcResponse {
  scene_id: string;
  revision: number;
  room: string;
  name: string;
  description?: string;
  instruments: SceneInstrument[];
  previews?: Record<string, string>;
  room_layout?: RoomLayout | null;
  simulation?: SimulationStatus | null;
}

export interface SimulationSaveRpcResponse
  extends SimulationEnvironmentRpcResponse {
  conflict: boolean;
  last_error: PluginFailure | null;
}

export interface SimulationMutationRequest {
  operation:
    | "simulation.save"
    | "simulation.start"
    | "simulation.stop"
    | "simulation.reset"
    | "simulation.switch-start";
  environment?: SimulationEnvironment | null;
  sceneId?: string | null;
}

export class SimulationRevisionConflictError extends Error {
  readonly latestRevision: number;

  constructor(latestRevision: number) {
    super("Scene definition changed · " + latestRevision);
    this.name = "SimulationRevisionConflictError";
    this.latestRevision = latestRevision;
  }
}

export function isSimulationRevisionConflictError(
  error: unknown,
): error is SimulationRevisionConflictError {
  return error instanceof SimulationRevisionConflictError;
}

export interface SimulationEnvironmentInspection {
  scene: SimulationEnvironment;
  previews?: Record<string, string>;
  roomLayout?: RoomLayout | null;
}

export interface SimulationMutationOutcome {
  response: SimulationStatus | null;
  savedInspection?: SimulationEnvironmentInspection;
  targetIdentity: string;
  targetSceneId: string | null;
  targetSceneScopeKey: string;
}

export const simulationGuard = createMutationSyncGuard();

export function simulationScopeGuardKey(
  identity: string,
  sceneScopeKey: string,
): string {
  return `${identity}:${sceneScopeKey}`;
}

export function simulationIdentityGuardKey(identity: string): string {
  return `${identity}:*`;
}

export function toEnvironmentInspection(
  response: SimulationEnvironmentRpcResponse,
): SimulationEnvironmentInspection {
  return {
    scene: {
      scene_id: response.scene_id,
      revision: response.revision,
      room: response.room,
      name: response.name,
      description: response.description ?? "",
      instruments: response.instruments,
    },
    previews: response.previews,
    roomLayout: response.room_layout ?? null,
  };
}

export function fetchGuardedSimulationEnvironment(
  context: Pick<OpenSDLContext, "identity" | "tools">,
  cache: QueryClient,
  sceneId: string | null | undefined,
  signal?: AbortSignal,
): Promise<SimulationEnvironmentInspection | null> {
  const targetIdentity = context.identity;
  const sceneScopeKey = simulationSceneScopeKey(sceneId);
  const sceneKey = simulationEnvironmentQueryKey(targetIdentity, sceneId);
  const scopeGuardKey = simulationScopeGuardKey(targetIdentity, sceneScopeKey);
  return simulationGuard.runGuardedQuery({
    keys: [scopeGuardKey],
    signal,
    readCached: () =>
      cache.getQueryData<SimulationEnvironmentInspection | null>(sceneKey),
    fetchValue: async () => {
      const result = await callOpenSDLTool<
        SimulationEnvironmentRpcResponse | null
      >(
        context,
        "simulation.environment",
        sceneId ? { scene_id: sceneId } : {},
        { signal },
      );
      return result === null ? null : toEnvironmentInspection(result);
    },
  });
}

export function requireSimulationStatusResult(
  result: SimulationStatus,
): SimulationStatus {
  if (result.last_error) {
    throw new PluginFailureError(result.last_error);
  }
  return result;
}

export function requireSimulationSaveResult(
  result: SimulationSaveRpcResponse,
): {
  readonly status: SimulationStatus | null;
  readonly savedInspection: SimulationEnvironmentInspection;
} {
  if (result.conflict) {
    throw new SimulationRevisionConflictError(result.revision);
  }
  if (result.last_error) {
    throw new PluginFailureError(result.last_error);
  }
  const savedInspection = toEnvironmentInspection(result);
  return { status: result.simulation ?? null, savedInspection };
}

export async function executeSimulationMutationRpc(
  invocationContext: OpenSDLContext,
  request: SimulationMutationRequest,
  targetSceneId: string | null,
): Promise<{
  readonly response: SimulationStatus | null;
  readonly savedInspection?: SimulationEnvironmentInspection;
}> {
  if (request.operation === "simulation.save") {
    const environment = request.environment;
    if (!environment) {
      throw new Error("No scene changes to apply");
    }
    if (environment.revision < 1) {
      throw new Error("Scene revision must be at least 1");
    }
    const payload: Record<string, unknown> = {
      ...(targetSceneId ? { scene_id: targetSceneId } : {}),
      revision: environment.revision,
      name: environment.name,
      instruments: environment.instruments,
    };
    if (environment.description !== undefined) {
      payload.description = environment.description;
    }
    if (environment.room !== undefined) {
      payload.room = environment.room;
    }
    const result = await callOpenSDLAction<SimulationSaveRpcResponse>(
      invocationContext,
      "simulation.save",
      payload,
      { signal: invocationContext.signal },
    );
    const { status, savedInspection } = requireSimulationSaveResult(result);
    return { response: status, savedInspection };
  }
  if (request.operation === "simulation.switch-start") {
    const stopResult = await callOpenSDLAction<SimulationStatus>(
      invocationContext,
      "simulation.stop",
      {},
      { signal: invocationContext.signal },
    );
    requireSimulationStatusResult(stopResult);
    const startResult = await callOpenSDLAction<SimulationStatus>(
      invocationContext,
      "simulation.start",
      targetSceneId ? { scene_id: targetSceneId } : {},
      { signal: invocationContext.signal },
    );
    return { response: requireSimulationStatusResult(startResult) };
  }
  const payload =
    request.operation === "simulation.start" && targetSceneId
      ? { scene_id: targetSceneId }
      : {};
  const result = await callOpenSDLAction<SimulationStatus>(
    invocationContext,
    request.operation,
    payload,
    { signal: invocationContext.signal },
  );
  return { response: requireSimulationStatusResult(result) };
}

function invalidateQueryInBackground(
  cache: QueryClient,
  filters: InvalidateQueryFilters,
): void {
  void cache.invalidateQueries(filters).catch(() => {});
}

export async function cancelSimulationQueriesForMutation({
  cache,
  targetIdentity,
  targetSceneId,
  operation,
}: {
  readonly cache: QueryClient;
  readonly targetIdentity: string;
  readonly targetSceneId: string | null;
  readonly operation: SimulationMutationRequest["operation"];
}): Promise<void> {
  const cancellations: Promise<void>[] = [
    cache.cancelQueries({
      queryKey: scenesRootQueryKey(targetIdentity),
    }),
    cache.cancelQueries({
      queryKey: simulationStatusQueryKey(targetIdentity),
    }),
  ];
  if (operation === "simulation.save") {
    cancellations.push(
      cache.cancelQueries({
        queryKey: simulationEnvironmentQueryKey(targetIdentity, targetSceneId),
      }),
    );
  }
  await Promise.all(cancellations);
}

export function commitSimulationMutationOutcome({
  cache,
  request,
  outcome,
  scopeGuardKey,
  identityGuardKey,
  scenesGeneration,
  scopeGeneration,
  identityGeneration,
  beginAwaitingSavedRoom,
}: {
  readonly cache: QueryClient;
  readonly request: SimulationMutationRequest;
  readonly outcome: SimulationMutationOutcome;
  readonly scopeGuardKey: string;
  readonly identityGuardKey: string;
  readonly scenesGeneration: number;
  readonly scopeGeneration: number;
  readonly identityGeneration: number;
  readonly beginAwaitingSavedRoom: (
    scopeKey: string,
    roomRef: string,
  ) => () => void;
}): boolean {
  const {
    response,
    savedInspection,
    targetIdentity,
    targetSceneId,
    targetSceneScopeKey,
  } = outcome;
  scenesGuard.bumpIfCurrent(targetIdentity, scenesGeneration);
  const scopeCurrent = simulationGuard.bumpIfCurrent(
    scopeGuardKey,
    scopeGeneration,
  );
  const identityCurrent = simulationGuard.bumpIfCurrent(
    identityGuardKey,
    identityGeneration,
  );
  const stateApplied = scopeCurrent && identityCurrent;
  if (!stateApplied) {
    return false;
  }
  if (response !== null) {
    cache.setQueryData<SimulationStatus>(
      simulationStatusQueryKey(targetIdentity),
      response,
    );
  } else {
    simulationGuard.markNeedsReconcile(identityGuardKey);
  }
  if (request.operation === "simulation.save" && savedInspection) {
    const savedScene = savedInspection.scene;
    const targetSceneKey = simulationEnvironmentQueryKey(
      targetIdentity,
      targetSceneId,
    );
    const previousScene =
      cache.getQueryData<SimulationEnvironmentInspection | null>(
        targetSceneKey,
      )?.scene;
    const savedRoomRef = savedScene.room;
    const targetRoomQueryKey =
      savedRoomRef && !resolveBuiltinRoom(savedRoomRef)
        ? roomAssetQueryKey(targetIdentity, savedRoomRef)
        : null;
    const shouldInvalidateRoom =
      targetRoomQueryKey !== null &&
      !savedInspection.roomLayout &&
      (previousScene?.room !== savedRoomRef ||
        cache.getQueryData<ResolvedEnvironment>(targetRoomQueryKey) ===
          undefined);
    const clearAwaiting =
      shouldInvalidateRoom && savedRoomRef
        ? beginAwaitingSavedRoom(
            `${targetIdentity}:${targetSceneScopeKey}`,
            savedRoomRef,
          )
        : null;
    cache.setQueryData<SimulationEnvironmentInspection>(
      targetSceneKey,
      (previous) => ({
        scene: savedScene,
        previews: savedInspection.previews ?? previous?.previews,
        roomLayout: savedInspection.roomLayout ?? previous?.roomLayout,
      }),
    );
    if (shouldInvalidateRoom && targetRoomQueryKey && clearAwaiting) {
      void cache
        .invalidateQueries({
          queryKey: targetRoomQueryKey,
        })
        .catch(() => {})
        .finally(clearAwaiting);
    }
  }
  return true;
}

export function reconcileSimulationMutationSettlement({
  cache,
  targetIdentity,
  targetSceneId,
  scopeGuardKey,
  identityGuardKey,
  outcome,
  stateApplied,
}: {
  readonly cache: QueryClient;
  readonly targetIdentity: string;
  readonly targetSceneId: string | null;
  readonly scopeGuardKey: string;
  readonly identityGuardKey: string;
  readonly outcome: SimulationMutationOutcome | undefined;
  readonly stateApplied: boolean;
}): void {
  if (!outcome || !stateApplied) {
    simulationGuard.markNeedsReconcile(scopeGuardKey);
    simulationGuard.markNeedsReconcile(identityGuardKey);
  }
  scenesGuard.markNeedsReconcile(targetIdentity);
  const scenesEnd = scenesGuard.end(targetIdentity);
  const scopeEnd = simulationGuard.end(scopeGuardKey);
  const identityEnd = simulationGuard.end(identityGuardKey);

  if (scenesEnd.idle && scenesEnd.needsReconcile) {
    invalidateQueryInBackground(cache, {
      queryKey: scenesRootQueryKey(targetIdentity),
    });
  }
  const needsIdentityReconcile = identityEnd.idle && identityEnd.needsReconcile;
  const needsScopeReconcile = scopeEnd.idle && scopeEnd.needsReconcile;

  if (!outcome || !stateApplied) {
    if (needsIdentityReconcile) {
      invalidateQueryInBackground(cache, {
        queryKey: simulationStatusQueryKey(targetIdentity),
      });
    }
    if (needsScopeReconcile) {
      invalidateQueryInBackground(cache, {
        queryKey: simulationEnvironmentQueryKey(targetIdentity, targetSceneId),
      });
    }
    return;
  }

  if (needsScopeReconcile) {
    invalidateQueryInBackground(cache, {
      queryKey: simulationEnvironmentQueryKey(
        outcome.targetIdentity,
        outcome.targetSceneId,
      ),
    });
  }
  if (needsIdentityReconcile) {
    invalidateQueryInBackground(cache, {
      queryKey: simulationStatusQueryKey(outcome.targetIdentity),
    });
  }
}
