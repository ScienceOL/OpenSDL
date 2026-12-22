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
import { FlaskConical, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isOperationCancelled } from "../shared/cancellation";
import {
  MAX_LABORATORY_DESCRIPTION_LENGTH,
  type CreateLaboratoryProfileInput,
  type SavedLaboratoryConnection,
} from "../shared/contract";
import {
  builtinRooms,
  resolveRoomTemplateLabel,
  studio516Room,
} from "../shared/core/environmentAsset";
import { translateRuntimeFailure } from "../shared/core/runtimeError";
import type { LaboratoryProfileDialogsController } from "../shared/hooks/useLaboratoryDirectorySelection";
import { LaboratoryIconPicker } from "./LaboratoryIconPicker";
import { resolveConnectionTitle } from "./laboratoryPresentation";
import { PluginDialogShell } from "./PluginDialogShell";

export interface LaboratoryCreateDialogProps {
  readonly open: boolean;
  readonly busy?: boolean;
  readonly onClose: () => void;
  readonly onCreate: (input: CreateLaboratoryProfileInput) => Promise<void>;
}

export interface LaboratoryDeleteDialogProps {
  readonly profile: SavedLaboratoryConnection | null;
  readonly busy?: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (profile: SavedLaboratoryConnection) => Promise<void>;
}

export function LaboratoryProfileDialogs({
  controller,
  busy = false,
}: {
  readonly controller: LaboratoryProfileDialogsController;
  readonly busy?: boolean;
}) {
  return (
    <>
      <LaboratoryCreateDialog
        open={controller.createOpen}
        busy={busy}
        onClose={controller.closeCreate}
        onCreate={controller.handleCreate}
      />
      <LaboratoryDeleteDialog
        profile={controller.deleteTarget}
        busy={busy}
        onClose={controller.closeDelete}
        onConfirm={controller.handleDelete}
      />
    </>
  );
}

export function LaboratoryCreateDialog(props: LaboratoryCreateDialogProps) {
  const { open, busy = false, onClose } = props;
  const titleId = useId();
  const [submitting, setSubmitting] = useState(false);
  const isBusy = busy || submitting;

  const handleDismiss = useCallback(() => {
    if (!isBusy) {
      onClose();
    }
  }, [isBusy, onClose]);

  return (
    <PluginDialogShell
      open={open}
      role="dialog"
      labelledBy={titleId}
      busy={isBusy}
      onDismiss={handleDismiss}
      surfaceSlot="laboratory-create-dialog"
      maxWidthClassName="osdl:max-w-md"
    >
      <LaboratoryCreateForm
        key={open ? "open" : "closed"}
        {...props}
        titleId={titleId}
        submitting={submitting}
        onSubmittingChange={setSubmitting}
      />
    </PluginDialogShell>
  );
}

