import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isOperationCancelled } from "../cancellation";
import type {
  CreateLaboratoryProfileInput,
  SavedLaboratoryConnection,
} from "../contract";
import { translateRuntimeFailure } from "../core/runtimeError";
import { useOpenSDL } from "../runtime";
import type { useRuntimeSettings } from "./useRuntimeSettings";

export interface LaboratoryProfileDialogsController {
  readonly createOpen: boolean;
  readonly deleteTarget: SavedLaboratoryConnection | null;
  readonly openCreate: () => void;
  readonly openDelete: (profile: SavedLaboratoryConnection) => void;
  readonly closeCreate: () => void;
  readonly closeDelete: () => void;
  readonly handleCreate: (
    input: CreateLaboratoryProfileInput,
  ) => Promise<void>;
  readonly handleDelete: (profile: SavedLaboratoryConnection) => Promise<void>;
}

export function useLaboratoryDirectorySelection({
  runtime,
  translate,
  onSelected,
  onCreated,
  onDeleted,
}: {
  readonly runtime: ReturnType<typeof useRuntimeSettings>;
  readonly translate: (
    key: string,
    options?: Record<string, unknown>,
  ) => string;
  readonly onSelected?: (profile: SavedLaboratoryConnection) => void;
  readonly onCreated?: (profile: SavedLaboratoryConnection | null) => void;
  readonly onDeleted?: (profile: SavedLaboratoryConnection) => void;
}) {
  const { identity } = useOpenSDL();
  const [pendingProfileId, setPendingProfileId] = useState<string | null>(null);
  const [selectionError, setSelectionError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] =
    useState<SavedLaboratoryConnection | null>(null);
  const selectionSeqRef = useRef(0);
  const onSelectedRef = useRef(onSelected);
  const onCreatedRef = useRef(onCreated);
  const onDeletedRef = useRef(onDeleted);

  useEffect(() => {
    onSelectedRef.current = onSelected;
    onCreatedRef.current = onCreated;
    onDeletedRef.current = onDeleted;
  }, [onSelected, onCreated, onDeleted]);

  useEffect(() => {
    selectionSeqRef.current += 1;
    setPendingProfileId(null);
    setSelectionError("");
    setCreateOpen(false);
    setDeleteTarget(null);
  }, [identity]);

  const connections = runtime.connections;
  const selectedProfileId = runtime.selectedProfileId;
  const selectedConnection = runtime.selectedConnection;

  const openCreate = useCallback(() => {
    setCreateOpen(true);
  }, []);

  const closeCreate = useCallback(() => {
    setCreateOpen(false);
  }, []);

  const openDelete = useCallback((profile: SavedLaboratoryConnection) => {
    setDeleteTarget(profile);
  }, []);

  const closeDelete = useCallback(() => {
    setDeleteTarget(null);
  }, []);

  const createProfile = runtime.createProfile;
  const deleteProfile = runtime.deleteProfile;

  const handleCreate = useCallback(
    async (input: CreateLaboratoryProfileInput) => {
      const inspection = await createProfile(input);
      selectionSeqRef.current += 1;
      setPendingProfileId(null);
      setSelectionError("");
      const created =
        (inspection.selected_profile_id
          ? inspection.connections?.find(
              (item) => item.id === inspection.selected_profile_id,
            )
          : null) ?? null;
      onCreatedRef.current?.(created);
    },
    [createProfile],
  );

  const handleDelete = useCallback(
    async (profile: SavedLaboratoryConnection) => {
      await deleteProfile(profile.id);
      setPendingProfileId((current) =>
        current === profile.id ? null : current,
      );
      setSelectionError("");
      onDeletedRef.current?.(profile);
    },
    [deleteProfile],
  );

  const dialogs: LaboratoryProfileDialogsController = useMemo(
    () => ({
      createOpen,
      deleteTarget,
      openCreate,
      openDelete,
      closeCreate,
      closeDelete,
      handleCreate,
      handleDelete,
    }),
    [
      createOpen,
      deleteTarget,
      openCreate,
      openDelete,
      closeCreate,
      closeDelete,
      handleCreate,
      handleDelete,
    ],
  );

  const handleSelectConnection = useCallback(
    async (profile: SavedLaboratoryConnection) => {
      const sequence = ++selectionSeqRef.current;
      setSelectionError("");
      setPendingProfileId(profile.id);
      try {
        if (runtime.addingConnection) {
          runtime.cancelAddConnection();
        }
        if (
          runtime.selectedProfileId === profile.id &&
          runtime.state === "running"
        ) {
          if (sequence === selectionSeqRef.current) {
            onSelectedRef.current?.(profile);
          }
          return;
        }
        const outcome = await runtime.selectConnection(profile);
        if (sequence !== selectionSeqRef.current) return;
        if (outcome === "cancelled") {
          return;
        }
        if (outcome === "connected") {
          onSelectedRef.current?.(profile);
          return;
        }
        setSelectionError(translate("laboratories.selectError"));
      } catch (error) {
        if (sequence !== selectionSeqRef.current) return;
        if (!isOperationCancelled(error)) {
          setSelectionError(
            translateRuntimeFailure(
              error,
              "laboratories.selectError",
              translate,
            ),
          );
        }
      } finally {
        if (sequence === selectionSeqRef.current) {
          setPendingProfileId(null);
        }
      }
    },
    [runtime, translate],
  );

  const handleAddPhysical = useCallback(() => {
    selectionSeqRef.current += 1;
    setPendingProfileId(null);
    setSelectionError("");
    runtime.beginAddConnection();
  }, [runtime]);

  const selectionBusy = runtime.busy || pendingProfileId !== null;
  const activeProfileId = runtime.addingConnection ? null : selectedProfileId;
  const selectedRunning =
    !runtime.addingConnection && runtime.state === "running";

  return {
    connections,
    selectedProfileId,
    selectedConnection,
    selectedRunning,
    activeProfileId,
    pendingProfileId,
    selectionBusy,
    selectionError,
    dialogs,
    handleSelectConnection,
    handleAddPhysical,
  };
}
