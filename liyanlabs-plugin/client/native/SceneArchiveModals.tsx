import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, Input, Select, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { isOperationCancelled } from "../shared/cancellation";
import type {
  CreateSceneArchiveInput,
  SceneArchiveSummary,
  UpdateSceneArchiveInput,
} from "../shared/contract";
import {
  builtinRooms,
  resolveRoomTemplateLabel,
  studio516Room,
} from "../shared/core/environmentAsset";
import { translateRuntimeFailure } from "../shared/core/runtimeError";
import { useEnvironmentChoices } from "../shared/hooks/usePlacementCatalog";
import type {
  SceneArchiveDialogsController,
  SceneDialogState,
} from "../shared/hooks/useSceneArchiveDialogs";
import { NativeModalShell } from "./NativeModalShell";

export function SceneArchiveModals({
  controller,
  busy = false,
}: {
  readonly controller: SceneArchiveDialogsController;
  readonly busy?: boolean;
}) {
  return (
    <>
      {controller.dialogState !== null && (
        <SceneArchiveFormModal
          key={
            controller.dialogState.mode === "edit"
              ? `edit:${controller.dialogState.initialScene.id}:${controller.dialogState.initialScene.revision}`
              : `create:${controller.dialogState.cloneFromScene?.id ?? "blank"}`
          }
          state={controller.dialogState}
          busy={busy}
          onClose={controller.closeDialog}
          onCreate={controller.handleCreate}
          onSave={controller.handleSave}
        />
      )}
      {controller.deleteTarget !== null && (
        <SceneArchiveDeleteModal
          key={controller.deleteTarget.id}
          scene={controller.deleteTarget}
          busy={busy}
          onClose={controller.closeDeleteDialog}
          onConfirm={controller.handleDelete}
        />
      )}
    </>
  );
}

function SceneArchiveFormModal({
  state,
  busy,
  onClose,
  onCreate,
  onSave,
}: {
  readonly state: SceneDialogState;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onCreate: (input: CreateSceneArchiveInput) => Promise<void>;
  readonly onSave: (input: UpdateSceneArchiveInput) => Promise<void>;
}) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();
  const isEdit = state.mode === "edit";
  const cloneSource = state.mode === "create" ? state.cloneFromScene : null;
  const initialScene = state.mode === "edit" ? state.initialScene : null;
  const showRoomPicker = !isEdit && !cloneSource;
  const { rooms: environmentRooms } = useEnvironmentChoices(showRoomPicker);
  const roomOptions =
    environmentRooms.length > 0
      ? environmentRooms
      : builtinRooms.map((item) => ({
          ref: item.ref,
          label: resolveRoomTemplateLabel(item.ref, translate),
        }));

  const [name, setName] = useState(() => {
    if (initialScene) return initialScene.name;
    if (cloneSource) {
      return `${cloneSource.name} (${translate("laboratories.cloneAction")})`;
    }
    return "";
  });
  const [description, setDescription] = useState(() =>
    initialScene
      ? initialScene.description
      : cloneSource
        ? cloneSource.description
        : "",
  );
  const [roomRef, setRoomRef] = useState<string>(studio516Room.ref);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState("");

  const isSubmitting = busy || submitting;
  const trimmedName = name.trim();
  const canSubmit = Boolean(trimmedName) && !isSubmitting;
  const headingKey = isEdit
    ? "capsule.simulation.scenes.editTitle"
    : cloneSource
      ? "capsule.simulation.scenes.cloneTitle"
      : "capsule.simulation.scenes.createTitle";

  const dismiss = useCallback(() => {
    if (!isSubmitting) onClose();
  }, [isSubmitting, onClose]);

  async function submit() {
    if (!canSubmit) return;
    setLocalError("");
    setSubmitting(true);
    try {
      const trimmedDescription = description.trim();
      if (initialScene) {
        await onSave({
          scene_id: initialScene.id,
          expected_revision: initialScene.revision,
          name: trimmedName,
          description: trimmedDescription || null,
        });
      } else {
        await onCreate({
          name: trimmedName,
          description: trimmedDescription || null,
          room: cloneSource ? null : roomRef,
          clone_from_scene_id: cloneSource ? cloneSource.id : null,
        });
      }
      onClose();
    } catch (caughtError) {
      if (!isOperationCancelled(caughtError)) {
        setLocalError(
          translateRuntimeFailure(
            caughtError,
            "capsule.simulation.scenes.error",
            translate,
          ),
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <NativeModalShell
      busy={isSubmitting}
      onClose={onClose}
      backdropTestID="scene-archive-backdrop"
      dialogTestID="scene-archive-dialog"
    >
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: colors.text }]}
      >
        {translate(headingKey)}
      </Text>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.body}
      >
        {cloneSource && (
          <Text style={[styles.description, { color: colors.textSecondary }]}>
            {`${translate("capsule.simulation.scenes.cloneSourceLabel")}: ${cloneSource.name}`}
          </Text>
        )}
        <Input
          label={translate("capsule.simulation.scenes.nameLabel")}
          placeholder={translate("capsule.simulation.scenes.namePlaceholder")}
          value={name}
          editable={!isSubmitting}
          onChangeText={setName}
          maxLength={128}
        />
        <Input
          label={translate("capsule.simulation.scenes.descriptionLabel")}
          placeholder={translate(
            "capsule.simulation.scenes.descriptionPlaceholder",
          )}
          value={description}
          editable={!isSubmitting}
          multiline
          onChangeText={setDescription}
          maxLength={512}
        />
        {showRoomPicker && (
          <Select
            label={translate("capsule.simulation.scenes.roomLabel")}
            value={roomRef}
            disabled={isSubmitting}
            options={roomOptions.map((option) => ({
              value: option.ref,
              label: option.label,
            }))}
            onChange={setRoomRef}
          />
        )}
        {Boolean(localError) && (
          <Text accessibilityRole="alert" style={{ color: colors.error }}>
            {localError}
          </Text>
        )}
      </ScrollView>
      <View style={styles.actions}>
        <Button
          size="sm"
          fullWidth={false}
          variant="ghost"
          disabled={isSubmitting}
          onPress={dismiss}
        >
          {translate("connections.cancel")}
        </Button>
        <Button
          size="sm"
          fullWidth={false}
          variant="secondary"
          loading={isSubmitting}
          disabled={!canSubmit}
          onPress={() => void submit()}
        >
          {translate(
            isEdit
              ? "capsule.simulation.scenes.submitSave"
              : "capsule.simulation.scenes.submitCreate",
          )}
        </Button>
      </View>
    </NativeModalShell>
  );
}

