import { useTranslation } from "react-i18next";
import {
  Eye,
  Grid2X2,
  Layers,
  type LucideIcon,
  Maximize2,
  RotateCcw,
  Scan,
  SlidersHorizontal,
  Square,
  SunMedium,
  Video,
} from "lucide-react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatefulButton,
} from "@liyanlabs/plugin-ui";
import type { SimulationCameraView } from "./SimulationScene";
import type { RenderQuality, StudioPreset } from "./studio";

const CAMERA_VIEWS = [
  { view: "overview", Icon: Maximize2 },
  { view: "workbench", Icon: Layers },
  { view: "front", Icon: Eye },
  { view: "top", Icon: Square },
  { view: "focus", Icon: Scan },
] as const;

const STUDIO_PRESETS: readonly StudioPreset[] = [
  "cycles",
  "clean_lab",
  "dark_showcase",
];

const RENDER_QUALITIES: readonly RenderQuality[] = [
  "high",
  "balanced",
  "performance",
];

function ToolbarSelect<TValue extends string>({
  icon: Icon,
  label,
  value,
  options,
  optionLabel,
  onSelect,
}: {
  icon: LucideIcon;
  label: string;
  value: TValue;
  options: readonly TValue[];
  optionLabel: (option: TValue) => string;
  onSelect: (nextValue: TValue) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(candidate) => {
        const nextValue = options.find((option) => option === candidate);
        if (nextValue) onSelect(nextValue);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        title={label}
        className="osdl:cursor-pointer osdl:gap-1.5 osdl:px-2 osdl:py-0 osdl:text-xs osdl:font-medium osdl:text-foreground osdl:shadow-none osdl:hover:bg-accent osdl:hover:text-accent-foreground osdl:dark:bg-transparent osdl:dark:hover:bg-accent/50"
      >
        <Icon className="osdl:size-3.5" aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent side="top" align="start" sideOffset={4}>
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {optionLabel(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function SimulationToolbar({
  view,
  onView,
  hasSelection,
  studioPreset = "cycles",
  onStudioPreset,
  renderQuality = "high",
  onRenderQuality,
  showCameraFrustums = false,
  onToggleCameraFrustums,
  showGrid,
  onToggleGrid,
  available,
  fetching,
  failed,
  onRefresh,
}: {
  view: SimulationCameraView;
  onView(view: SimulationCameraView): void;
  hasSelection: boolean;
  studioPreset?: StudioPreset;
  onStudioPreset?: (preset: StudioPreset) => void;
  renderQuality?: RenderQuality;
  onRenderQuality?: (quality: RenderQuality) => void;
  showCameraFrustums?: boolean;
  onToggleCameraFrustums?: () => void;
  showGrid: boolean;
  onToggleGrid(): void;
  available: boolean;
  fetching: boolean;
  failed: boolean;
  onRefresh(): void;
}) {
  const { t: translate } = useTranslation();
  return (
    <div
      role="toolbar"
      aria-label={translate("capsule.simulation.viewportControls")}
      className="osdl:flex osdl:shrink-0 osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-1 osdl:p-1"
    >
      <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-1">
        {CAMERA_VIEWS.map(({ view: nextView, Icon }) => (
          <Button
            key={nextView}
            variant={view === nextView ? "secondary" : "ghost"}
            size="sm"
            disabled={nextView === "focus" && !hasSelection}
            aria-pressed={view === nextView}
            onClick={() => onView(nextView)}
            className="osdl:gap-1.5 osdl:px-2 osdl:text-xs"
          >
            <Icon className="osdl:size-3.5" aria-hidden="true" />
            {translate(`capsule.simulation.camera.${nextView}`)}
          </Button>
        ))}
        {(onStudioPreset || onRenderQuality || onToggleCameraFrustums) && (
          <span
            aria-hidden="true"
            className="osdl:mx-0.5 osdl:h-4 osdl:w-px osdl:bg-border/80"
          />
        )}
        {onStudioPreset && (
          <ToolbarSelect
            icon={SunMedium}
            label={translate("capsule.simulation.studio.presetLabel")}
            value={studioPreset}
            options={STUDIO_PRESETS}
            optionLabel={(preset) =>
              translate(`capsule.simulation.studio.presets.${preset}`)
            }
            onSelect={onStudioPreset}
          />
        )}
        {onRenderQuality && (
          <ToolbarSelect
            icon={SlidersHorizontal}
            label={translate("capsule.simulation.studio.qualityLabel")}
            value={renderQuality}
            options={RENDER_QUALITIES}
            optionLabel={(quality) =>
              translate(`capsule.simulation.studio.qualities.${quality}`)
            }
            onSelect={onRenderQuality}
          />
        )}
        {onToggleCameraFrustums && (
          <Button
            variant={showCameraFrustums ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={translate("capsule.simulation.studio.cameraFrustums")}
            title={translate("capsule.simulation.studio.cameraFrustums")}
            aria-pressed={showCameraFrustums}
            onClick={onToggleCameraFrustums}
          >
            <Video className="osdl:size-3.5" aria-hidden="true" />
          </Button>
        )}
        <Button
          variant={showGrid ? "secondary" : "ghost"}
          size="icon-sm"
          aria-label={translate("capsule.simulation.grid")}
          title={translate("capsule.simulation.grid")}
          aria-pressed={showGrid}
          onClick={onToggleGrid}
        >
          <Grid2X2 className="osdl:size-3.5" aria-hidden="true" />
        </Button>
      </div>
      <div className="osdl:flex osdl:items-center osdl:gap-1">
        <StatefulButton
          state={fetching ? "loading" : failed ? "error" : "idle"}
          variant="ghost"
          disabled={!available && !failed}
          loadingText={translate("capsule.simulation.refreshing")}
          successText={translate("capsule.simulation.refreshed")}
          errorText={translate("capsule.simulation.tryAgain")}
          aria-label={translate("capsule.simulation.refresh")}
          onClick={onRefresh}
          className="osdl:h-8 osdl:px-2 osdl:text-xs"
        >
          <RotateCcw className="osdl:size-3.5" aria-hidden="true" />
        </StatefulButton>
      </div>
    </div>
  );
}
