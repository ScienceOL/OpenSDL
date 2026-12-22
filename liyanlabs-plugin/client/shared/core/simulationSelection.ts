import type { LiveTwinSceneEntity } from "./liveLabSimulation";
import type {
  SceneInstrument,
  SceneVector,
  SimulationEnvironment,
} from "./sceneEdits";
import {
  projectSavedSimulationScene,
  projectSimulationScene,
  type SimulationSceneEntity,
} from "./simulationSceneDisplay";
import { localInstrumentId, type SimulationEntity } from "./simulationWorld";

export type SimulationLifecycleState = "stopped" | "editing" | "running";
export type SimulationEntitySource = "simulation" | "live-twin";

export type SelectedSimulationTarget =
  | { kind: "live-twin"; twin: LiveTwinSceneEntity }
  | {
      kind: "running";
      entity: SimulationEntity;
      instrument: SceneInstrument | null;
    }
  | {
      kind: "saved";
      entity: SimulationSceneEntity;
      instrument: SceneInstrument;
    };

export type SimulationSceneStatus =
  | "unavailableScene"
  | "emptyBench"
  | "loadingWorld"
  | "loadFailed"
  | "noWorld"
  | "runnerDisconnected";

export type SimulationSelectionKind = "live-twin" | "running" | "saved";

export interface SimulationTargetPose {
  position: SceneVector;
  rotation: SceneVector;
}

export interface SimulationViewModelInput {
  runtimeState?: string;
  editing: boolean;
  scene: SimulationEnvironment | null | undefined;
  draftScene?: SimulationEnvironment | null;
  previews?: Record<string, string>;
  draftPreviews?: Record<string, { digest?: string; url?: string }>;
  pendingEnvironment?: SimulationEnvironment | null;
  mutationPending: boolean;
  roomError: boolean;
  worldAvailable: boolean;
  worldEntities: SimulationEntity[];
  selectedWorldEntity: SimulationEntity | null;
  commandPending: boolean;
  devicesPending: boolean;
  devicesSuccess: boolean;
  devicesError: boolean;
  selectedSceneId: string | null;
  selectedSceneSource?: SimulationEntitySource | null;
  visibleTwins?: readonly LiveTwinSceneEntity[];
}

export interface SimulationViewModel {
  lifecycleState: SimulationLifecycleState;
  running: boolean;
  editing: boolean;
  stopped: boolean;
  placementReady: boolean;
  sceneEntities: SimulationSceneEntity[];
  listEntities: readonly (SimulationEntity | SimulationSceneEntity)[];
  selectedTarget: SelectedSimulationTarget | null;
  activeSelectedId: string | null;
  activeSelectedSource: SimulationEntitySource | null;
  hasSelection: boolean;
  selectedInstrument: SceneInstrument | null;
  deviceAvailable: boolean;
  actionDisabled: boolean;
  modelReplaceDisabled: boolean;
  emptyRoom: boolean;
  missingScene: boolean;
  status: SimulationSceneStatus | null;
}

const RUNNING_STATES = new Set(["starting", "running", "unavailable"]);

export function selectedTargetId(
  target: SelectedSimulationTarget | null,
): string | null {
  if (!target) return null;
  if (target.kind === "live-twin") return target.twin.id;
  return target.entity.id;
}

export function selectedTargetSource(
  target: SelectedSimulationTarget | null,
): SimulationEntitySource | null {
  if (!target) return null;
  return target.kind === "live-twin" ? "live-twin" : "simulation";
}

export function isSimulationItemSelected(
  itemId: string,
  itemSource: SimulationEntitySource,
  selectedId: string | null,
  selectedSource: SimulationEntitySource | null | undefined,
  collidesWithSimulationEntity = false,
): boolean {
  if (itemId !== selectedId) return false;
  if (selectedSource === itemSource) return true;
  if (selectedSource !== null && selectedSource !== undefined) return false;
  return itemSource === "simulation" || !collidesWithSimulationEntity;
}

