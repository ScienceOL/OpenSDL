import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import type { RoomLayout } from "../core/environmentAsset";
import {
  addSceneInstrument,
  editSceneInstrument,
  moveSceneInstrument,
  rotateSceneInstrument,
  setSceneInstrumentPose,
  type SceneInstrument,
  type SceneVector,
  type SimulationEnvironment,
} from "../core/sceneEdits";
import { SIMULATION_SCENE_MAX_ENTITIES } from "../core/simulationSceneDisplay";
import { localInstrumentId } from "../core/simulationWorld";
import type { HubAssetVersion } from "../types/hub";

export const MAX_DRAFT_HISTORY_STEPS = 20;

export interface DraftPreviewEntry {
  digest?: string;
  url?: string;
}

export type DraftPreviewMap = Record<string, DraftPreviewEntry>;

export type AddDraftAssetResult =
  | { ok: true; item: SceneInstrument }
  | { ok: false; reason: "overlap" | "benchFull" | "notEditing" };

interface DraftState {
  sceneId: string | null;
  ownerSceneId: string | null;
  editing: boolean;
  baselineScene: SimulationEnvironment | null;
  draftScene: SimulationEnvironment | null;
  draftPreviews: DraftPreviewMap;
  undoStack: SimulationEnvironment[];
  redoStack: SimulationEnvironment[];
}

type DraftAction =
  | { type: "syncScene"; sceneId: string | null }
  | {
      type: "enter";
      scene: SimulationEnvironment;
      sceneId: string | null;
      ownerSceneId: string | null;
    }
  | { type: "rebase"; scene: SimulationEnvironment }
  | { type: "exit" }
  | {
      type: "apply";
      scene: SimulationEnvironment;
      extraPreviews?: DraftPreviewMap;
    }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "move"; entityId: string; position: SceneVector }
  | { type: "rotate"; entityId: string; deltaRad: number }
  | {
      type: "setPose";
      entityId: string;
      position: SceneVector;
      rotation: SceneVector;
    }
  | { type: "remove"; entityId: string }
  | { type: "replaceAsset"; entityId: string; asset: HubAssetVersion }
  | { type: "changeRoom"; roomRef: string; name?: string }
  | { type: "rename"; name: string };

function createIdleDraftState(sceneId: string | null): DraftState {
  return {
    sceneId,
    ownerSceneId: sceneId,
    editing: false,
    baselineScene: null,
    draftScene: null,
    draftPreviews: {},
    undoStack: [],
    redoStack: [],
  };
}

function cloneVector(vector: SceneVector): SceneVector {
  return [vector[0], vector[1], vector[2]];
}

function cloneScene(scene: SimulationEnvironment): SimulationEnvironment {
  return {
    ...scene,
    instruments: scene.instruments.map((instrument) => ({
      ...instrument,
      position: cloneVector(instrument.position),
      rotation: cloneVector(instrument.rotation),
    })),
  };
}

function scenesEqual(
  left: SimulationEnvironment | null,
  right: SimulationEnvironment | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (
    left.name !== right.name ||
    (left.description ?? "") !== (right.description ?? "") ||
    (left.room ?? "") !== (right.room ?? "") ||
    left.instruments.length !== right.instruments.length
  ) {
    return false;
  }
  return left.instruments.every((item, index) => {
    const other = right.instruments[index];
    return (
      item.id === other.id &&
      item.asset === other.asset &&
      item.version === other.version &&
      item.parent === other.parent &&
      item.position[0] === other.position[0] &&
      item.position[1] === other.position[1] &&
      item.position[2] === other.position[2] &&
      item.rotation[0] === other.rotation[0] &&
      item.rotation[1] === other.rotation[1] &&
      item.rotation[2] === other.rotation[2]
    );
  });
}

function pushHistoryEntry(
  stack: readonly SimulationEnvironment[],
  entry: SimulationEnvironment,
): SimulationEnvironment[] {
  const next = [...stack, entry];
  return next.length > MAX_DRAFT_HISTORY_STEPS
    ? next.slice(next.length - MAX_DRAFT_HISTORY_STEPS)
    : next;
}

