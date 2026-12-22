import { useState } from "react";
import { Button } from "@liyanlabs/plugin-ui";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OpenSDLCameraViewSettings } from "../shared/core/openSDLDashboardLayout";
import type { OsdlCamera, OsdlDevice } from "../shared/contract";
import { useCameraView } from "../shared/core/cameraViewPreferences";
import { useCameraActions } from "../shared/hooks/useCameraActions";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import {
  CameraChannelControls,
  CameraDeviceActionControls,
  CameraSnapshotPreview,
  CameraViewBadges,
  CameraViewControls,
} from "./CameraControls";
import {
  CameraGuideOverlay,
  cameraFitClass,
  cameraViewportAttributes,
} from "./CameraGuideOverlay";
import { CameraPlaybackMetricsReadout } from "./CameraPlayback";
import { useCameraPlayback } from "./useCameraPlayback";
import { useViewportVisibility } from "./useViewportVisibility";

export function CameraTile({
  camera,
  device,
  actions = [],
  settings,
}: {
  camera: OsdlCamera;
  device?: OsdlDevice;
  actions?: string[];
  settings?: OpenSDLCameraViewSettings;
}) {
  const access = useOpenSDLAccess();
  const { t } = useTranslation(),
    [revision, setRevision] = useState(0),
    { ref: viewportRef, visible: isVisible } =
      useViewportVisibility<HTMLDivElement>(),
    {
      preference,
      channels,
      activeChannel,
      activeSourceId,
      transform,
      update,
      reset,
      isDefault,
    } = useCameraView(camera.id, device, settings),
    { video, status, error, metrics } = useCameraPlayback(
      isVisible ? activeSourceId : null,
      revision,
    );
  const { snapshot, failure, feedback, run } = useCameraActions(
    camera.id,
    activeSourceId,
  );
  const visibleActions = access.canOperate ? actions : [];
  const fitClass = cameraFitClass(preference.fit);
  return (
    <section className="osdl:min-w-0 osdl:space-y-3">
      <header className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-2">
        <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-x-1.5 osdl:gap-y-0.5 osdl:text-xs osdl:text-muted-foreground">
          <span role="status">
            {t(`app.devicesPanel.cameraPlayback.${status}`)}
          </span>
          {status === "live" && (
            <CameraPlaybackMetricsReadout metrics={metrics} tone="inline" />
          )}
        </div>
        <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
          <CameraChannelControls
            channels={channels}
            activeChannel={activeChannel}
            onSelect={(channel) => update({ channel })}
          />
          <CameraViewBadges preference={preference} isDefault={isDefault} />
        </div>
      </header>
      <div
        ref={viewportRef}
        data-slot="camera-viewport"
        {...cameraViewportAttributes(preference, activeChannel)}
        className="osdl:relative osdl:aspect-video osdl:w-full osdl:overflow-hidden osdl:rounded-sm osdl:bg-black"
      >
        <video
          ref={video}
          autoPlay
          muted
          playsInline
          controls
          style={transform ? { transform } : undefined}
          className={`osdl:size-full osdl:bg-black osdl:transition-transform osdl:duration-200 ${fitClass}`}
        />
        <CameraGuideOverlay guide={preference.guide} />
      </div>
      {(error || failure) && (
        <p role="alert" className="osdl:text-xs">
          {error || failure}
        </p>
      )}
      <CameraDeviceActionControls
        actions={visibleActions}
        feedback={feedback}
        leading={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRevision((value) => value + 1)}
          >
            <RefreshCw aria-hidden="true" />
            {t("common.retry", "Retry")}
          </Button>
        }
        onRun={(action) => void run(action)}
      />
      <CameraViewControls
        preference={preference}
        isDefault={isDefault}
        onUpdate={update}
        onReset={reset}
      />
      {snapshot && (
        <CameraSnapshotPreview
          src={snapshot}
          alt={camera.description || camera.id}
          preference={preference}
          transform={transform}
          slot="camera-snapshot-viewport"
        />
      )}
    </section>
  );
}
