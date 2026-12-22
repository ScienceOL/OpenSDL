import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  HubConfigSnapshot,
  RuntimeStatus,
  SavedLaboratoryConnection,
} from "../contract";
import type { RoomLayout } from "../core/environmentAsset";
import {
  buildLiveLabTwinEntities,
  type HubModelHint,
  type LiveTwinPoseOverrides,
  type LiveTwinSceneEntity,
} from "../core/liveLabSimulation";
import {
  isFiniteSceneVector,
  normalizeAngleRad,
  type SceneInstrument,
  type SceneVector,
  type SimulationEnvironment,
} from "../core/sceneEdits";
import { SIMULATION_SCENE_MAX_ENTITIES } from "../core/simulationSceneDisplay";
import { callOpenSDLAction, callOpenSDLTool } from "../core/opensdlClient";
import { refreshDevices, useOpenSDL, type OpenSDLContext } from "../runtime";
import { useSurfaceVisible } from "../core/viewActive";
import { setActiveHubOrigin } from "../service/hubService";
import type { HubAssetVersion } from "../types/hub";
import { querySimulationCatalog } from "./queries/useHubQueries";
import { usePhysicalLaboratoryDevices } from "./usePhysicalLaboratoryDevices";
import {
  runtimeInspectQueryKey,
  syncRuntimeInspectCache,
} from "./useRuntimeSettings";
import { useOpenSDLAccess } from "./useOpenSDLAccess";

const DUPLICATE_IMPORT_DISTANCE_M = 0.05;
const LAB_INSPECT_INTERVAL_MS = 5000;
const LAB_INSPECT_STALE_MS = 4000;

interface LaboratoryInspectionSnapshot {
  connections?: SavedLaboratoryConnection[];
  selected_profile_id?: string | null;
  status?: RuntimeStatus;
  hub?: HubConfigSnapshot | null;
}

export interface ImportLiveLabResult {
  importedCount: number;
  skippedNames: string[];
  nextScene: SimulationEnvironment;
}

export interface ImportLiveLabOptions {
  readonly signal?: AbortSignal;
  readonly resolveCurrentScene?: () => SimulationEnvironment | null;
}

export interface UseLiveLabTwinsOptions {
  readonly pollRuntimeInspection?: boolean;
}

function combineAbortSignals(
  first: AbortSignal,
  second?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  if (!second) {
    return { signal: first, cleanup: () => {} };
  }
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };
  if (first.aborted || second.aborted) {
    abort();
    return { signal: controller.signal, cleanup: () => {} };
  }
  first.addEventListener("abort", abort, { once: true });
  second.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    cleanup: () => {
      first.removeEventListener("abort", abort);
      second.removeEventListener("abort", abort);
    },
  };
}

function createAbortError(): Error {
  const abortError = new Error("Import aborted");
  abortError.name = "AbortError";
  return abortError;
}

function hubHintKey(hint: HubModelHint): string {
  return `${hint.namespace}/${hint.name}`;
}

async function resolveHintAsset(
  context: Pick<OpenSDLContext, "tools">,
  hint: HubModelHint,
  signal?: AbortSignal,
): Promise<HubAssetVersion | null> {
  const page = await querySimulationCatalog(
    context,
    {
      type: "all",
      query: hint.name,
      limit: 20,
    },
    signal,
  );
  const exactNamespace = page.items.find(
    (item) => item.namespace === hint.namespace && item.name === hint.name,
  );
  if (exactNamespace) return exactNamespace;
  return page.items.find((item) => item.name === hint.name) ?? null;
}

