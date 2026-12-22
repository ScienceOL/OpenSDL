import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button, StatefulButton } from "@liyanlabs/plugin-ui";
import {
  resolveSimulationConfirmCopy,
  type PendingSimulationConfirm,
  type SimulationConfirmCopy,
} from "../../shared/hooks/useSimulationLifecycleController";
import { PluginDialogShell } from "../PluginDialogShell";

export {
  resolveSimulationConfirmCopy,
  type PendingSimulationConfirm,
  type SimulationConfirmCopy,
};

export interface SimulationConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  confirmLoadingLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "destructive";
  positioning?: "fixed" | "absolute";
  busy?: boolean;
  error?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function SimulationConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  confirmLoadingLabel,
  cancelLabel,
  tone = "default",
  positioning = "fixed",
  busy = false,
  error = "",
  onConfirm,
  onCancel,
}: SimulationConfirmDialogProps) {
  const { t: translate } = useTranslation();
  const titleId = useId();
  const descriptionId = useId();

  return (
    <PluginDialogShell
      open={open}
      role="alertdialog"
      labelledBy={titleId}
      describedBy={descriptionId}
      busy={busy}
      onDismiss={onCancel}
      positioning={positioning}
      backdropTestId="simulation-confirm-backdrop"
      maxWidthClassName="osdl:max-w-sm"
      surfaceClassName="osdl:space-y-4 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-background osdl:p-4 osdl:shadow-lg"
    >
      <div className="osdl:space-y-1.5">
        <h2
          id={titleId}
          className="osdl:text-sm osdl:font-semibold osdl:text-foreground"
        >
          {title}
        </h2>
        <p
          id={descriptionId}
          className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground"
        >
          {description}
        </p>
      </div>
      {error && (
        <p role="alert" className="osdl:text-xs osdl:text-destructive">
          {error}
        </p>
      )}
      <div className="osdl:flex osdl:items-center osdl:justify-end osdl:gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          {cancelLabel ?? translate("common.cancel")}
        </Button>
        <StatefulButton
          size="sm"
          variant={tone === "destructive" ? "destructive" : "default"}
          state={busy ? "loading" : error ? "error" : "idle"}
          loadingText={confirmLoadingLabel ?? confirmLabel}
          errorText={confirmLabel}
          disabled={busy}
          onClick={() => void onConfirm()}
        >
          {confirmLabel}
        </StatefulButton>
      </div>
    </PluginDialogShell>
  );
}
