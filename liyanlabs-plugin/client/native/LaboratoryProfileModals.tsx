import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, Input, Select, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { isOperationCancelled } from "../shared/cancellation";
import {
  MAX_LABORATORY_DESCRIPTION_LENGTH,
  laboratoryIcons,
  type CreateLaboratoryProfileInput,
  type LaboratoryIcon,
  type SavedLaboratoryConnection,
} from "../shared/contract";
import {
  builtinRooms,
  resolveRoomTemplateLabel,
  studio516Room,
} from "../shared/core/environmentAsset";
import { translateRuntimeFailure } from "../shared/core/runtimeError";
import type { LaboratoryProfileDialogsController } from "../shared/hooks/useLaboratoryDirectorySelection";
import { NativeModalShell } from "./NativeModalShell";

function resolveConnectionDisplayName(
  profile: SavedLaboratoryConnection,
  translate: (key: string, options?: Record<string, unknown>) => string,
): string {
  const named = profile.name?.trim();
  if (named) return named;
  if (profile.connection.mode === "remote") {
    return profile.connection.endpoint;
  }
  return translate("app.devicesPanel.labServer.localMode");
}

export function LaboratoryProfileModals({
  controller,
  busy = false,
}: {
  readonly controller: LaboratoryProfileDialogsController;
  readonly busy?: boolean;
}) {
  return (
    <>
      {controller.createOpen && (
        <LaboratoryCreateModal
          busy={busy}
          onClose={controller.closeCreate}
          onCreate={controller.handleCreate}
        />
      )}
      {controller.deleteTarget !== null && (
        <LaboratoryDeleteModal
          key={controller.deleteTarget.id}
          profile={controller.deleteTarget}
          busy={busy}
          onClose={controller.closeDelete}
          onConfirm={controller.handleDelete}
        />
      )}
    </>
  );
}

function LaboratoryCreateModal({
  busy,
  onClose,
  onCreate,
}: {
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onCreate: (input: CreateLaboratoryProfileInput) => Promise<void>;
}) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState<LaboratoryIcon>("flask");
  const [roomRef, setRoomRef] = useState<string>(studio516Room.ref);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState("");

  const isSubmitting = busy || submitting;
  const trimmedName = name.trim();
  const canSubmit = Boolean(trimmedName) && !isSubmitting;

  const dismiss = useCallback(() => {
    if (!isSubmitting) onClose();
  }, [isSubmitting, onClose]);

  async function submit() {
    if (!canSubmit) return;
    setLocalError("");
    setSubmitting(true);
    try {
      const trimmedDescription = description.trim();
      await onCreate({
        name: trimmedName,
        description: trimmedDescription || null,
        icon,
        simulation_only: true,
        room: roomRef,
      });
      onClose();
    } catch (caughtError) {
      if (!isOperationCancelled(caughtError)) {
        setLocalError(
          translateRuntimeFailure(
            caughtError,
            "laboratories.form.error",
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
      backdropTestID="laboratory-create-backdrop"
      dialogTestID="laboratory-create-dialog"
    >
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: colors.text }]}
      >
        {translate("laboratories.form.createTitle")}
      </Text>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.body}
      >
        <Input
          label={translate("laboratories.form.nameLabel")}
          placeholder={translate("laboratories.form.namePlaceholder")}
          value={name}
          editable={!isSubmitting}
          onChangeText={setName}
          maxLength={128}
        />
        <Input
          label={translate("laboratories.form.descriptionLabel")}
          placeholder={translate("laboratories.form.descriptionPlaceholder")}
          value={description}
          editable={!isSubmitting}
          multiline
          onChangeText={setDescription}
          maxLength={MAX_LABORATORY_DESCRIPTION_LENGTH}
        />
        <View style={styles.field}>
          <Text style={[styles.label, { color: colors.text }]}>
            {translate("laboratories.form.iconLabel")}
          </Text>
          <View style={styles.iconRow}>
            {laboratoryIcons.map((candidate) => (
              <Button
                key={candidate}
                size="sm"
                fullWidth={false}
                variant={icon === candidate ? "secondary" : "ghost"}
                disabled={isSubmitting}
                onPress={() => setIcon(candidate)}
              >
                {translate(`app.devicesPanel.profile.icons.${candidate}`, {
                  defaultValue: candidate,
                })}
              </Button>
            ))}
          </View>
        </View>
        <Select
          label={translate("laboratories.form.roomLabel")}
          value={roomRef}
          disabled={isSubmitting}
          options={builtinRooms.map((roomOption) => ({
            value: roomOption.ref,
            label: resolveRoomTemplateLabel(roomOption.ref, translate),
          }))}
          onChange={setRoomRef}
        />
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
          {translate("laboratories.form.submitCreate")}
        </Button>
      </View>
    </NativeModalShell>
  );
}

function LaboratoryDeleteModal({
  profile,
  busy,
  onClose,
  onConfirm,
}: {
  readonly profile: SavedLaboratoryConnection;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (profile: SavedLaboratoryConnection) => Promise<void>;
}) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState("");
  const isBusy = busy || submitting;
  const displayName = resolveConnectionDisplayName(profile, translate);

  const dismiss = useCallback(() => {
    if (!isBusy) onClose();
  }, [isBusy, onClose]);

  async function confirmDelete() {
    if (isBusy) return;
    setLocalError("");
    setSubmitting(true);
    try {
      await onConfirm(profile);
      onClose();
    } catch (caughtError) {
      if (!isOperationCancelled(caughtError)) {
        setLocalError(
          translateRuntimeFailure(
            caughtError,
            "laboratories.delete.error",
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
      backdropTestID="laboratory-delete-backdrop"
      dialogTestID="laboratory-delete-dialog"
      compact
    >
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: colors.text }]}
      >
        {translate("laboratories.deleteProfileTitle")}
      </Text>
      <Text style={[styles.description, { color: colors.textSecondary }]}>
        {translate("laboratories.deleteProfileDescription", {
          name: displayName,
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
          {translate("laboratories.deleteConfirmAction")}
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
  field: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: "500",
  },
  iconRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 8,
  },
});
