import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import type { ModelAction } from "@opensdl/instrument-model";
import type { OsdlDevice } from "../../shared/contract";
import type { RoomLayout } from "../../shared/core/environmentAsset";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import {
  deriveSimulationViewModel,
  formatLocalizedList,
  resolveSimulationSelectionKind,
  type SimulationEntitySource,
  type SimulationViewModel,
} from "../../shared/core/simulationSelection";
import type { useLiveLabTwins } from "../../shared/hooks/useLiveLabTwins";
import type { useSimulationDraft } from "../../shared/hooks/useSimulationDraft";
import type {
  useSimulationEnvironment,
  SceneVector,
  SimulationEnvironment,
  SimulationRuntimeStatus,
} from "../../shared/hooks/useSimulationEnvironment";
import type { useSimulationWorld } from "../../shared/hooks/useSimulationWorld";
import type { HubAssetVersion } from "../../shared/types/hub";
import type { CatalogGesture } from "./HubPlacementPreview";
import type { ImportNotice } from "./SimulationStatusBanners";

export type SimulationPanel = "devices" | "instrument" | "hub" | null;

const EMPTY_TWINS: LiveTwinSceneEntity[] = [];
const EMPTY_UNKNOWN_POSE: OsdlDevice[] = [];

export interface SimulationSelectionEnvironment {
  readonly environment: { readonly data?: SimulationEnvironment };
  readonly status: { readonly data?: Pick<SimulationRuntimeStatus, "state"> };
  readonly room: { readonly isError: boolean };
  readonly previews: Record<string, string>;
  readonly mutation: {
    readonly isPending: boolean;
    readonly variables?: { readonly environment?: SimulationEnvironment };
  };
}

export type SimulationSelectionDraft = Pick<
  ReturnType<typeof useSimulationDraft>,
  | "editing"
  | "draftScene"
  | "draftPreviews"
  | "moveInstrument"
  | "addAsset"
  | "changeRoom"
  | "rename"
  | "applyScene"
  | "rotateInstrument"
  | "setPose"
  | "removeInstrument"
  | "replaceInstrumentAsset"
>;

export interface SimulationSelectionWorld {
  readonly available: boolean;
  readonly devices: ReturnType<typeof useSimulationWorld>["devices"];
  readonly entities: ReturnType<typeof useSimulationWorld>["entities"];
  readonly selectedEntity: ReturnType<
    typeof useSimulationWorld
  >["selectedEntity"];
  readonly selectDevice: ReturnType<typeof useSimulationWorld>["selectDevice"];
  readonly dispatchAction: ReturnType<
    typeof useSimulationWorld
  >["dispatchAction"];
  readonly command: { readonly isPending: boolean };
  readonly devicesQuery: {
    readonly isPending: boolean;
    readonly isSuccess: boolean;
    readonly isError: boolean;
  };
}

export type SimulationSelectionLiveTwins = Pick<
  ReturnType<typeof useLiveLabTwins>,
  | "showLiveLabTwins"
  | "twins"
  | "importLiveLabToHubScene"
  | "rotateTwin"
  | "setTwinPose"
>;

export interface UseSimulationSelectionParams {
  sceneId?: string | null;
  environment:
    | ReturnType<typeof useSimulationEnvironment>
    | SimulationSelectionEnvironment;
  draft: SimulationSelectionDraft;
  editing?: boolean;
  world: SimulationSelectionWorld;
  liveTwins: SimulationSelectionLiveTwins;
  roomLayout?: RoomLayout | null;
  effectiveRuntimeState?: string;
  allowLiveTwins: boolean;
  setPanel: Dispatch<SetStateAction<SimulationPanel>>;
}

