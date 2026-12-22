import { useCallback, useMemo } from "react";
import {
  replaceEqualDeep,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  CreateSceneArchiveInput,
  SceneArchiveListSnapshot,
  SceneArchiveMutationResult,
  SceneArchiveSummary,
  SimulationState,
  UpdateSceneArchiveInput,
} from "../contract";
import { useSurfaceVisible } from "../core/viewActive";
import { callOpenSDLAction, callOpenSDLTool } from "../core/opensdlClient";
import { useOpenSDL, type OpenSDLContext } from "../runtime";
import { compactPayload } from "./compactPayload";
import { createMutationSyncGuard } from "./mutationSyncGuard";
import { simulationRootQueryKey } from "./simulationQueryKeys";
import { readOpenSDLAccessSnapshot } from "../core/openSDLScope";

const EMPTY_SCENES: SceneArchiveSummary[] = [];

export const scenesGuard = createMutationSyncGuard();

export interface UseScenesOptions {
  readonly enabled?: boolean;
  readonly profileId?: string | null;
}

export function scenesRootQueryKey(identity: string) {
  return ["opensdl", "scenes", identity] as const;
}

export function scenesQueryKey(identity: string, profileId?: string | null) {
  return ["opensdl", "scenes", identity, profileId ?? ""] as const;
}

export function syncScenesCache(
  queryClient: QueryClient | undefined,
  identity: string,
  profileId: string | null | undefined,
  snapshot: SceneArchiveListSnapshot,
  expectedGeneration?: number,
): boolean {
  if (!queryClient) return false;
  if (
    expectedGeneration !== undefined &&
    scenesGuard.isStale(identity, expectedGeneration)
  ) {
    return false;
  }
  const queryKey = scenesQueryKey(identity, profileId);
  const previous = queryClient.getQueryData<SceneArchiveListSnapshot>(queryKey);
  const next = replaceEqualDeep(previous, snapshot);
  if (next !== previous) {
    queryClient.setQueryData(queryKey, next);
  }
  return true;
}

