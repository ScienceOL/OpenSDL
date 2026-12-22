import { useState } from "react";
import { Button } from "@liyanlabs/plugin-ui";
import {
  Play,
  RefreshCw,
  SlidersHorizontal,
  Square,
  VideoOff,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OsdlCamera } from "../shared/contract";
import {
  useCameraView,
  type CameraViewState,
} from "../shared/core/cameraViewPreferences";
import {
  laboratoryEntryLabel,
  type LaboratoryEntry,
} from "../shared/core/laboratoryDevices";
import { useCameraActions } from "../shared/hooks/useCameraActions";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import {
  CameraChannelControls,
  CameraDeviceActionControls,
  CameraSnapshotPreview,
  CameraViewControls,
} from "./CameraControls";
import { CameraPlaybackViewport } from "./CameraPlayback";
import {
  LaboratoryDevicePanelFrame,
  type LaboratoryDevicePanelFrameProps,
} from "./LaboratoryDashboardPanel";

const dashboardLabels = "app.devicesPanel.dashboard";

function LaboratoryCameraPanelControls({
  camera,
  label,
  actions,
  offline,
  watching,
  view,
  onReconnect,
}: {
  camera: OsdlCamera;
  label: string;
  actions: readonly string[];
  offline: boolean;
  watching: boolean;
  view: CameraViewState;
  onReconnect: () => void;
}) {
  const { t } = useTranslation();
  const { snapshot, failure, feedback, run, clearSnapshot } = useCameraActions(
    camera.id,
    view.activeSourceId,
  );

  return (
    <div
      data-slot="camera-panel-controls"
      className="custom-scrollbar osdl:max-h-[50%] osdl:min-h-0 osdl:shrink osdl:space-y-2 osdl:overflow-y-auto osdl:border-t osdl:border-border/60 osdl:bg-card osdl:px-3 osdl:py-2"
    >
      <CameraChannelControls
        channels={view.channels}
        activeChannel={view.activeChannel}
        compact
        onSelect={(channel) => view.update({ channel })}
      />
      <CameraViewControls
        preference={view.preference}
        isDefault={view.isDefault}
        onUpdate={view.update}
        onReset={view.reset}
        compact
      />
      <CameraDeviceActionControls
        actions={actions}
        feedback={feedback}
        disabled={offline}
        compact
        leading={
          watching && !offline ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onReconnect}
            >
              <RefreshCw aria-hidden="true" className="osdl:size-3" />
              {t("common.retry", "Retry")}
            </Button>
          ) : undefined
        }
        onRun={(action) => void run(action)}
      />
      {failure && (
        <p role="alert" className="osdl:text-xs osdl:text-destructive">
          {failure}
        </p>
      )}
      {snapshot && (
        <CameraSnapshotPreview
          src={snapshot}
          alt={camera.description || label}
          preference={view.preference}
          transform={view.transform}
          slot="camera-panel-snapshot"
          compact
          onDismiss={clearSnapshot}
        />
      )}
    </div>
  );
}

export function LaboratoryCameraPanelCard({
  entry,
  camera,
  watching,
  onWatchChange,
  ...frameProps
}: Omit<LaboratoryDevicePanelFrameProps, "entry"> & {
  readonly entry: LaboratoryEntry;
  readonly camera: OsdlCamera;
  readonly watching: boolean;
  readonly onWatchChange: (watch: boolean) => void;
}) {
  const { t } = useTranslation();
  const access = useOpenSDLAccess();
  const [controlsOpen, setControlsOpen] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const view = useCameraView(camera.id, entry.device);

  if (frameProps.editing && controlsOpen) {
    setControlsOpen(false);
  }
  const showControls = controlsOpen && !frameProps.editing;
  const offline = entry.device?.online === false;
  const label = laboratoryEntryLabel(entry, t);
  const actions = access.canOperate
    ? (entry.device?.actions.map((item) => item.name) ?? [])
    : [];
  const settingsLabel = t("app.devicesPanel.cameraControls.panelSettings");

  return (
    <LaboratoryDevicePanelFrame
      {...frameProps}
      entry={entry}
      headerActions={
        <Button
          type="button"
          size="icon-sm"
          variant={showControls ? "secondary" : "outline"}
          className="osdl:relative"
          aria-expanded={showControls}
          aria-label={settingsLabel}
          title={settingsLabel}
          onClick={() => setControlsOpen((open) => !open)}
        >
          <SlidersHorizontal aria-hidden="true" />
          {!view.isDefault && (
            <span
              data-slot="camera-settings-active-dot"
              aria-hidden="true"
              className="osdl:absolute osdl:top-1 osdl:right-1 osdl:size-1.5 osdl:rounded-full osdl:bg-primary"
            />
          )}
        </Button>
      }
    >
      <div className="osdl:flex osdl:h-full osdl:min-h-0 osdl:flex-1 osdl:flex-col">
        <div className="osdl:group/viewport osdl:relative osdl:min-h-[88px] osdl:flex-1 osdl:overflow-hidden">
          {watching && !offline ? (
            <CameraPlaybackViewport
              label={label}
              view={view}
              reloadToken={reloadToken}
            />
          ) : (
            <div className="osdl:flex osdl:h-full osdl:min-h-0 osdl:w-full osdl:flex-col osdl:items-center osdl:justify-center osdl:gap-3 osdl:bg-linear-to-br osdl:from-neutral-900 osdl:to-neutral-950 osdl:p-4 osdl:text-white">
              {offline ? (
                <>
                  <VideoOff
                    aria-hidden="true"
                    className="osdl:size-5 osdl:text-neutral-400"
                  />
                  <p className="osdl:text-sm">
                    {t("app.devicesPanel.offlineBadge")}
                  </p>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={frameProps.editing}
                  onClick={() => onWatchChange(true)}
                >
                  <Play aria-hidden="true" />
                  {t(`${dashboardLabels}.watch`)}
                </Button>
              )}
            </div>
          )}
          {watching && !offline && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={frameProps.editing}
              className="osdl:absolute osdl:top-2 osdl:right-2 osdl:border osdl:border-white/15 osdl:bg-neutral-950/80 osdl:text-white osdl:opacity-0 osdl:transition-opacity osdl:group-hover/viewport:opacity-100 osdl:focus-visible:opacity-100 osdl:hover:bg-neutral-950/90 osdl:[@media(hover:none)]:opacity-100"
              onClick={() => onWatchChange(false)}
            >
              <Square aria-hidden="true" />
              {t(`${dashboardLabels}.stopWatching`)}
            </Button>
          )}
        </div>
        {showControls && (
          <LaboratoryCameraPanelControls
            camera={camera}
            label={label}
            actions={actions}
            offline={offline}
            watching={watching}
            view={view}
            onReconnect={() => setReloadToken((value) => value + 1)}
          />
        )}
      </div>
    </LaboratoryDevicePanelFrame>
  );
}
