import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Button,
  FieldGroup,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatefulButton,
  Textarea,
} from "@liyanlabs/plugin-ui";
import { Copy, Layers, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isOperationCancelled } from "../../shared/cancellation";
import type {
  CreateSceneArchiveInput,
  SceneArchiveSummary,
  UpdateSceneArchiveInput,
} from "../../shared/contract";
import {
  builtinRooms,
  resolveRoomTemplateLabel,
  studio516Room,
} from "../../shared/core/environmentAsset";
import { translateRuntimeFailure } from "../../shared/core/runtimeError";
import { useEnvironmentChoices } from "../../shared/hooks/usePlacementCatalog";
import type {
  SceneArchiveDialogsController,
  SceneDialogState,
} from "../../shared/hooks/useSceneArchiveDialogs";
import { PluginDialogShell } from "../PluginDialogShell";

export function SceneArchiveDialogs({
  controller,
  busy = false,
}: {
  readonly controller: SceneArchiveDialogsController;
  readonly busy?: boolean;
}) {
  return (
    <>
      <SceneArchiveFormDialog
        state={controller.dialogState}
        busy={busy}
        onClose={controller.closeDialog}
        onCreate={controller.handleCreate}
        onSave={controller.handleSave}
      />
      <SceneArchiveDeleteDialog
        scene={controller.deleteTarget}
        busy={busy}
        onClose={controller.closeDeleteDialog}
        onConfirm={controller.handleDelete}
      />
    </>
  );
}

function SceneArchiveFormDialog({
  state,
  busy,
  onClose,
  onCreate,
  onSave,
}: {
  readonly state: SceneDialogState | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onCreate: (input: CreateSceneArchiveInput) => Promise<void>;
  readonly onSave: (input: UpdateSceneArchiveInput) => Promise<void>;
}) {
  const titleId = useId();
  const [submitting, setSubmitting] = useState(false);
  const isBusy = busy || submitting;
  const instanceKey =
    state === null
      ? "closed"
      : state.mode === "edit"
        ? `edit:${state.initialScene.id}:${state.initialScene.revision}`
        : `create:${state.cloneFromScene?.id ?? "blank"}`;

  const handleDismiss = useCallback(() => {
    if (!isBusy) {
      onClose();
    }
  }, [isBusy, onClose]);

  return (
    <PluginDialogShell
      open={state !== null}
      role="dialog"
      labelledBy={titleId}
      busy={isBusy}
      onDismiss={handleDismiss}
      surfaceSlot="scene-archive-dialog"
      maxWidthClassName="osdl:max-w-md"
    >
      {state && (
        <SceneArchiveFormContent
          key={instanceKey}
          state={state}
          titleId={titleId}
          busy={isBusy}
          onSubmittingChange={setSubmitting}
          onClose={onClose}
          onCreate={onCreate}
          onSave={onSave}
        />
      )}
    </PluginDialogShell>
  );
}