export function extractAssetIdentity(pullReference: string): string {
  return pullReference.slice(pullReference.lastIndexOf("@") + 1);
}

function buildAssetPreviewPatch(
  asset: HubAssetVersion,
): DraftPreviewMap | undefined {
  const preview = asset.preview;
  if (!preview || (!preview.digest && !preview.url)) {
    return undefined;
  }
  const identity = extractAssetIdentity(asset.pull_reference);
  return {
    [identity]: {
      digest: preview.digest,
      url: preview.url,
    },
  };
}

function resolveStateForScene(
  state: DraftState,
  nextSceneId: string | null,
): DraftState {
  if (state.sceneId === nextSceneId) {
    return state;
  }
  if (state.sceneId === null && nextSceneId !== null && state.editing) {
    if (state.ownerSceneId === null || state.ownerSceneId === nextSceneId) {
      return { ...state, sceneId: nextSceneId, ownerSceneId: nextSceneId };
    }
  }
  return createIdleDraftState(nextSceneId);
}

function commitDraftEdit(
  state: DraftState,
  nextScene: SimulationEnvironment,
  extraPreviews?: DraftPreviewMap,
): DraftState {
  if (!state.editing || !state.draftScene) return state;
  const clonedNext = cloneScene(nextScene);
  const mergedPreviews = extraPreviews
    ? { ...state.draftPreviews, ...extraPreviews }
    : state.draftPreviews;
  if (scenesEqual(state.draftScene, clonedNext)) {
    return extraPreviews ? { ...state, draftPreviews: mergedPreviews } : state;
  }
  return {
    ...state,
    draftScene: clonedNext,
    draftPreviews: mergedPreviews,
    undoStack: pushHistoryEntry(state.undoStack, state.draftScene),
    redoStack: [],
  };
}

function draftReducer(state: DraftState, action: DraftAction): DraftState {
  switch (action.type) {
    case "syncScene":
      return resolveStateForScene(state, action.sceneId);
    case "enter": {
      return {
        sceneId: action.sceneId,
        ownerSceneId: action.sceneId ?? action.ownerSceneId,
        editing: true,
        baselineScene: cloneScene(action.scene),
        draftScene: cloneScene(action.scene),
        draftPreviews: {},
        undoStack: [],
        redoStack: [],
      };
    }
    case "rebase":
      if (!state.editing) return state;
      return {
        ...state,
        baselineScene: cloneScene(action.scene),
        draftScene: cloneScene(action.scene),
        draftPreviews: {},
        undoStack: [],
        redoStack: [],
      };
    case "exit":
      return createIdleDraftState(state.sceneId);
    case "apply":
      return commitDraftEdit(state, action.scene, action.extraPreviews);
    case "undo": {
      if (!state.editing || !state.draftScene || state.undoStack.length === 0) {
        return state;
      }
      const previousScene = state.undoStack[state.undoStack.length - 1];
      return {
        ...state,
        draftScene: previousScene,
        undoStack: state.undoStack.slice(0, -1),
        redoStack: pushHistoryEntry(state.redoStack, state.draftScene),
      };
    }
    case "redo": {
      if (!state.editing || !state.draftScene || state.redoStack.length === 0) {
        return state;
      }
      const nextScene = state.redoStack[state.redoStack.length - 1];
      return {
        ...state,
        draftScene: nextScene,
        undoStack: pushHistoryEntry(state.undoStack, state.draftScene),
        redoStack: state.redoStack.slice(0, -1),
      };
    }
    case "move": {
      if (!state.editing || !state.draftScene) return state;
      const nextScene = moveSceneInstrument(
        state.draftScene,
        action.entityId,
        action.position,
        state.draftScene.revision,
      );
      return nextScene ? commitDraftEdit(state, nextScene) : state;
    }
    case "rotate": {
      if (!state.editing || !state.draftScene) return state;
      const nextScene = rotateSceneInstrument(
        state.draftScene,
        action.entityId,
        action.deltaRad,
      );
      return nextScene ? commitDraftEdit(state, nextScene) : state;
    }
    case "setPose": {
      if (!state.editing || !state.draftScene) return state;
      const nextScene = setSceneInstrumentPose(
        state.draftScene,
        action.entityId,
        action.position,
        action.rotation,
      );
      return nextScene ? commitDraftEdit(state, nextScene) : state;
    }
    case "remove": {
      if (!state.editing || !state.draftScene) return state;
      const nextScene = editSceneInstrument(
        state.draftScene,
        action.entityId,
        "remove",
      );
      if (
        nextScene.instruments.length === state.draftScene.instruments.length
      ) {
        return state;
      }
      return commitDraftEdit(state, nextScene);
    }
    case "replaceAsset": {
      if (!state.editing || !state.draftScene) return state;
      const targetId = state.draftScene.instruments.some(
        (instrument) => instrument.id === action.entityId,
      )
        ? action.entityId
        : localInstrumentId(action.entityId);
      const existing = state.draftScene.instruments.find(
        (instrument) => instrument.id === targetId,
      );
      if (
        !existing ||
        (existing.asset === action.asset.pull_reference &&
          existing.version === action.asset.version)
      ) {
        return state;
      }
      return commitDraftEdit(
        state,
        {
          ...state.draftScene,
          instruments: state.draftScene.instruments.map((instrument) =>
            instrument === existing
              ? {
                  ...instrument,
                  asset: action.asset.pull_reference,
                  version: action.asset.version,
                }
              : instrument,
          ),
        },
        buildAssetPreviewPatch(action.asset),
      );
    }
    case "changeRoom": {
      if (!state.editing || !state.draftScene) return state;
      const nextName =
        action.name !== undefined && action.name.trim().length > 0
          ? action.name.trim()
          : state.draftScene.name;
      if (
        state.draftScene.room === action.roomRef &&
        state.draftScene.name === nextName
      ) {
        return state;
      }
      return commitDraftEdit(state, {
        ...state.draftScene,
        room: action.roomRef,
        name: nextName,
      });
    }
    case "rename": {
      if (!state.editing || !state.draftScene) return state;
      const trimmed = action.name.trim();
      if (!trimmed || trimmed === state.draftScene.name) return state;
      return commitDraftEdit(state, {
        ...state.draftScene,
        name: trimmed,
      });
    }
  }
}