export function useScenes(options: UseScenesOptions = {}) {
  const { enabled = true, profileId = null } = options;
  const context = useOpenSDL();
  const queryClient = useQueryClient();
  const pollingActive = useSurfaceVisible() && enabled;
  const queryKey = useMemo(
    () => scenesQueryKey(context.identity, profileId),
    [context.identity, profileId],
  );

  const query = useQuery<SceneArchiveListSnapshot>({
    queryKey,
    enabled: pollingActive,
    queryFn: ({ signal }) => {
      const targetIdentity = context.identity;
      return scenesGuard.runGuardedQuery({
        keys: [targetIdentity],
        signal,
        readCached: () =>
          queryClient.getQueryData<SceneArchiveListSnapshot>(queryKey),
        fetchValue: () =>
          callOpenSDLTool<SceneArchiveListSnapshot>(
            context,
            "simulation.scenes.list",
            {},
            { signal },
          ),
      });
    },
    refetchInterval: pollingActive ? 5000 : false,
    retry: false,
  });

  const runSceneMutation = useCallback(
    async <TResult>(
      execute: (invocationContext: OpenSDLContext) => Promise<TResult>,
      extractSnapshot: (result: TResult) => SceneArchiveListSnapshot,
    ): Promise<TResult> => {
      const invocationContext = context;
      const targetIdentity = invocationContext.identity;
      const targetProfileId = profileId;
      const targetQueryKey = scenesQueryKey(targetIdentity, targetProfileId);
      const mutationGeneration = scenesGuard.begin(targetIdentity);
      let succeeded = false;
      let scenesSynced = false;
      try {
        await queryClient.cancelQueries({
          queryKey: targetQueryKey,
        });
        const result = await execute(invocationContext);
        succeeded = true;
        if (scenesGuard.bumpIfCurrent(targetIdentity, mutationGeneration)) {
          scenesSynced = syncScenesCache(
            queryClient,
            targetIdentity,
            targetProfileId,
            extractSnapshot(result),
          );
        }
        if (!scenesSynced) {
          scenesGuard.markNeedsReconcile(targetIdentity);
        }
        void queryClient
          .invalidateQueries({
            queryKey: simulationRootQueryKey(targetIdentity),
          })
          .catch(() => {});
        return result;
      } finally {
        const endResult = scenesGuard.end(targetIdentity);
        const shouldInvalidateScenes =
          endResult.idle &&
          (endResult.needsReconcile ||
            (!succeeded &&
              queryClient.getQueryData(targetQueryKey) === undefined));
        if (shouldInvalidateScenes) {
          void queryClient
            .invalidateQueries({
              queryKey: targetQueryKey,
            })
            .catch(() => {});
        }
      }
    },
    [queryClient, context, profileId],
  );

  const selectMutation = useMutation({
    mutationFn: (sceneId: string) =>
      runSceneMutation(
        (invocationContext) => {
          if (!readOpenSDLAccessSnapshot(invocationContext.access).canOperate) {
            throw new Error("Operator role required to select scenes");
          }
          return callOpenSDLAction<SceneArchiveListSnapshot>(
            invocationContext,
            "simulation.scenes.select",
            { scene_id: sceneId },
            { signal: invocationContext.signal },
          );
        },
        (snapshot) => snapshot,
      ),
  });

  const createMutation = useMutation({
    mutationFn: (input: CreateSceneArchiveInput) =>
      runSceneMutation(
        (invocationContext) => {
          if (!readOpenSDLAccessSnapshot(invocationContext.access).canManage) {
            throw new Error("Manager role required to create scenes");
          }
          return callOpenSDLAction<SceneArchiveMutationResult>(
            invocationContext,
            "simulation.scenes.create",
            compactPayload(input),
            { signal: invocationContext.signal },
          );
        },
        (result) => ({
          active_scene_id: result.active_scene_id,
          running_scene_id: result.running_scene_id,
          simulation_state: result.simulation_state,
          scenes: result.scenes,
        }),
      ),
  });

  const updateMutation = useMutation({
    mutationFn: (input: UpdateSceneArchiveInput) =>
      runSceneMutation(
        (invocationContext) => {
          if (!readOpenSDLAccessSnapshot(invocationContext.access).canManage) {
            throw new Error("Manager role required to update scenes");
          }
          return callOpenSDLAction<SceneArchiveMutationResult>(
            invocationContext,
            "simulation.scenes.update",
            compactPayload(input),
            { signal: invocationContext.signal },
          );
        },
        (result) => ({
          active_scene_id: result.active_scene_id,
          running_scene_id: result.running_scene_id,
          simulation_state: result.simulation_state,
          scenes: result.scenes,
        }),
      ),
  });

  const deleteMutation = useMutation({
    mutationFn: (sceneId: string) =>
      runSceneMutation(
        (invocationContext) => {
          if (!readOpenSDLAccessSnapshot(invocationContext.access).canManage) {
            throw new Error("Manager role required to delete scenes");
          }
          return callOpenSDLAction<SceneArchiveListSnapshot>(
            invocationContext,
            "simulation.scenes.delete",
            { scene_id: sceneId },
            { signal: invocationContext.signal },
          );
        },
        (snapshot) => snapshot,
      ),
  });

  const scenes = query.data?.scenes ?? EMPTY_SCENES;
  const activeSceneId = query.data?.active_scene_id ?? null;
  const runningSceneId = query.data?.running_scene_id ?? null;
  const simulationState: SimulationState =
    query.data?.simulation_state ?? "stopped";
  const activeScene = useMemo(
    () => scenes.find((item) => item.id === activeSceneId) ?? scenes[0] ?? null,
    [scenes, activeSceneId],
  );
  const runningScene = useMemo(
    () =>
      runningSceneId
        ? (scenes.find((item) => item.id === runningSceneId) ?? null)
        : null,
    [scenes, runningSceneId],
  );

  const selectScene = selectMutation.mutateAsync;
  const createScene = createMutation.mutateAsync;
  const updateScene = updateMutation.mutateAsync;
  const deleteScene = deleteMutation.mutateAsync;
  const busy =
    selectMutation.isPending ||
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending;

  return useMemo(
    () => ({
      query,
      scenes,
      activeSceneId,
      activeScene,
      runningSceneId,
      runningScene,
      simulationState,
      busy,
      selectScene,
      createScene,
      updateScene,
      deleteScene,
      selectMutation,
      createMutation,
      updateMutation,
      deleteMutation,
    }),
    [
      query,
      scenes,
      activeSceneId,
      activeScene,
      runningSceneId,
      runningScene,
      simulationState,
      busy,
      selectScene,
      createScene,
      updateScene,
      deleteScene,
      selectMutation,
      createMutation,
      updateMutation,
      deleteMutation,
    ],
  );
}