function SceneArchiveFormContent({
  state,
  titleId,
  busy,
  onSubmittingChange,
  onClose,
  onCreate,
  onSave,
}: {
  readonly state: SceneDialogState;
  readonly titleId: string;
  readonly busy: boolean;
  readonly onSubmittingChange: (value: boolean) => void;
  readonly onClose: () => void;
  readonly onCreate: (input: CreateSceneArchiveInput) => Promise<void>;
  readonly onSave: (input: UpdateSceneArchiveInput) => Promise<void>;
}) {
  const { t: translate } = useTranslation();
  const fieldId = useId();
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    nameInputRef.current?.focus();
  }, []);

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
  const [submitState, setSubmitState] = useState<"idle" | "loading" | "error">(
    "idle",
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const trimmedName = name.trim();
  const isSubmitting = busy || submitState === "loading";
  const canSubmit = Boolean(trimmedName) && !isSubmitting;

  const headingKey = isEdit
    ? "capsule.simulation.scenes.editTitle"
    : cloneSource
      ? "capsule.simulation.scenes.cloneTitle"
      : "capsule.simulation.scenes.createTitle";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    setLocalError(null);
    setSubmitState("loading");
    onSubmittingChange(true);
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
      setSubmitState("idle");
      onSubmittingChange(false);
      onClose();
    } catch (caughtError) {
      if (isOperationCancelled(caughtError)) {
        setSubmitState("idle");
      } else {
        setSubmitState("error");
        setLocalError(
          translateRuntimeFailure(
            caughtError,
            "capsule.simulation.scenes.error",
            translate,
          ),
        );
      }
    } finally {
      onSubmittingChange(false);
    }
  };

  return (
    <>
      <header className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-3 osdl:border-b osdl:border-border osdl:px-4 osdl:py-3">
        <div className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-2">
          <span className="osdl:grid osdl:size-7 osdl:shrink-0 osdl:place-items-center osdl:rounded-sm osdl:border osdl:border-indigo-500/30 osdl:bg-indigo-500/10 osdl:text-indigo-600 osdl:dark:text-indigo-400">
            {cloneSource ? (
              <Copy aria-hidden="true" className="osdl:size-3.5" />
            ) : (
              <Layers aria-hidden="true" className="osdl:size-3.5" />
            )}
          </span>
          <h2
            id={titleId}
            className="osdl:truncate osdl:text-sm osdl:font-semibold"
          >
            {translate(headingKey)}
          </h2>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={isSubmitting}
          aria-label={translate("connections.cancel")}
          onClick={onClose}
        >
          <X aria-hidden="true" className="osdl:size-4" />
        </Button>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)}>
        <div className="custom-scrollbar osdl:max-h-[70vh] osdl:space-y-4 osdl:overflow-y-auto osdl:p-4">
          {cloneSource && (
            <div className="osdl:rounded-sm osdl:border osdl:border-border osdl:bg-muted/40 osdl:px-3 osdl:py-2 osdl:text-xs osdl:text-muted-foreground">
              <span className="osdl:font-medium osdl:text-foreground">
                {translate("capsule.simulation.scenes.cloneSourceLabel")}:
              </span>{" "}
              <span>{cloneSource.name}</span>
            </div>
          )}

          <FieldGroup
            label={translate("capsule.simulation.scenes.nameLabel")}
            htmlFor={`${fieldId}-name`}
            required
          >
            <Input
              id={`${fieldId}-name`}
              ref={nameInputRef}
              disabled={isSubmitting}
              maxLength={128}
              placeholder={translate(
                "capsule.simulation.scenes.namePlaceholder",
              )}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FieldGroup>

          <FieldGroup
            label={translate("capsule.simulation.scenes.descriptionLabel")}
            htmlFor={`${fieldId}-description`}
          >
            <Textarea
              id={`${fieldId}-description`}
              rows={3}
              disabled={isSubmitting}
              maxLength={512}
              placeholder={translate(
                "capsule.simulation.scenes.descriptionPlaceholder",
              )}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FieldGroup>

          {showRoomPicker && (
            <FieldGroup
              label={translate("capsule.simulation.scenes.roomLabel")}
              htmlFor={`${fieldId}-room`}
            >
              <Select
                value={roomRef}
                disabled={isSubmitting}
                onValueChange={setRoomRef}
              >
                <SelectTrigger
                  id={`${fieldId}-room`}
                  aria-label={translate("capsule.simulation.scenes.roomLabel")}
                  className="osdl:w-full osdl:bg-background"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roomOptions.map((option) => (
                    <SelectItem key={option.ref} value={option.ref}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldGroup>
          )}

          {localError && (
            <p
              role="alert"
              className="osdl:rounded-sm osdl:bg-destructive/10 osdl:px-3 osdl:py-2 osdl:text-xs osdl:text-destructive"
            >
              {localError}
            </p>
          )}
        </div>

        <footer className="osdl:flex osdl:items-center osdl:justify-end osdl:gap-2 osdl:border-t osdl:border-border osdl:bg-muted/20 osdl:px-4 osdl:py-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isSubmitting}
            onClick={onClose}
          >
            {translate("connections.cancel")}
          </Button>
          <StatefulButton
            type="submit"
            size="sm"
            state={isSubmitting ? "loading" : submitState}
            loadingText={translate("capsule.simulation.scenes.submitting")}
            errorText={translate("common.tryAgain")}
            disabled={!canSubmit}
          >
            {translate(
              isEdit
                ? "capsule.simulation.scenes.submitSave"
                : "capsule.simulation.scenes.submitCreate",
            )}
          </StatefulButton>
        </footer>
      </form>
    </>
  );
}

