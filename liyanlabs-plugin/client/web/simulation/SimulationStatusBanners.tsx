import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button } from "@liyanlabs/plugin-ui";
import type { OsdlDevice } from "../../shared/contract";
import type { SimulationSceneStatus } from "../../shared/core/simulationSelection";
import { viewTitle } from "../../shared/translations";

export interface ImportNotice {
  kind: "success" | "info" | "error";
  text: string;
}

export function SimulationTopBanners({
  surfaceClassName,
  otherLabRunningName,
  directoryError,
  directoryFetching,
  onRetryDirectory,
  importNotice,
  onDismissImportNotice,
  environmentError,
  hasQueryError,
  onRetryQueries,
}: {
  surfaceClassName: string;
  otherLabRunningName?: string | null;
  directoryError?: boolean;
  directoryFetching?: boolean;
  onRetryDirectory?: () => void;
  importNotice: ImportNotice | null;
  onDismissImportNotice: () => void;
  environmentError: string;
  hasQueryError: boolean;
  onRetryQueries: () => void;
}) {
  const { t: translate } = useTranslation();

  return (
    <>
      {directoryError && (
        <div
          role="alert"
          data-testid="simulation-directory-error"
          className={`${surfaceClassName} osdl:flex osdl:shrink-0 osdl:items-center osdl:gap-2 osdl:self-start osdl:px-3 osdl:py-1.5 osdl:text-xs osdl:text-destructive`}
        >
          <span>{translate("capsule.simulation.scenes.loadError")}</span>
          {onRetryDirectory && (
            <Button
              variant="outline"
              size="sm"
              disabled={directoryFetching}
              onClick={onRetryDirectory}
            >
              {translate("common.tryAgain")}
            </Button>
          )}
        </div>
      )}
      {otherLabRunningName && (
        <div
          role="status"
          data-testid="other-lab-running-banner"
          className={`${surfaceClassName} osdl:flex osdl:shrink-0 osdl:items-center osdl:gap-2 osdl:self-start osdl:border-amber-500/30 osdl:px-3 osdl:py-1.5 osdl:text-xs osdl:text-amber-700 osdl:dark:text-amber-300`}
        >
          <span className="osdl:size-1.5 osdl:shrink-0 osdl:rounded-full osdl:bg-amber-500" />
          <span>
            {translate("capsule.simulation.lifecycle.otherLabRunningBanner", {
              name: otherLabRunningName,
            })}
          </span>
        </div>
      )}
      {importNotice && (
        <div
          role={importNotice.kind === "error" ? "alert" : "status"}
          className={`${surfaceClassName} osdl:flex osdl:shrink-0 osdl:items-center osdl:gap-2 osdl:self-start osdl:px-3 osdl:py-1.5 osdl:text-xs ${
            importNotice.kind === "error"
              ? "osdl:text-destructive"
              : importNotice.kind === "success"
                ? "osdl:text-emerald-700 osdl:dark:text-emerald-400"
                : "osdl:text-foreground"
          }`}
        >
          <span>{importNotice.text}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={translate("common.dismiss")}
            onClick={onDismissImportNotice}
          >
            <X className="osdl:size-3" aria-hidden="true" />
          </Button>
        </div>
      )}
      {(environmentError || hasQueryError) && (
        <div
          role="alert"
          className={`${surfaceClassName} osdl:flex osdl:shrink-0 osdl:items-center osdl:gap-2 osdl:self-start osdl:px-3 osdl:py-2 osdl:text-xs osdl:text-destructive`}
        >
          <span>
            {environmentError ||
              translate("capsule.simulation.builder.unavailable")}
          </span>
          {hasQueryError && (
            <Button variant="outline" size="sm" onClick={onRetryQueries}>
              {translate("capsule.simulation.retryHub")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

export function SimulationViewportStatus({
  surfaceClassName,
  unknownPose,
  status,
  worldAvailable,
  hasLiveTwinsVisible,
}: {
  surfaceClassName: string;
  unknownPose: readonly OsdlDevice[];
  status: SimulationSceneStatus | null;
  worldAvailable: boolean;
  hasLiveTwinsVisible: boolean;
}) {
  const { t: translate, i18n } = useTranslation();
  const resolvedStatus =
    status ??
    (!worldAvailable && !hasLiveTwinsVisible ? "runnerDisconnected" : null);

  return (
    <>
      {unknownPose.length > 0 && (
        <p
          className={`${surfaceClassName} osdl:p-2 osdl:text-xs`}
          role="status"
        >
          {translate("capsule.simulation.unknownPose")} ·{" "}
          {unknownPose
            .map((deviceItem) => deviceItem.description || deviceItem.device_id)
            .join(", ")}
        </p>
      )}
      {resolvedStatus && (
        <div
          role="status"
          className={`${surfaceClassName} osdl:max-w-sm osdl:space-y-1 osdl:px-3 osdl:py-2 osdl:text-xs`}
        >
          <p>{translate(`capsule.simulation.${resolvedStatus}`)}</p>
          {(resolvedStatus === "noWorld" ||
            resolvedStatus === "emptyBench") && (
            <p className="osdl:text-muted-foreground">
              {translate("capsule.simulation.emptyHint", {
                deviceCenter: viewTitle(
                  "laboratory",
                  i18n.resolvedLanguage ?? "en",
                ),
              })}
            </p>
          )}
        </div>
      )}
    </>
  );
}
