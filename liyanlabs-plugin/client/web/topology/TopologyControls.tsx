import type { ReactNode } from "react";
import { Compass, Maximize2, Minus, Orbit, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TopologyViewPreset } from "../laboratoryTopologyLayout";

const COPY_PREFIX = "app.devicesPanel.dashboard";

export interface TopologyControlsProps {
  readonly viewPreset: TopologyViewPreset;
  readonly onSelectViewPreset: (preset: TopologyViewPreset) => void;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFitView: () => void;
}

export function LaboratoryTopologyLegend() {
  const { t } = useTranslation();
  return (
    <div className="osdl:hidden osdl:flex-wrap osdl:items-center osdl:gap-3 osdl:text-xs osdl:text-muted-foreground osdl:@[640px]/panel:flex">
      <LegendDot
        color="osdl:bg-emerald-500 osdl:dark:bg-emerald-400"
        label={t(`${COPY_PREFIX}.topologyLegendOnline`)}
      />
      <LegendDot
        color="osdl:bg-cyan-500 osdl:dark:bg-cyan-400"
        label={t(`${COPY_PREFIX}.topologyLegendCamera`)}
      />
      <LegendDot
        color="osdl:bg-indigo-500 osdl:dark:bg-indigo-400"
        label={t(`${COPY_PREFIX}.topologyLegendNode`)}
      />
      <LegendDot
        color="osdl:bg-muted-foreground/45"
        label={t(`${COPY_PREFIX}.topologyLegendOffline`)}
      />
    </div>
  );
}

export function TopologyControls({
  viewPreset,
  onSelectViewPreset,
  onZoomIn,
  onZoomOut,
  onFitView,
}: TopologyControlsProps) {
  const { t } = useTranslation();
  const obliqueLabel = t(`${COPY_PREFIX}.topologyView3d`, {
    defaultValue: "3D Radar",
  });
  const topLabel = t(`${COPY_PREFIX}.topologyViewTop`, {
    defaultValue: "Top",
  });
  const fitViewLabel = t(`${COPY_PREFIX}.topologyFitView`, {
    defaultValue: "Fit view",
  });
  const zoomInLabel = t(`${COPY_PREFIX}.topologyZoomIn`, {
    defaultValue: "Zoom in",
  });
  const zoomOutLabel = t(`${COPY_PREFIX}.topologyZoomOut`, {
    defaultValue: "Zoom out",
  });

  return (
    <>
      <div className="osdl:pointer-events-auto osdl:absolute osdl:top-2.5 osdl:right-2.5 osdl:z-10">
        <div
          role="group"
          aria-label={t(`${COPY_PREFIX}.topologyTitle`)}
          className="osdl:inline-flex osdl:items-center osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-card/95 osdl:p-0.5 osdl:shadow-xs"
        >
          <ViewToggleButton
            preset="oblique"
            active={viewPreset === "oblique"}
            label={obliqueLabel}
            onSelect={onSelectViewPreset}
          />
          <ViewToggleButton
            preset="top"
            active={viewPreset === "top"}
            label={topLabel}
            onSelect={onSelectViewPreset}
          />
        </div>
      </div>

      <div className="osdl:pointer-events-auto osdl:absolute osdl:right-7 osdl:bottom-2.5 osdl:z-10">
        <div
          role="group"
          aria-label={fitViewLabel}
          className="osdl:inline-flex osdl:items-center osdl:overflow-hidden osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-card/95 osdl:shadow-xs"
        >
          <ViewportControlButton
            action="zoom-in"
            label={zoomInLabel}
            onClick={onZoomIn}
          >
            <Plus aria-hidden="true" className="osdl:size-3.5" />
          </ViewportControlButton>
          <ViewportControlButton
            action="zoom-out"
            label={zoomOutLabel}
            onClick={onZoomOut}
            withDivider
          >
            <Minus aria-hidden="true" className="osdl:size-3.5" />
          </ViewportControlButton>
          <ViewportControlButton
            action="fit-view"
            label={fitViewLabel}
            onClick={onFitView}
            withDivider
          >
            <Maximize2 aria-hidden="true" className="osdl:size-3.5" />
          </ViewportControlButton>
        </div>
      </div>
    </>
  );
}

function ViewToggleButton({
  preset,
  active,
  label,
  onSelect,
}: {
  readonly preset: TopologyViewPreset;
  readonly active: boolean;
  readonly label: string;
  readonly onSelect: (preset: TopologyViewPreset) => void;
}) {
  return (
    <button
      type="button"
      data-topology-view-option={preset}
      aria-pressed={active}
      onClick={() => onSelect(preset)}
      className={`osdl:inline-flex osdl:cursor-pointer osdl:items-center osdl:gap-1 osdl:rounded-[3px] osdl:px-2 osdl:py-1 osdl:text-xs osdl:font-medium osdl:transition-colors osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring ${
        active
          ? "osdl:bg-primary osdl:text-primary-foreground"
          : "osdl:text-muted-foreground osdl:hover:bg-muted osdl:hover:text-foreground"
      }`}
    >
      {preset === "oblique" ? (
        <Orbit aria-hidden="true" className="osdl:size-3.5" />
      ) : (
        <Compass aria-hidden="true" className="osdl:size-3.5" />
      )}
      <span>{label}</span>
    </button>
  );
}

function ViewportControlButton({
  action,
  label,
  onClick,
  withDivider = false,
  children,
}: {
  readonly action: "zoom-in" | "zoom-out" | "fit-view";
  readonly label: string;
  readonly onClick: () => void;
  readonly withDivider?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-topology-action={action}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`osdl:grid osdl:size-7 osdl:cursor-pointer osdl:place-items-center osdl:text-muted-foreground osdl:transition-colors osdl:hover:bg-muted osdl:hover:text-foreground osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring ${
        withDivider ? "osdl:border-l osdl:border-border" : ""
      }`}
    >
      {children}
    </button>
  );
}

function LegendDot({
  color,
  label,
}: {
  readonly color: string;
  readonly label: string;
}) {
  return (
    <span className="osdl:inline-flex osdl:items-center osdl:gap-1.5">
      <span
        aria-hidden="true"
        className={`osdl:size-2 osdl:rounded-full ${color}`}
      />
      <span>{label}</span>
    </span>
  );
}