export function selectedTargetPose(
  target: SelectedSimulationTarget | null,
): SimulationTargetPose | null {
  if (!target) return null;
  if (target.kind === "live-twin") {
    return {
      position: target.twin.position,
      rotation: target.twin.rotation,
    };
  }
  return {
    position: target.entity.position,
    rotation: target.entity.rotation,
  };
}

export function selectedTargetInstrument(
  target: SelectedSimulationTarget | null,
): SceneInstrument | null {
  if (!target || target.kind === "live-twin") return null;
  return target.instrument;
}

export function resolveSimulationSelectionKind(
  entityId: string,
  params: {
    running: boolean;
    visibleTwins?: readonly LiveTwinSceneEntity[];
    worldEntities: readonly SimulationEntity[];
    scene: SimulationEnvironment | null | undefined;
    preferredSource?: SimulationEntitySource;
  },
): SimulationSelectionKind | null {
  const matchesTwin = Boolean(
    params.visibleTwins?.some((twin) => twin.id === entityId),
  );
  const matchesRunning =
    params.running &&
    params.worldEntities.some((entity) => entity.id === entityId);
  const matchesSaved =
    !params.running &&
    Boolean(
      params.scene?.instruments.some(
        (item) =>
          item.id === entityId || item.id === localInstrumentId(entityId),
      ),
    );
  if (params.preferredSource === "live-twin") {
    return matchesTwin ? "live-twin" : null;
  }
  if (params.preferredSource === "simulation") {
    if (matchesRunning) return "running";
    if (matchesSaved) return "saved";
    return null;
  }
  if (matchesRunning) {
    return "running";
  }
  if (matchesSaved) {
    return "saved";
  }
  if (matchesTwin) {
    return "live-twin";
  }
  return null;
}

export function formatLocalizedList(
  items: readonly string[],
  language?: string,
): string {
  if (items.length <= 1) return items[0] ?? "";
  if (typeof Intl !== "undefined" && typeof Intl.ListFormat === "function") {
    try {
      const locale = language?.trim() || undefined;
      return new Intl.ListFormat(locale, {
        style: "narrow",
        type: "conjunction",
      }).format(items);
    } catch {
      return items.join(", ");
    }
  }
  return items.join(", ");
}

function findVisibleLiveTwinTarget(
  visibleTwins: readonly LiveTwinSceneEntity[],
  selectedSceneId: string | null,
): SelectedSimulationTarget | null {
  if (selectedSceneId === null) return null;
  const matchedTwin = visibleTwins.find((twin) => twin.id === selectedSceneId);
  return matchedTwin ? { kind: "live-twin", twin: matchedTwin } : null;
}

function resolveSelectedTarget(params: {
  running: boolean;
  selectedSceneId: string | null;
  selectedSceneSource: SimulationEntitySource | null;
  visibleTwins: readonly LiveTwinSceneEntity[];
  selectedWorldEntity: SimulationEntity | null;
  sceneEntities: readonly SimulationSceneEntity[];
  scene: SimulationEnvironment | null | undefined;
}): SelectedSimulationTarget | null {
  if (params.selectedSceneSource === "live-twin") {
    return findVisibleLiveTwinTarget(
      params.visibleTwins,
      params.selectedSceneId,
    );
  }
  if (params.running && params.selectedWorldEntity) {
    const localId = localInstrumentId(params.selectedWorldEntity.id);
    const instrument =
      params.scene?.instruments.find((item) => item.id === localId) ?? null;
    return {
      kind: "running",
      entity: params.selectedWorldEntity,
      instrument,
    };
  }
  if (!params.running && params.selectedSceneId !== null) {
    const savedEntity = params.sceneEntities.find(
      (entity) => entity.id === params.selectedSceneId,
    );
    if (savedEntity) {
      const instrument = params.scene?.instruments.find(
        (item) =>
          item.id === savedEntity.id ||
          item.id === localInstrumentId(savedEntity.id),
      );
      if (instrument) {
        return {
          kind: "saved",
          entity: savedEntity,
          instrument,
        };
      }
    }
  }
  if (params.selectedSceneSource === "simulation") {
    return null;
  }
  return findVisibleLiveTwinTarget(params.visibleTwins, params.selectedSceneId);
}