function allocateUniqueInstrumentId(
  baseName: string,
  usedIds: Set<string>,
): string {
  const sanitized = baseName.trim() || "instrument";
  let candidate = sanitized;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${sanitized}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

export function useLiveLabTwins(
  roomLayout?: RoomLayout | null,
  enabled = true,
  options?: UseLiveLabTwinsOptions,
) {
  const context = useOpenSDL();
  const access = useOpenSDLAccess();
  const queryClient = useQueryClient();
  const identity = context.identity;
  const pollingActive =
    useSurfaceVisible() &&
    enabled &&
    !(access.isShared && access.deviceOnline === false);
  const pollRuntimeInspection = options?.pollRuntimeInspection ?? true;
  const inspectKey = useMemo(
    () => runtimeInspectQueryKey(identity),
    [identity],
  );
  const inspectQuery = useQuery({
    queryKey: inspectKey,
    queryFn: async ({ signal }) => {
      const incoming = await callOpenSDLTool<LaboratoryInspectionSnapshot>(
        context,
        "runtime.inspect",
        {},
        { signal },
      );
      if (!signal.aborted && incoming?.hub?.origin) {
        setActiveHubOrigin(incoming.hub.origin);
      }
      return incoming;
    },
    enabled: pollingActive,
    refetchInterval:
      pollingActive && pollRuntimeInspection ? LAB_INSPECT_INTERVAL_MS : false,
    staleTime: pollRuntimeInspection ? LAB_INSPECT_STALE_MS : Infinity,
    refetchOnMount: pollRuntimeInspection,
    refetchOnWindowFocus: pollRuntimeInspection,
    refetchOnReconnect: pollRuntimeInspection,
    retry: false,
  });

  const [connectState, setConnectState] = useState<{
    identity: string;
    connecting: boolean;
    error: boolean;
  }>({ identity, connecting: false, error: false });
  const connectingRef = useRef(false);
  const connectingLaboratory =
    connectState.identity === identity ? connectState.connecting : false;
  const connectLaboratoryError =
    connectState.identity === identity ? connectState.error : false;

  const laboratoryState = inspectQuery.data?.status?.state ?? "";
  const runtimeInspectLoaded = inspectQuery.status !== "pending";
  const { selectedProfileId, savedConnection } = useMemo(() => {
    const connections = inspectQuery.data?.connections ?? [];
    const selectedId = inspectQuery.data?.selected_profile_id ?? null;
    const matched =
      (selectedId
        ? connections.find((item) => item.id === selectedId)
        : null) ??
      connections[0] ??
      null;
    return {
      selectedProfileId: selectedId ?? matched?.id ?? null,
      savedConnection: matched,
    };
  }, [inspectQuery.data]);

  const laboratoryRunning = enabled && laboratoryState === "running";
  const { devices: liveDevices, devicesQuery } = usePhysicalLaboratoryDevices(
    laboratoryRunning,
    selectedProfileId ?? undefined,
  );

  const [overrides, setOverrides] = useState<LiveTwinPoseOverrides>({});
  const [showLiveLabTwins, setShowLiveLabTwinsState] = useState<boolean>(true);

  const twins: LiveTwinSceneEntity[] = useMemo(
    () => buildLiveLabTwinEntities(liveDevices, roomLayout, overrides),
    [liveDevices, roomLayout, overrides],
  );

  const twinsRef = useRef(twins);
  const liveDevicesRef = useRef(liveDevices);
  const overridesRef = useRef(overrides);

  useEffect(() => {
    twinsRef.current = twins;
    liveDevicesRef.current = liveDevices;
    overridesRef.current = overrides;
  }, [twins, liveDevices, overrides]);

  useEffect(() => {
    const empty: LiveTwinPoseOverrides = {};
    overridesRef.current = empty;
    setOverrides(empty);
    setShowLiveLabTwinsState(true);
  }, [identity]);

  const setShowLiveLabTwins = useCallback((next: boolean) => {
    setShowLiveLabTwinsState(next);
  }, []);

  const commitOverrides = useCallback(
    (
      updater: (current: LiveTwinPoseOverrides) => LiveTwinPoseOverrides,
    ): void => {
      const next = updater(overridesRef.current);
      overridesRef.current = next;
      setOverrides(next);
    },
    [],
  );

  const moveTwin = useCallback(
    (twinId: string, position: SceneVector) => {
      if (!isFiniteSceneVector(position)) return;
      const matched = twinsRef.current.find((twin) => twin.id === twinId);
      commitOverrides((current) => {
        const existing = current[twinId];
        const rotation: SceneVector = existing
          ? [existing.rotation[0], existing.rotation[1], existing.rotation[2]]
          : matched
            ? [matched.rotation[0], matched.rotation[1], matched.rotation[2]]
            : [0, 0, 0];
        return {
          ...current,
          [twinId]: {
            position: [position[0], position[1], position[2]],
            rotation,
          },
        };
      });
    },
    [commitOverrides],
  );

  const rotateTwin = useCallback(
    (twinId: string, deltaRad: number) => {
      if (!Number.isFinite(deltaRad)) return;
      const matched = twinsRef.current.find((twin) => twin.id === twinId);
      commitOverrides((current) => {
        const existing = current[twinId];
        const position: SceneVector = existing
          ? [existing.position[0], existing.position[1], existing.position[2]]
          : matched
            ? [matched.position[0], matched.position[1], matched.position[2]]
            : [0, 0, 0];
        const baseRotation: SceneVector = existing
          ? existing.rotation
          : matched
            ? matched.rotation
            : [0, 0, 0];
        return {
          ...current,
          [twinId]: {
            position,
            rotation: [
              baseRotation[0],
              normalizeAngleRad(baseRotation[1] + deltaRad),
              baseRotation[2],
            ],
          },
        };
      });
    },
    [commitOverrides],
  );

  const setTwinPose = useCallback(
    (twinId: string, position: SceneVector, rotation: SceneVector) => {
      if (!isFiniteSceneVector(position) || !isFiniteSceneVector(rotation)) {
        return;
      }
      commitOverrides((current) => ({
        ...current,
        [twinId]: {
          position: [position[0], position[1], position[2]],
          rotation: [rotation[0], normalizeAngleRad(rotation[1]), rotation[2]],
        },
      }));
    },
    [commitOverrides],
  );

  const resetTwinLayout = useCallback(() => {
    const empty: LiveTwinPoseOverrides = {};
    overridesRef.current = empty;
    setOverrides(empty);
  }, []);

  const connectLaboratory = useCallback(async (): Promise<boolean> => {
    if (!access.canConfigureRuntime || !savedConnection || connectingRef.current)
      return false;
    connectingRef.current = true;
    setConnectState({ identity, connecting: true, error: false });
    try {
      const incoming = await callOpenSDLAction<LaboratoryInspectionSnapshot>(
        context,
        "runtime.connect",
        {
          profile_id: savedConnection.id,
          connection: savedConnection.connection,
        },
        { signal: context.signal },
      );
      if (!context.signal.aborted) {
        if (incoming?.hub?.origin) {
          setActiveHubOrigin(incoming.hub.origin);
        }
        syncRuntimeInspectCache(queryClient, identity, incoming);
      }
      const connected = incoming?.status?.state === "running";
      if (!context.signal.aborted) {
        if (connected) {
          refreshDevices(context);
          setConnectState({ identity, connecting: false, error: false });
        } else {
          setConnectState({ identity, connecting: false, error: true });
        }
      }
      return connected;
    } catch {
      if (!context.signal.aborted) {
        setConnectState({ identity, connecting: false, error: true });
      }
      return false;
    } finally {
      connectingRef.current = false;
    }
  }, [
    access.canConfigureRuntime,
    savedConnection,
    identity,
    context,
    queryClient,
  ]);

  const importLiveLabToHubScene = useCallback(
    async (
      scene: SimulationEnvironment,
      targetRoomLayout: RoomLayout,
      options?: ImportLiveLabOptions,
    ): Promise<ImportLiveLabResult> => {
      const { signal, cleanup } = combineAbortSignals(
        context.signal,
        options?.signal,
      );
      if (signal.aborted) {
        cleanup();
        throw createAbortError();
      }
      const candidateTwins = buildLiveLabTwinEntities(
        liveDevicesRef.current,
        targetRoomLayout,
        overridesRef.current,
      );
      const uniqueHints = new Map<string, HubModelHint>();
      for (const twin of candidateTwins) {
        if (!twin.hubModelHint) continue;
        const key = hubHintKey(twin.hubModelHint);
        if (!uniqueHints.has(key)) {
          uniqueHints.set(key, twin.hubModelHint);
        }
      }
      let resolvedEntries: ReadonlyArray<
        readonly [string, HubAssetVersion | null]
      >;
      try {
        resolvedEntries = await Promise.all(
          Array.from(uniqueHints.entries(), async ([key, hint]) => {
            const asset = await resolveHintAsset(context, hint, signal);
            return [key, asset] as const;
          }),
        );
      } finally {
        cleanup();
      }
      if (signal.aborted) {
        throw createAbortError();
      }
      const resolvedAssets = new Map<string, HubAssetVersion | null>(
        resolvedEntries,
      );
      const baseScene = options?.resolveCurrentScene
        ? options.resolveCurrentScene()
        : scene;
      if (!baseScene) {
        return {
          importedCount: 0,
          skippedNames: [],
          nextScene: scene,
        };
      }

      const usedIds = new Set(
        baseScene.instruments.map((instrument) => instrument.id),
      );
      const importedInstruments: SceneInstrument[] = [];
      const skippedNames: string[] = [];

      for (const twin of candidateTwins) {
        if (
          baseScene.instruments.length + importedInstruments.length >=
          SIMULATION_SCENE_MAX_ENTITIES
        ) {
          skippedNames.push(twin.label || twin.id);
          continue;
        }
        if (!twin.hubModelHint) {
          skippedNames.push(twin.label || twin.id);
          continue;
        }
        const resolvedAsset = resolvedAssets.get(hubHintKey(twin.hubModelHint));
        if (!resolvedAsset) {
          skippedNames.push(twin.label || twin.hubModelHint.name);
          continue;
        }
        const alreadyPlaced = baseScene.instruments.some(
          (existing) =>
            existing.asset === resolvedAsset.pull_reference &&
            Math.hypot(
              existing.position[0] - twin.position[0],
              existing.position[2] - twin.position[2],
            ) < DUPLICATE_IMPORT_DISTANCE_M,
        );
        if (alreadyPlaced) continue;
        const instrumentId = allocateUniqueInstrumentId(
          resolvedAsset.name,
          usedIds,
        );
        importedInstruments.push({
          id: instrumentId,
          asset: resolvedAsset.pull_reference,
          version: resolvedAsset.version,
          position: [twin.position[0], twin.position[1], twin.position[2]],
          rotation: [
            twin.rotation[0],
            normalizeAngleRad(twin.rotation[1]),
            twin.rotation[2],
          ],
          parent: null,
        });
      }

      const nextScene: SimulationEnvironment = {
        ...baseScene,
        instruments: [...baseScene.instruments, ...importedInstruments],
      };
      return {
        importedCount: importedInstruments.length,
        skippedNames,
        nextScene,
      };
    },
    [context],
  );

  return {
    laboratoryState,
    laboratoryRunning,
    runtimeInspectLoaded,
    savedConnection,
    connectingLaboratory,
    connectLaboratoryError,
    connectLaboratory,
    liveDevices,
    devicesQuery,
    twins,
    showLiveLabTwins,
    setShowLiveLabTwins,
    hasPoseOverrides: Object.keys(overrides).length > 0,
    moveTwin,
    rotateTwin,
    setTwinPose,
    resetTwinLayout,
    importLiveLabToHubScene,
  };
}