export function useSimulationDraft(sceneId?: string | null) {
  const normalizedSceneId = sceneId ?? null;
  const [state, dispatch] = useReducer(
    draftReducer,
    normalizedSceneId,
    createIdleDraftState,
  );
  const effectiveState = resolveStateForScene(state, normalizedSceneId);
  const latestStateRef = useRef<DraftState>(effectiveState);
  const normalizedSceneIdRef = useRef<string | null>(normalizedSceneId);

  useEffect(() => {
    normalizedSceneIdRef.current = normalizedSceneId;
    latestStateRef.current = resolveStateForScene(state, normalizedSceneId);
    if (state.sceneId !== normalizedSceneId) {
      dispatch({ type: "syncScene", sceneId: normalizedSceneId });
    }
  }, [state, normalizedSceneId]);

  const dispatchAndSync = useCallback((action: DraftAction) => {
    const baseState = resolveStateForScene(
      latestStateRef.current,
      normalizedSceneIdRef.current,
    );
    latestStateRef.current = draftReducer(baseState, action);
    dispatch(action);
  }, []);

  const enterLayoutMode = useCallback(
    (savedScene: SimulationEnvironment, explicitSceneId?: string | null) => {
      dispatchAndSync({
        type: "enter",
        scene: savedScene,
        sceneId: normalizedSceneIdRef.current,
        ownerSceneId: explicitSceneId ?? null,
      });
    },
    [dispatchAndSync],
  );

  const rebaseToLatest = useCallback(
    (latestScene: SimulationEnvironment) => {
      dispatchAndSync({ type: "rebase", scene: latestScene });
    },
    [dispatchAndSync],
  );

  const exitLayoutMode = useCallback(() => {
    dispatchAndSync({ type: "exit" });
  }, [dispatchAndSync]);

  const applyScene = useCallback(
    (nextScene: SimulationEnvironment, extraPreviews?: DraftPreviewMap) => {
      dispatchAndSync({ type: "apply", scene: nextScene, extraPreviews });
    },
    [dispatchAndSync],
  );

  const undo = useCallback(() => {
    dispatchAndSync({ type: "undo" });
  }, [dispatchAndSync]);

  const redo = useCallback(() => {
    dispatchAndSync({ type: "redo" });
  }, [dispatchAndSync]);

  const moveInstrument = useCallback(
    (entityId: string, position: SceneVector) => {
      dispatchAndSync({ type: "move", entityId, position });
    },
    [dispatchAndSync],
  );

  const rotateInstrument = useCallback(
    (entityId: string, deltaRad: number) => {
      dispatchAndSync({ type: "rotate", entityId, deltaRad });
    },
    [dispatchAndSync],
  );

  const setPose = useCallback(
    (entityId: string, position: SceneVector, rotation: SceneVector) => {
      dispatchAndSync({ type: "setPose", entityId, position, rotation });
    },
    [dispatchAndSync],
  );

  const addAsset = useCallback(
    (
      asset: HubAssetVersion,
      layout: RoomLayout,
      position?: SceneVector,
    ): AddDraftAssetResult => {
      const current = resolveStateForScene(
        latestStateRef.current,
        normalizedSceneIdRef.current,
      );
      if (!current.editing || !current.draftScene) {
        return { ok: false, reason: "notEditing" };
      }
      if (
        current.draftScene.instruments.length >= SIMULATION_SCENE_MAX_ENTITIES
      ) {
        return { ok: false, reason: "benchFull" };
      }
      const item = addSceneInstrument(
        asset.pull_reference,
        asset.version,
        current.draftScene.instruments,
        layout,
        position,
      );
      if (!item) {
        return { ok: false, reason: position ? "overlap" : "benchFull" };
      }
      dispatchAndSync({
        type: "apply",
        scene: {
          ...current.draftScene,
          instruments: [...current.draftScene.instruments, item],
        },
        extraPreviews: buildAssetPreviewPatch(asset),
      });
      return { ok: true, item };
    },
    [dispatchAndSync],
  );

  const removeInstrument = useCallback(
    (entityId: string) => {
      dispatchAndSync({ type: "remove", entityId });
    },
    [dispatchAndSync],
  );

  const replaceInstrumentAsset = useCallback(
    (entityId: string, asset: HubAssetVersion) => {
      dispatchAndSync({ type: "replaceAsset", entityId, asset });
    },
    [dispatchAndSync],
  );

  const changeRoom = useCallback(
    (roomRef: string, name?: string) => {
      dispatchAndSync({ type: "changeRoom", roomRef, name });
    },
    [dispatchAndSync],
  );

  const rename = useCallback(
    (name: string) => {
      dispatchAndSync({ type: "rename", name });
    },
    [dispatchAndSync],
  );

  const dirty =
    effectiveState.editing &&
    effectiveState.draftScene !== null &&
    effectiveState.baselineScene !== null &&
    !scenesEqual(effectiveState.draftScene, effectiveState.baselineScene);
  const canUndo = effectiveState.editing && effectiveState.undoStack.length > 0;
  const canRedo = effectiveState.editing && effectiveState.redoStack.length > 0;

  return useMemo(
    () => ({
      editing: effectiveState.editing,
      draftScene: effectiveState.draftScene,
      draftPreviews: effectiveState.draftPreviews,
      dirty,
      canUndo,
      canRedo,
      enterLayoutMode,
      rebaseToLatest,
      exitLayoutMode,
      applyScene,
      undo,
      redo,
      moveInstrument,
      rotateInstrument,
      setPose,
      addAsset,
      removeInstrument,
      replaceInstrumentAsset,
      changeRoom,
      rename,
    }),
    [
      effectiveState.editing,
      effectiveState.draftScene,
      effectiveState.draftPreviews,
      dirty,
      canUndo,
      canRedo,
      enterLayoutMode,
      rebaseToLatest,
      exitLayoutMode,
      applyScene,
      undo,
      redo,
      moveInstrument,
      rotateInstrument,
      setPose,
      addAsset,
      removeInstrument,
      replaceInstrumentAsset,
      changeRoom,
      rename,
    ],
  );
}