export function deriveSimulationViewModel(
  input: SimulationViewModelInput,
): SimulationViewModel {
  const visibleTwins = input.visibleTwins ?? [];
  const running = RUNNING_STATES.has(input.runtimeState ?? "");
  const lifecycleState: SimulationLifecycleState = running
    ? "running"
    : input.editing
      ? "editing"
      : "stopped";
  const editing = lifecycleState === "editing";
  const stopped = lifecycleState === "stopped";
  const activeScene = editing
    ? (input.draftScene ?? input.scene ?? null)
    : (input.scene ?? null);
  const isDraftRoomPreview =
    editing &&
    Boolean(input.draftScene?.room) &&
    input.draftScene?.room !== input.scene?.room;
  const effectiveRoomError = input.roomError && !isDraftRoomPreview;
  const placementReady =
    lifecycleState === "editing" &&
    Boolean(activeScene) &&
    !effectiveRoomError &&
    !input.mutationPending;
  const sceneEntities =
    lifecycleState === "editing"
      ? activeScene
        ? projectSavedSimulationScene(
            activeScene.instruments,
            input.previews,
            input.draftPreviews,
          )
        : []
      : lifecycleState === "stopped"
        ? activeScene
          ? projectSavedSimulationScene(activeScene.instruments, input.previews)
          : []
        : projectSimulationScene(
            input.worldEntities,
            input.mutationPending ? input.pendingEnvironment : null,
          );
  const listEntities =
    lifecycleState === "running" ? input.worldEntities : sceneEntities;
  const selectedTarget = resolveSelectedTarget({
    running,
    selectedSceneId: input.selectedSceneId,
    selectedSceneSource: input.selectedSceneSource ?? null,
    visibleTwins,
    selectedWorldEntity: input.selectedWorldEntity,
    sceneEntities,
    scene: activeScene,
  });
  const activeSelectedId = selectedTargetId(selectedTarget);
  const activeSelectedSource = selectedTargetSource(selectedTarget);
  const selectedInstrument = selectedTargetInstrument(selectedTarget);
  const deviceAvailable =
    lifecycleState === "running" &&
    input.worldAvailable &&
    selectedTarget?.kind === "running" &&
    selectedTarget.entity.online;
  const actionDisabled =
    lifecycleState !== "running" ||
    !deviceAvailable ||
    input.commandPending ||
    input.mutationPending;
  const modelReplaceDisabled =
    lifecycleState !== "editing" || input.mutationPending;
  const hasLiveTwinsVisible = visibleTwins.length > 0;
  const notRunning = lifecycleState !== "running";
  const emptyRoom =
    !hasLiveTwinsVisible &&
    input.devicesSuccess &&
    activeScene?.instruments.length === 0 &&
    notRunning;
  const expectedCount = activeScene?.instruments.length ?? 0;
  const missingScene =
    effectiveRoomError ||
    (expectedCount > 0 &&
      running &&
      !input.devicesPending &&
      (!input.worldAvailable || input.worldEntities.length < expectedCount));
  const status: SimulationSceneStatus | null = missingScene
    ? "unavailableScene"
    : emptyRoom
      ? "emptyBench"
      : hasLiveTwinsVisible
        ? null
        : notRunning && sceneEntities.length > 0
          ? null
          : input.devicesPending
            ? "loadingWorld"
            : input.devicesError
              ? "loadFailed"
              : input.worldEntities.length === 0
                ? "noWorld"
                : !input.worldAvailable
                  ? "runnerDisconnected"
                  : null;

  return {
    lifecycleState,
    running,
    editing,
    stopped,
    placementReady,
    sceneEntities,
    listEntities,
    selectedTarget,
    activeSelectedId,
    activeSelectedSource,
    hasSelection: activeSelectedId !== null,
    selectedInstrument,
    deviceAvailable,
    actionDisabled,
    modelReplaceDisabled,
    emptyRoom,
    missingScene,
    status,
  };
}
