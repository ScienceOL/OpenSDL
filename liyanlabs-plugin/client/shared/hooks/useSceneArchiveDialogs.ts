import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CreateSceneArchiveInput,
  SceneArchiveMutationResult,
  SceneArchiveSummary,
  UpdateSceneArchiveInput,
} from "../contract";
import { useOpenSDLAccess } from "./useOpenSDLAccess";
import type { useScenes } from "./useScenes";

export type SceneDialogState =
  | {
      readonly mode: "create";
      readonly cloneFromScene: SceneArchiveSummary | null;
    }
  | { readonly mode: "edit"; readonly initialScene: SceneArchiveSummary };

export interface UseSceneArchiveDialogsOptions {
  readonly scenesController: ReturnType<typeof useScenes>;
  readonly onCreated?: (result: SceneArchiveMutationResult) => void;
  readonly onUpdated?: (result: SceneArchiveMutationResult) => void;
  readonly onDeleted?: (scene: SceneArchiveSummary) => void;
}

export interface SceneArchiveDialogsController {
  readonly scenesController: ReturnType<typeof useScenes>;
  readonly dialogState: SceneDialogState | null;
  readonly deleteTarget: SceneArchiveSummary | null;
  readonly openCreate: () => void;
  readonly openClone: (scene: SceneArchiveSummary) => void;
  readonly openEdit: (scene: SceneArchiveSummary) => void;
  readonly openDelete: (scene: SceneArchiveSummary) => void;
  readonly closeDialog: () => void;
  readonly closeDeleteDialog: () => void;
  readonly handleCreate: (input: CreateSceneArchiveInput) => Promise<void>;
  readonly handleSave: (input: UpdateSceneArchiveInput) => Promise<void>;
  readonly handleDelete: (scene: SceneArchiveSummary) => Promise<void>;
}

export function useSceneArchiveDialogs({
  scenesController,
  onCreated,
  onUpdated,
  onDeleted,
}: UseSceneArchiveDialogsOptions): SceneArchiveDialogsController {
  const access = useOpenSDLAccess();
  const [dialogState, setDialogState] = useState<SceneDialogState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SceneArchiveSummary | null>(
    null,
  );
  const onCreatedRef = useRef(onCreated);
  const onUpdatedRef = useRef(onUpdated);
  const onDeletedRef = useRef(onDeleted);

  useEffect(() => {
    onCreatedRef.current = onCreated;
    onUpdatedRef.current = onUpdated;
    onDeletedRef.current = onDeleted;
  }, [onCreated, onUpdated, onDeleted]);

  useEffect(() => {
    if (!access.canManage) {
      setDialogState(null);
      setDeleteTarget(null);
    }
  }, [access.canManage]);

  const openCreate = useCallback(() => {
    if (!access.canManage) return;
    setDialogState({ mode: "create", cloneFromScene: null });
  }, [access.canManage]);

  const openClone = useCallback(
    (scene: SceneArchiveSummary) => {
      if (!access.canManage) return;
      setDialogState({ mode: "create", cloneFromScene: scene });
    },
    [access.canManage],
  );

  const openEdit = useCallback(
    (scene: SceneArchiveSummary) => {
      if (!access.canManage) return;
      setDialogState({ mode: "edit", initialScene: scene });
    },
    [access.canManage],
  );

  const openDelete = useCallback(
    (scene: SceneArchiveSummary) => {
      if (!access.canManage) return;
      setDeleteTarget(scene);
    },
    [access.canManage],
  );

  const closeDialog = useCallback(() => {
    setDialogState(null);
  }, []);

  const closeDeleteDialog = useCallback(() => {
    setDeleteTarget(null);
  }, []);

  const createScene = scenesController.createScene;
  const updateScene = scenesController.updateScene;
  const deleteScene = scenesController.deleteScene;

  const handleCreate = useCallback(
    async (input: CreateSceneArchiveInput) => {
      if (!access.canManage) return;
      const result = await createScene(input);
      onCreatedRef.current?.(result);
    },
    [access.canManage, createScene],
  );

  const handleSave = useCallback(
    async (input: UpdateSceneArchiveInput) => {
      if (!access.canManage) return;
      const result = await updateScene(input);
      onUpdatedRef.current?.(result);
    },
    [access.canManage, updateScene],
  );

  const handleDelete = useCallback(
    async (scene: SceneArchiveSummary) => {
      if (!access.canManage) return;
      await deleteScene(scene.id);
      onDeletedRef.current?.(scene);
    },
    [access.canManage, deleteScene],
  );

  return useMemo(
    () => ({
      scenesController,
      dialogState,
      deleteTarget,
      openCreate,
      openClone,
      openEdit,
      openDelete,
      closeDialog,
      closeDeleteDialog,
      handleCreate,
      handleSave,
      handleDelete,
    }),
    [
      scenesController,
      dialogState,
      deleteTarget,
      openCreate,
      openClone,
      openEdit,
      openDelete,
      closeDialog,
      closeDeleteDialog,
      handleCreate,
      handleSave,
      handleDelete,
    ],
  );
}