export interface UseSimulationSelectionResult extends SimulationViewModel {
  visibleTwins: LiveTwinSceneEntity[];
  unknownPose: OsdlDevice[];
  catalogGesture: CatalogGesture | null;
  placementError: string;
  importingTwins: boolean;
  importNotice: ImportNotice | null;
  clearCatalogGesture: () => void;
  dismissImportNotice: () => void;
  moveInstrument: (
    entityId: string,
    position: SceneVector,
    revision: number,
  ) => void;
  addAsset: (
    asset: CatalogGesture["asset"],
    position?: [number, number, number],
  ) => void;
  beginCatalogDrag: (asset: CatalogGesture["asset"], pointer: number) => void;
  changeRoom: (roomRef: string, name?: string) => void;
  renameScene: (name: string) => void;
  importLiveLabToHub: () => Promise<void>;
  selectEntity: (entityId: string, source?: SimulationEntitySource) => void;
  dispatchModelAction?: (entityId: string, command: ModelAction) => void;
  replaceSelectedAsset: (asset: HubAssetVersion) => Promise<void>;
  rotateSelected: (deltaRad: number) => void;
  changeSelectedPose: (position: SceneVector, rotation: SceneVector) => void;
  removeSelected: () => void;
}

export function useSimulationSelection(
  params: UseSimulationSelectionParams,
): UseSimulationSelectionResult {
  const {
    sceneId,
    environment,
    draft,
    editing: editingOverride,
    world,
    liveTwins,
    roomLayout,
    effectiveRuntimeState,
    allowLiveTwins,
    setPanel,
  } = params;
  const { t: translate, i18n } = useTranslation();
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [selectedSceneSource, setSelectedSceneSource] =
    useState<SimulationEntitySource | null>(null);
  const [catalogGesture, setCatalogGesture] = useState<CatalogGesture | null>(
    null,
  );
  const [placementError, setPlacementError] = useState("");
  const [importingTwins, setImportingTwins] = useState(false);
  const [importNotice, setImportNotice] = useState<ImportNotice | null>(null);
  const importingTwinsRef = useRef(false);
  const importSeqRef = useRef(0);
  const importAbortRef = useRef<AbortController | null>(null);
  const latestSceneIdRef = useRef(sceneId);
  const latestEditingRef = useRef(false);
  const latestDraftSceneRef = useRef(draft.draftScene);
  const mountedRef = useRef(true);

  const cancelActiveImport = useCallback((clearNotice = false) => {
    importSeqRef.current += 1;
    importAbortRef.current?.abort();
    importAbortRef.current = null;
    importingTwinsRef.current = false;
    if (mountedRef.current) {
      setImportingTwins(false);
      if (clearNotice) {
        setImportNotice(null);
      }
    }
  }, []);

  const scene = environment.environment.data;
  const mutationPending = environment.mutation.isPending;
  const visibleTwins =
    allowLiveTwins && liveTwins.showLiveLabTwins
      ? liveTwins.twins
      : EMPTY_TWINS;

  useEffect(() => {
    latestSceneIdRef.current = sceneId;
    cancelActiveImport(true);
    setSelectedSceneId(null);
    setSelectedSceneSource(null);
    setCatalogGesture(null);
    setPlacementError("");
  }, [sceneId, cancelActiveImport]);

  const viewModel = deriveSimulationViewModel({
    runtimeState: effectiveRuntimeState ?? environment.status.data?.state,
    editing: editingOverride ?? draft.editing,
    scene,
    draftScene: draft.draftScene,
    previews: environment.previews,
    draftPreviews: draft.draftPreviews,
    pendingEnvironment: environment.mutation.variables?.environment,
    mutationPending,
    roomError: environment.room.isError,
    worldAvailable: world.available,
    worldEntities: world.entities,
    selectedWorldEntity: world.selectedEntity,
    commandPending: world.command.isPending,
    devicesPending: world.devicesQuery.isPending,
    devicesSuccess: world.devicesQuery.isSuccess,
    devicesError: world.devicesQuery.isError,
    selectedSceneId,
    selectedSceneSource,
    visibleTwins,
  });
  const { selectedTarget, lifecycleState, running, editing } = viewModel;
  const activeScene = editing ? (draft.draftScene ?? scene) : scene;

  useEffect(() => {
    latestEditingRef.current = editing;
    latestDraftSceneRef.current = draft.draftScene;
  }, [editing, draft.draftScene]);

  useEffect(() => {
    if (!editing) {
      cancelActiveImport(true);
      setCatalogGesture(null);
      setPlacementError("");
    }
  }, [editing, cancelActiveImport]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelActiveImport();
    };
  }, [cancelActiveImport]);

  const unknownPose = useMemo(() => {
    if (!running) return EMPTY_UNKNOWN_POSE;
    const placedIds = new Set(world.entities.map((entity) => entity.id));
    return world.devices.filter(
      (candidate) => !placedIds.has(candidate.device_id),
    );
  }, [running, world.devices, world.entities]);

  const clearCatalogGesture = useCallback(() => setCatalogGesture(null), []);
  const dismissImportNotice = useCallback(() => setImportNotice(null), []);

  const moveInstrument = useCallback(
    (entityId: string, position: SceneVector, _revision: number) => {
      if (lifecycleState !== "editing" || mutationPending) return;
      draft.moveInstrument(entityId, position);
    },
    [lifecycleState, mutationPending, draft],
  );

  const addAsset = useCallback(
    (asset: CatalogGesture["asset"], position?: [number, number, number]) => {
      if (lifecycleState !== "editing" || !roomLayout || mutationPending) {
        return;
      }
      const result = draft.addAsset(asset, roomLayout, position);
      if (!result.ok) {
        setPlacementError(
          translate(
            result.reason === "overlap"
              ? "capsule.simulation.overlap"
              : "capsule.simulation.benchFull",
          ),
        );
        return;
      }
      setPlacementError("");
      setCatalogGesture(null);
    },
    [lifecycleState, roomLayout, mutationPending, draft, translate],
  );

  const beginCatalogDrag = useCallback(
    (asset: CatalogGesture["asset"], pointer: number) => {
      if (
        lifecycleState !== "editing" ||
        !draft.draftScene ||
        mutationPending
      ) {
        return;
      }
      setCatalogGesture({
        kind: "drag",
        asset,
        pointer,
        finish: (position) => {
          setCatalogGesture(null);
          if (!position) return;
          addAsset(asset, position);
        },
      });
    },
    [lifecycleState, draft.draftScene, mutationPending, addAsset],
  );

  const changeRoom = useCallback(
    (roomRef: string, name?: string) => {
      if (lifecycleState !== "editing" || mutationPending) return;
      draft.changeRoom(roomRef, name);
    },
    [lifecycleState, mutationPending, draft],
  );

  const renameScene = useCallback(
    (name: string) => {
      if (lifecycleState !== "editing" || mutationPending) return;
      draft.rename(name);
    },
    [lifecycleState, mutationPending, draft],
  );

  const importLiveLabToHub = useCallback(async () => {
    if (
      lifecycleState !== "editing" ||
      !allowLiveTwins ||
      !draft.draftScene ||
      !roomLayout ||
      importingTwinsRef.current ||
      mutationPending
    ) {
      return;
    }
    const originSceneId = sceneId;
    const seq = importSeqRef.current + 1;
    importSeqRef.current = seq;
    const controller = new AbortController();
    importAbortRef.current = controller;
    importingTwinsRef.current = true;
    setImportingTwins(true);
    setImportNotice(null);
    try {
      const summary = await liveTwins.importLiveLabToHubScene(
        draft.draftScene,
        roomLayout,
        {
          signal: controller.signal,
          resolveCurrentScene: () => latestDraftSceneRef.current,
        },
      );
      if (
        !mountedRef.current ||
        importSeqRef.current !== seq ||
        latestSceneIdRef.current !== originSceneId ||
        !latestEditingRef.current ||
        controller.signal.aborted
      ) {
        return;
      }
      if (summary.importedCount > 0) {
        draft.applyScene(summary.nextScene);
        setImportNotice({
          kind: "success",
          text:
            summary.skippedNames.length > 0
              ? translate("capsule.simulation.liveTwins.importedWithSkipped", {
                  count: summary.importedCount,
                  skippedCount: summary.skippedNames.length,
                  skipped: formatLocalizedList(
                    summary.skippedNames,
                    i18n.language || i18n.resolvedLanguage,
                  ),
                })
              : translate("capsule.simulation.liveTwins.importedSummary", {
                  count: summary.importedCount,
                }),
        });
      } else {
        setImportNotice({
          kind: "info",
          text: translate("capsule.simulation.liveTwins.importNoneMatched"),
        });
      }
    } catch {
      if (
        !mountedRef.current ||
        importSeqRef.current !== seq ||
        latestSceneIdRef.current !== originSceneId ||
        !latestEditingRef.current ||
        controller.signal.aborted
      ) {
        return;
      }
      setImportNotice({
        kind: "error",
        text: translate("capsule.simulation.liveTwins.importFailed"),
      });
    } finally {
      if (importSeqRef.current === seq) {
        importingTwinsRef.current = false;
        if (importAbortRef.current === controller) {
          importAbortRef.current = null;
        }
        if (mountedRef.current) {
          setImportingTwins(false);
        }
      }
    }
  }, [
    sceneId,
    lifecycleState,
    allowLiveTwins,
    draft,
    roomLayout,
    mutationPending,
    liveTwins,
    translate,
    i18n.language,
    i18n.resolvedLanguage,
  ]);

  const selectEntity = useCallback(
    (entityId: string, source?: SimulationEntitySource) => {
      const selectionKind = resolveSimulationSelectionKind(entityId, {
        running,
        visibleTwins,
        worldEntities: world.entities,
        scene: activeScene,
        preferredSource: source,
      });
      if (!selectionKind) return;
      if (selectionKind === "live-twin") {
        if (world.selectedEntity) world.selectDevice(null);
        setSelectedSceneSource("live-twin");
      } else if (selectionKind === "running") {
        world.selectDevice(entityId);
        setSelectedSceneSource("simulation");
      } else {
        setSelectedSceneSource("simulation");
      }
      setSelectedSceneId(entityId);
      setPanel("instrument");
    },
    [running, visibleTwins, world, activeScene, setPanel],
  );

  const rotateSelected = useCallback(
    (deltaRad: number) => {
      if (lifecycleState !== "editing" || !selectedTarget || mutationPending) {
        return;
      }
      if (selectedTarget.kind === "live-twin") {
        liveTwins.rotateTwin(selectedTarget.twin.id, deltaRad);
        return;
      }
      draft.rotateInstrument(selectedTarget.entity.id, deltaRad);
    },
    [lifecycleState, selectedTarget, mutationPending, liveTwins, draft],
  );

  const changeSelectedPose = useCallback(
    (position: SceneVector, rotation: SceneVector) => {
      if (lifecycleState !== "editing" || !selectedTarget || mutationPending) {
        return;
      }
      if (selectedTarget.kind === "live-twin") {
        liveTwins.setTwinPose(selectedTarget.twin.id, position, rotation);
        return;
      }
      draft.setPose(selectedTarget.entity.id, position, rotation);
    },
    [lifecycleState, selectedTarget, mutationPending, liveTwins, draft],
  );

  const removeSelected = useCallback(() => {
    if (
      lifecycleState !== "editing" ||
      !selectedTarget ||
      selectedTarget.kind === "live-twin" ||
      mutationPending
    ) {
      return;
    }
    draft.removeInstrument(selectedTarget.entity.id);
    setSelectedSceneId(null);
    setSelectedSceneSource(null);
    setPanel((current) => (current === "instrument" ? "devices" : current));
  }, [lifecycleState, selectedTarget, mutationPending, draft, setPanel]);

  const dispatchModelAction = useMemo(() => {
    if (
      lifecycleState !== "running" ||
      viewModel.actionDisabled ||
      selectedTarget?.kind !== "running"
    ) {
      return undefined;
    }
    const targetEntityId = selectedTarget.entity.id;
    return (entityId: string, command: ModelAction) => {
      if (entityId === targetEntityId) {
        void world.dispatchAction(command.action, command.params);
      }
    };
  }, [lifecycleState, viewModel.actionDisabled, selectedTarget, world]);

  const replaceSelectedAsset = useCallback(
    async (asset: HubAssetVersion) => {
      if (
        lifecycleState !== "editing" ||
        !viewModel.selectedInstrument ||
        mutationPending
      ) {
        return;
      }
      draft.replaceInstrumentAsset(viewModel.selectedInstrument.id, asset);
    },
    [lifecycleState, viewModel.selectedInstrument, mutationPending, draft],
  );

  return {
    ...viewModel,
    visibleTwins,
    unknownPose,
    catalogGesture,
    placementError,
    importingTwins,
    importNotice,
    clearCatalogGesture,
    dismissImportNotice,
    moveInstrument,
    addAsset,
    beginCatalogDrag,
    changeRoom,
    renameScene,
    importLiveLabToHub,
    selectEntity,
    dispatchModelAction,
    replaceSelectedAsset,
    rotateSelected,
    changeSelectedPose,
    removeSelected,
  };
}