function SceneArchiveDeleteDialog({
  scene,
  busy,
  onClose,
  onConfirm,
}: {
  readonly scene: SceneArchiveSummary | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (scene: SceneArchiveSummary) => Promise<void>;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const [submitting, setSubmitting] = useState(false);
  const isBusy = busy || submitting;

  const handleDismiss = useCallback(() => {
    if (!isBusy) {
      onClose();
    }
  }, [isBusy, onClose]);

  return (
    <PluginDialogShell
      open={scene !== null}
      role="alertdialog"
      labelledBy={titleId}
      describedBy={descriptionId}
      busy={isBusy}
      onDismiss={handleDismiss}
      surfaceSlot="scene-archive-delete-dialog"
      maxWidthClassName="osdl:max-w-sm"
    >
      {scene && (
        <SceneArchiveDeleteContent
          key={scene.id}
          scene={scene}
          titleId={titleId}
          descriptionId={descriptionId}
          busy={isBusy}
          onSubmittingChange={setSubmitting}
          onCancel={handleDismiss}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      )}
    </PluginDialogShell>
  );
}

function SceneArchiveDeleteContent({
  scene,
  titleId,
  descriptionId,
  busy,
  onSubmittingChange,
  onCancel,
  onClose,
  onConfirm,
}: {
  readonly scene: SceneArchiveSummary;
  readonly titleId: string;
  readonly descriptionId: string;
  readonly busy: boolean;
  readonly onSubmittingChange: (value: boolean) => void;
  readonly onCancel: () => void;
  readonly onClose: () => void;
  readonly onConfirm: (scene: SceneArchiveSummary) => Promise<void>;
}) {
  const { t: translate } = useTranslation();
  const [submitState, setSubmitState] = useState<"idle" | "loading" | "error">(
    "idle",
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const isBusy = busy || submitState === "loading";

  const handleConfirm = async () => {
    if (isBusy) return;
    setLocalError(null);
    setSubmitState("loading");
    onSubmittingChange(true);
    try {
      await onConfirm(scene);
      setSubmitState("idle");
      onSubmittingChange(false);
      onClose();
    } catch (caughtError) {
      if (isOperationCancelled(caughtError)) {
        setSubmitState("idle");
      } else {
        setSubmitState("error");
        setLocalError(
          translateRuntimeFailure(
            caughtError,
            "capsule.simulation.scenes.deleteError",
            translate,
          ),
        );
      }
    } finally {
      onSubmittingChange(false);
    }
  };

  return (
    <>
      <div className="osdl:space-y-2.5 osdl:p-4">
        <div className="osdl:flex osdl:items-center osdl:gap-2.5">
          <span className="osdl:grid osdl:size-8 osdl:shrink-0 osdl:place-items-center osdl:rounded-sm osdl:border osdl:border-destructive/30 osdl:bg-destructive/10 osdl:text-destructive">
            <Trash2 aria-hidden="true" className="osdl:size-4" />
          </span>
          <h2 id={titleId} className="osdl:text-sm osdl:font-semibold">
            {translate("capsule.simulation.scenes.deleteTitle")}
          </h2>
        </div>
        <p
          id={descriptionId}
          className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground"
        >
          {translate("capsule.simulation.scenes.deleteDescription", {
            name: scene.name,
          })}
        </p>
        {localError && (
          <p
            role="alert"
            className="osdl:rounded-sm osdl:bg-destructive/10 osdl:px-3 osdl:py-2 osdl:text-xs osdl:text-destructive"
          >
            {localError}
          </p>
        )}
      </div>
      <footer className="osdl:flex osdl:items-center osdl:justify-end osdl:gap-2 osdl:border-t osdl:border-border osdl:bg-muted/20 osdl:px-4 osdl:py-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isBusy}
          onClick={onCancel}
        >
          {translate("connections.cancel")}
        </Button>
        <StatefulButton
          type="button"
          variant="destructive"
          size="sm"
          state={isBusy ? "loading" : submitState}
          loadingText={translate("capsule.simulation.scenes.submitting")}
          errorText={translate("common.tryAgain")}
          disabled={isBusy}
          onClick={() => void handleConfirm()}
        >
          {translate("capsule.simulation.scenes.deleteConfirm")}
        </StatefulButton>
      </footer>
    </>
  );
}
