import type { ReactNode } from "react";
import { Button, StatefulButton } from "@liyanlabs/plugin-ui";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Crosshair,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  OpenSDLCameraChannel,
  OpenSDLCameraViewPreference,
} from "../shared/core/openSDLDashboardLayout";
import {
  nextCameraGuide,
  nextCameraRotation,
  type ResolvedCameraViewPreference,
} from "../shared/core/cameraViewPreferences";
import {
  CAMERA_ACTION_SPECS,
  type CameraActionFeedback,
  type CameraActionName,
} from "../shared/hooks/useCameraActions";
import { CameraGuideOverlay, cameraFitClass } from "./CameraGuideOverlay";

const CAMERA_ACTION_ICONS: Record<CameraActionName, LucideIcon> = {
  snapshot: Camera,
  up: ArrowUp,
  down: ArrowDown,
  left: ArrowLeft,
  right: ArrowRight,
  zoom_in: ZoomIn,
  zoom_out: ZoomOut,
};

export function CameraChannelControls({
  channels,
  activeChannel,
  onSelect,
  compact = false,
}: {
  channels: readonly OpenSDLCameraChannel[];
  activeChannel?: OpenSDLCameraChannel;
  onSelect: (channel: OpenSDLCameraChannel) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  if (channels.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={t("app.devicesPanel.cameraControls.channelLabel")}
      className={`osdl:flex osdl:flex-wrap osdl:items-center ${compact ? "osdl:gap-1" : "osdl:gap-1.5"}`}
    >
      {channels.map((channel) => {
        const active = activeChannel === channel;
        const label = t(`app.devicesPanel.cameraControls.channel_${channel}`);
        return (
          <Button
            key={channel}
            type="button"
            variant={active ? "secondary" : "outline"}
            size={compact ? "xs" : "sm"}
            aria-pressed={active}
            aria-label={label}
            onClick={() => onSelect(channel)}
          >
            {label}
          </Button>
        );
      })}
    </div>
  );
}

export function CameraDeviceActionControls({
  actions,
  feedback,
  disabled = false,
  compact = false,
  leading,
  onRun,
}: {
  actions: readonly string[];
  feedback: CameraActionFeedback | null;
  disabled?: boolean;
  compact?: boolean;
  leading?: ReactNode;
  onRun: (action: CameraActionName) => void;
}) {
  const { t } = useTranslation();
  const supported = CAMERA_ACTION_SPECS.filter(({ capability }) =>
    actions.includes(capability),
  );
  if (!leading && supported.length === 0) return null;
  const pending = feedback?.state === "loading";
  const iconClassName = compact ? "osdl:size-3" : undefined;
  const buttonSize = compact ? "xs" : "sm";
  return (
    <div
      role="group"
      aria-label={t("app.devicesPanel.cameraControls.label")}
      className={`osdl:flex osdl:flex-wrap osdl:items-center ${compact ? "osdl:gap-1.5" : "osdl:gap-2"}`}
    >
      {leading}
      {supported.map(({ action }) => {
        const Icon = CAMERA_ACTION_ICONS[action];
        const label = t(`app.devicesPanel.cameraControls.${action}`);
        const state = feedback?.action === action ? feedback.state : "idle";
        return (
          <StatefulButton
            key={action}
            state={state}
            icon={<Icon aria-hidden="true" className={iconClassName} />}
            variant="outline"
            size={buttonSize}
            loadingText={t("common.loading")}
            successText={
              feedback?.accepted
                ? t("capsule.simulation.commandSent")
                : t("common.done", "Done")
            }
            errorText={t("common.tryAgain", "Try again")}
            disabled={disabled || pending}
            onClick={() => onRun(action)}
            aria-label={label}
          >
            {label}
          </StatefulButton>
        );
      })}
    </div>
  );
}

export function CameraViewBadges({
  preference,
  isDefault,
}: {
  preference: ResolvedCameraViewPreference;
  isDefault: boolean;
}) {
  const { t } = useTranslation();
  if (isDefault) return null;
  return (
    <div
      data-slot="camera-view-badges"
      className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-1.5 osdl:text-2xs osdl:text-muted-foreground"
    >
      {preference.mirrorX && (
        <span className="osdl:rounded-[3px] osdl:bg-muted osdl:px-1.5 osdl:py-0.5">
          {t("app.devicesPanel.cameraControls.mirrorHorizontal")}
        </span>
      )}
      {preference.flipY && (
        <span className="osdl:rounded-[3px] osdl:bg-muted osdl:px-1.5 osdl:py-0.5">
          {t("app.devicesPanel.cameraControls.flipVertical")}
        </span>
      )}
      {preference.rotation !== 0 && (
        <span className="osdl:rounded-[3px] osdl:bg-muted osdl:px-1.5 osdl:py-0.5 osdl:tabular-nums">
          {preference.rotation}°
        </span>
      )}
      {preference.fit === "cover" && (
        <span className="osdl:rounded-[3px] osdl:bg-muted osdl:px-1.5 osdl:py-0.5">
          {t("app.devicesPanel.cameraControls.fitCover")}
        </span>
      )}
      {preference.guide !== "none" && (
        <span className="osdl:rounded-[3px] osdl:bg-muted osdl:px-1.5 osdl:py-0.5">
          {t(`app.devicesPanel.cameraControls.guide_${preference.guide}`)}
        </span>
      )}
      {preference.channel && (
        <span className="osdl:rounded-[3px] osdl:bg-muted osdl:px-1.5 osdl:py-0.5">
          {t(`app.devicesPanel.cameraControls.channel_${preference.channel}`)}
        </span>
      )}
    </div>
  );
}

export function CameraViewControls({
  preference,
  isDefault,
  onUpdate,
  onReset,
  compact = false,
}: {
  preference: ResolvedCameraViewPreference;
  isDefault: boolean;
  onUpdate: (patch: Partial<OpenSDLCameraViewPreference>) => void;
  onReset: () => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const buttonSize = compact ? "xs" : "sm";
  const iconClassName = compact ? "osdl:size-3" : undefined;
  return (
    <div
      role="group"
      aria-label={t("app.devicesPanel.cameraControls.viewLabel")}
      className={
        compact
          ? "osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-1.5"
          : "osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2 osdl:border-t osdl:border-border/60 osdl:pt-2.5"
      }
    >
      <Button
        type="button"
        variant={preference.mirrorX ? "secondary" : "outline"}
        size={buttonSize}
        aria-pressed={preference.mirrorX}
        aria-label={t("app.devicesPanel.cameraControls.mirrorHorizontal")}
        onClick={() => onUpdate({ mirrorX: !preference.mirrorX })}
      >
        <FlipHorizontal2 aria-hidden="true" className={iconClassName} />
        {t("app.devicesPanel.cameraControls.mirrorHorizontal")}
      </Button>
      <Button
        type="button"
        variant={preference.flipY ? "secondary" : "outline"}
        size={buttonSize}
        aria-pressed={preference.flipY}
        aria-label={t("app.devicesPanel.cameraControls.flipVertical")}
        onClick={() => onUpdate({ flipY: !preference.flipY })}
      >
        <FlipVertical2 aria-hidden="true" className={iconClassName} />
        {t("app.devicesPanel.cameraControls.flipVertical")}
      </Button>
      <Button
        type="button"
        variant={preference.rotation !== 0 ? "secondary" : "outline"}
        size={buttonSize}
        aria-label={t("app.devicesPanel.cameraControls.rotate")}
        onClick={() =>
          onUpdate({ rotation: nextCameraRotation(preference.rotation) })
        }
      >
        <RotateCw aria-hidden="true" className={iconClassName} />
        {t("app.devicesPanel.cameraControls.rotate")}
        {preference.rotation !== 0 ? ` (${preference.rotation}°)` : ""}
      </Button>
      <Button
        type="button"
        variant={preference.fit === "cover" ? "secondary" : "outline"}
        size={buttonSize}
        aria-pressed={preference.fit === "cover"}
        aria-label={t("app.devicesPanel.cameraControls.toggleFit")}
        onClick={() =>
          onUpdate({ fit: preference.fit === "cover" ? "contain" : "cover" })
        }
      >
        {preference.fit === "cover" ? (
          <Minimize2 aria-hidden="true" className={iconClassName} />
        ) : (
          <Maximize2 aria-hidden="true" className={iconClassName} />
        )}
        {t(
          `app.devicesPanel.cameraControls.${preference.fit === "cover" ? "fitCover" : "fitContain"}`,
        )}
      </Button>
      <Button
        type="button"
        variant={preference.guide !== "none" ? "secondary" : "outline"}
        size={buttonSize}
        aria-pressed={preference.guide !== "none"}
        aria-label={t("app.devicesPanel.cameraControls.toggleGuide")}
        onClick={() => onUpdate({ guide: nextCameraGuide(preference.guide) })}
      >
        {preference.guide === "crosshair" ? (
          <Crosshair aria-hidden="true" className={iconClassName} />
        ) : (
          <Grid3x3 aria-hidden="true" className={iconClassName} />
        )}
        {t(`app.devicesPanel.cameraControls.guide_${preference.guide}`)}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size={buttonSize}
        disabled={isDefault}
        aria-label={t("app.devicesPanel.cameraControls.resetView")}
        onClick={onReset}
      >
        <RotateCcw aria-hidden="true" className={iconClassName} />
        {t("app.devicesPanel.cameraControls.resetView")}
      </Button>
    </div>
  );
}

export function CameraSnapshotPreview({
  src,
  alt,
  preference,
  transform,
  slot,
  compact = false,
  onDismiss,
}: {
  src: string;
  alt: string;
  preference: ResolvedCameraViewPreference;
  transform?: string;
  slot: "camera-snapshot-viewport" | "camera-panel-snapshot";
  compact?: boolean;
  onDismiss?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      data-slot={slot}
      className={
        compact
          ? "osdl:relative osdl:aspect-video osdl:max-h-36 osdl:w-full osdl:overflow-hidden osdl:rounded-sm osdl:border osdl:border-border/60 osdl:bg-black"
          : "osdl:relative osdl:aspect-video osdl:w-full osdl:overflow-hidden osdl:rounded-sm osdl:bg-black"
      }
    >
      <img
        src={src}
        alt={alt}
        style={transform ? { transform } : undefined}
        className={`osdl:size-full osdl:transition-transform osdl:duration-200 ${cameraFitClass(preference.fit)}`}
      />
      <CameraGuideOverlay guide={preference.guide} />
      {onDismiss && (
        <Button
          type="button"
          size="icon-sm"
          variant="secondary"
          className="osdl:absolute osdl:top-1.5 osdl:right-1.5"
          aria-label={t("app.devicesPanel.cameraControls.closeSnapshot")}
          title={t("app.devicesPanel.cameraControls.closeSnapshot")}
          onClick={onDismiss}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