function LaboratoryCreateForm({
  busy = false,
  titleId,
  submitting,
  onSubmittingChange,
  onClose,
  onCreate,
}: LaboratoryCreateDialogProps & {
  readonly titleId: string;
  readonly submitting: boolean;
  readonly onSubmittingChange: (value: boolean) => void;
}) {
  const { t: translate } = useTranslation();
  const fieldId = useId();
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    nameInputRef.current?.focus();
  }, []);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState<string>("flask");
  const [roomRef, setRoomRef] = useState<string>(studio516Room.ref);
  const [submitState, setSubmitState] = useState<"idle" | "loading" | "error">(
    "idle",
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const trimmedName = name.trim();
  const isSubmitting = busy || submitting || submitState === "loading";
  const canSubmit = Boolean(trimmedName) && !isSubmitting;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    setLocalError(null);
    setSubmitState("loading");
    onSubmittingChange(true);
    try {
      const trimmedDescription = description.trim();
      await onCreate({
        name: trimmedName,
        description: trimmedDescription || null,
        icon,
        simulation_only: true,
        room: roomRef,
      });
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
            "laboratories.form.error",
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
            <FlaskConical aria-hidden="true" className="osdl:size-3.5" />
          </span>
          <h2
            id={titleId}
            className="osdl:truncate osdl:text-sm osdl:font-semibold"
          >
            {translate("laboratories.form.createTitle")}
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
          <FieldGroup
            label={translate("laboratories.form.nameLabel")}
            htmlFor={`${fieldId}-name`}
            required
          >
            <Input
              id={`${fieldId}-name`}
              ref={nameInputRef}
              disabled={isSubmitting}
              maxLength={128}
              placeholder={translate("laboratories.form.namePlaceholder")}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FieldGroup>

          <FieldGroup
            label={translate("laboratories.form.descriptionLabel")}
            htmlFor={`${fieldId}-description`}
          >
            <Textarea
              id={`${fieldId}-description`}
              rows={3}
              disabled={isSubmitting}
              maxLength={MAX_LABORATORY_DESCRIPTION_LENGTH}
              placeholder={translate(
                "laboratories.form.descriptionPlaceholder",
              )}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FieldGroup>

          <FieldGroup label={translate("laboratories.form.iconLabel")}>
            <LaboratoryIconPicker
              value={icon}
              label={translate("laboratories.form.iconLabel")}
              tone="virtual"
              size="sm"
              disabled={isSubmitting}
              onChange={setIcon}
            />
          </FieldGroup>

          <FieldGroup
            label={translate("laboratories.form.roomLabel")}
            htmlFor={`${fieldId}-room`}
          >
            <Select
              value={roomRef}
              disabled={isSubmitting}
              onValueChange={setRoomRef}
            >
              <SelectTrigger
                id={`${fieldId}-room`}
                aria-label={translate("laboratories.form.roomLabel")}
                className="osdl:w-full osdl:bg-background"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {builtinRooms.map((roomOption) => (
                  <SelectItem key={roomOption.ref} value={roomOption.ref}>
                    {resolveRoomTemplateLabel(roomOption.ref, translate)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldGroup>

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
            loadingText={translate("laboratories.form.submitting")}
            errorText={translate("common.tryAgain")}
            disabled={!canSubmit}
          >
            {translate("laboratories.form.submitCreate")}
          </StatefulButton>
        </footer>
      </form>
    </>
  );
}

export function LaboratoryDeleteDialog({
  profile,
  busy = false,
  onClose,
  onConfirm,
}: LaboratoryDeleteDialogProps) {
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
      open={profile !== null}
      role="alertdialog"
      labelledBy={titleId}
      describedBy={descriptionId}
      busy={isBusy}
      onDismiss={handleDismiss}
      surfaceSlot="laboratory-delete-dialog"
      maxWidthClassName="osdl:max-w-sm"
    >
      {profile && (
        <LaboratoryDeleteDialogContent
          key={profile.id}
          profile={profile}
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

function LaboratoryDeleteDialogContent({
  profile,
  titleId,
  descriptionId,
  busy,
  onSubmittingChange,
  onCancel,
  onClose,
  onConfirm,
}: {
  readonly profile: SavedLaboratoryConnection;
  readonly titleId: string;
  readonly descriptionId: string;
  readonly busy: boolean;
  readonly onSubmittingChange: (value: boolean) => void;
  readonly onCancel: () => void;
  readonly onClose: () => void;
  readonly onConfirm: (profile: SavedLaboratoryConnection) => Promise<void>;
}) {
  const { t: translate } = useTranslation();
  const [submitState, setSubmitState] = useState<"idle" | "loading" | "error">(
    "idle",
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const isBusy = busy || submitState === "loading";
  const displayName = resolveConnectionTitle(profile, translate);

  const handleConfirm = async () => {
    if (isBusy) return;
    setLocalError(null);
    setSubmitState("loading");
    onSubmittingChange(true);
    try {
      await onConfirm(profile);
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
            "laboratories.delete.error",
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
            {translate("laboratories.deleteProfileTitle")}
          </h2>
        </div>
        <p
          id={descriptionId}
          className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground"
        >
          {translate("laboratories.deleteProfileDescription", {
            name: displayName,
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
          loadingText={translate("laboratories.form.submitting")}
          errorText={translate("common.tryAgain")}
          disabled={isBusy}
          onClick={() => void handleConfirm()}
        >
          {translate("laboratories.deleteConfirmAction")}
        </StatefulButton>
      </footer>
    </>
  );
}