function SceneArchiveDeleteModal({
  scene,
  busy,
  onClose,
  onConfirm,
}: {
  readonly scene: SceneArchiveSummary;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (scene: SceneArchiveSummary) => Promise<void>;
}) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState("");
  const isBusy = busy || submitting;

  const dismiss = useCallback(() => {
    if (!isBusy) onClose();
  }, [isBusy, onClose]);

  async function confirmDelete() {
    if (isBusy) return;
    setLocalError("");
    setSubmitting(true);
    try {
      await onConfirm(scene);
      onClose();
    } catch (caughtError) {
      if (!isOperationCancelled(caughtError)) {
        setLocalError(
          translateRuntimeFailure(
            caughtError,
            "capsule.simulation.scenes.deleteError",
            translate,
          ),
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <NativeModalShell
      busy={isBusy}
      onClose={onClose}
      backdropTestID="scene-archive-delete-backdrop"
      dialogTestID="scene-archive-delete-dialog"
      compact
    >
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: colors.text }]}
      >
        {translate("capsule.simulation.scenes.deleteTitle")}
      </Text>
      <Text style={[styles.description, { color: colors.textSecondary }]}>
        {translate("capsule.simulation.scenes.deleteDescription", {
          name: scene.name,
        })}
      </Text>
      {Boolean(localError) && (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {localError}
        </Text>
      )}
      <View style={styles.actions}>
        <Button
          size="sm"
          fullWidth={false}
          variant="ghost"
          disabled={isBusy}
          onPress={dismiss}
        >
          {translate("connections.cancel")}
        </Button>
        <Button
          size="sm"
          fullWidth={false}
          variant="danger"
          loading={isBusy}
          disabled={isBusy}
          onPress={() => void confirmDelete()}
        >
          {translate("capsule.simulation.scenes.deleteConfirm")}
        </Button>
      </View>
    </NativeModalShell>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 16,
    fontWeight: "600",
  },
  description: {
    fontSize: 13,
    lineHeight: 18,
  },
  body: {
    gap: 12,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 8,
  },
});
