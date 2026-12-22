import { useState } from "react";
import { Button } from "@liyanlabs/plugin-ui";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OsdlDevice } from "../shared/contract";
import {
  formatCameraPlaybackMetrics,
  type CameraPlaybackMetrics,
} from "../shared/core/cameraPlaybackMetrics";
import {
  useCameraView,
  type CameraViewState,
} from "../shared/core/cameraViewPreferences";
import {
  CameraGuideOverlay,
  cameraFitClass,
  cameraViewportAttributes,
} from "./CameraGuideOverlay";
import { useCameraPlayback } from "./useCameraPlayback";
import { useViewportVisibility } from "./useViewportVisibility";

export function CameraPlaybackMetricsReadout({
  metrics,
  tone,
}: {
  metrics: CameraPlaybackMetrics;
  tone: "overlay" | "inline";
}) {
  const { t } = useTranslation();
  const formatted = formatCameraPlaybackMetrics(
    metrics,
    t("app.devicesPanel.cameraPlayback.latencyLabel"),
  );
  if (formatted === null) return null;
  const separatorClass =
    tone === "overlay" ? "osdl:text-white/40" : "osdl:text-muted-foreground/60";
  const textClass =
    tone === "overlay" ? "osdl:text-neutral-200" : "osdl:text-muted-foreground";
  const fpsLabel = t("app.devicesPanel.cameraPlayback.fpsLabel");

  return (
    <span
      data-slot="camera-playback-metrics"
      className={`osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:tabular-nums ${textClass}`}
    >
      <span aria-hidden="true" className={separatorClass}>
        ·
      </span>
      {formatted.fps !== null && (
        <span
          data-slot="camera-playback-fps"
          aria-label={`${fpsLabel} ${formatted.fps}`}
        >
          {formatted.fps}
        </span>
      )}
      {formatted.fps !== null && formatted.latency !== null && (
        <span aria-hidden="true" className={separatorClass}>
          ·
        </span>
      )}
      {formatted.latency !== null && (
        <span data-slot="camera-playback-latency">{formatted.latency}</span>
      )}
    </span>
  );
}

export function CameraPlaybackViewport({
  label,
  view,
  reloadToken = 0,
}: {
  label: string;
  view: CameraViewState;
  reloadToken?: number;
}) {
  const { t } = useTranslation();
  const [revision, setRevision] = useState(0);
  const { ref: viewportRef, visible: isVisible } =
    useViewportVisibility<HTMLDivElement>();
  const { preference, activeChannel, activeSourceId, transform } = view;
  const { video, status, error, metrics } = useCameraPlayback(
    isVisible ? activeSourceId : null,
    revision + reloadToken,
  );
  const message = t(`app.devicesPanel.cameraPlayback.${status}`);
  const fitClass = cameraFitClass(preference.fit);
  return (
    <div
      ref={viewportRef}
      data-slot="camera-playback-viewport"
      {...cameraViewportAttributes(preference, activeChannel)}
      className="osdl:relative osdl:h-full osdl:min-h-0 osdl:w-full osdl:overflow-hidden osdl:bg-black"
    >
      <video
        ref={video}
        aria-label={label}
        autoPlay
        muted
        playsInline
        controls
        style={transform ? { transform } : undefined}
        className={`osdl:size-full osdl:transition-transform osdl:duration-200 ${fitClass}`}
      />
      {status === "live" && <CameraGuideOverlay guide={preference.guide} />}
      <div
        className={
          status === "live"
            ? "osdl:pointer-events-none osdl:absolute osdl:top-3 osdl:left-3 osdl:inline-flex osdl:max-w-[calc(100%-1.5rem)] osdl:flex-wrap osdl:items-center osdl:gap-x-1.5 osdl:gap-y-0.5 osdl:rounded-sm osdl:bg-black/75 osdl:px-2 osdl:py-1 osdl:text-xs osdl:text-white"
            : "osdl:absolute osdl:inset-0 osdl:flex osdl:flex-col osdl:items-center osdl:justify-center osdl:gap-3 osdl:bg-neutral-950/95 osdl:p-4 osdl:text-center osdl:text-sm osdl:text-white"
        }
      >
        <span
          role={status === "failed" ? "alert" : "status"}
          className="osdl:inline-flex osdl:items-center"
        >
          {status === "live" && (
            <span
              aria-hidden="true"
              className="osdl:mr-1.5 osdl:inline-block osdl:size-1.5 osdl:rounded-full osdl:bg-emerald-400"
            />
          )}
          {message}
        </span>
        {status === "live" && (
          <CameraPlaybackMetricsReadout metrics={metrics} tone="overlay" />
        )}
        {status === "failed" && (
          <>
            {error && (
              <p className="osdl:max-w-full osdl:wrap-anywhere osdl:text-xs osdl:text-neutral-300">
                {error}
              </p>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setRevision((value) => value + 1)}
            >
              <RefreshCw aria-hidden="true" />
              {t("common.retry", "Retry")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function CameraPlayback({
  sourceId,
  label,
  device,
  reloadToken = 0,
}: {
  sourceId: string;
  label: string;
  device?: OsdlDevice;
  reloadToken?: number;
}) {
  const view = useCameraView(sourceId, device);
  return (
    <CameraPlaybackViewport
      label={label}
      view={view}
      reloadToken={reloadToken}
    />
  );
}
