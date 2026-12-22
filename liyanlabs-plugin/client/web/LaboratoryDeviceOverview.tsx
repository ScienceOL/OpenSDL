import { useCallback, type ReactNode } from "react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@liyanlabs/plugin-ui";
import { Check, Pencil, Plus, Radio, RotateCcw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OpenSDLDashboardSettings } from "../shared/core/openSDLDashboardLayout";
import type { OsdlWorkerStatus } from "../shared/contract";
import {
  WIDGET_DEVICES,
  WIDGET_NODES,
  WIDGET_SUMMARY,
  WIDGET_TOPOLOGY,
  isPanelWide,
  type DashboardWidgetId,
  type PlacedGridPanel,
} from "../shared/core/dashboardGrid";
import {
  laboratoryEntryLabel,
  laboratoryShortId,
  type LaboratoryEntry,
  type LaboratoryTranslate,
} from "../shared/core/laboratoryDevices";
import { useLaboratoryDashboard } from "../shared/hooks/useLaboratoryDashboard";
import { DashboardPanelFrame } from "./dashboard/DashboardPanelFrame";
import {
  DashboardGrid,
  useDashboardContainerMetrics,
  type DashboardPanelRenderControls,
} from "./dashboard/DashboardGrid";
import { LaboratoryCameraPanelCard } from "./LaboratoryCameraPanel";
import { LaboratoryDevicePanelCard } from "./LaboratoryDashboardPanel";
import {
  LaboratoryDeviceStatusWidget,
  LaboratoryNodeResourcesWidget,
  LaboratorySummaryWidget,
} from "./LaboratoryDashboardStatus";
import {
  LaboratoryTopology,
  LaboratoryTopologyLegend,
} from "./LaboratoryTopology";

const labels = "app.devicesPanel.dashboard";

const WIDGET_TITLE_KEYS: Record<DashboardWidgetId, string> = {
  [WIDGET_TOPOLOGY]: `${labels}.topologyTitle`,
  [WIDGET_SUMMARY]: `${labels}.widgetSummary`,
  [WIDGET_DEVICES]: `${labels}.deviceStatus`,
  [WIDGET_NODES]: `${labels}.nodeResources`,
};

interface PanelDescriptor {
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: ReactNode;
  readonly headerExtra?: ReactNode;
  readonly body: ReactNode;
}

function buildWidgetDescriptor({
  sourceId,
  entries,
  workers,
  laboratoryName,
  onSelect,
  t,
}: {
  sourceId: string;
  entries: readonly LaboratoryEntry[];
  workers?: readonly OsdlWorkerStatus[];
  laboratoryName?: string;
  onSelect: (id: string) => void;
  t: LaboratoryTranslate;
}): PanelDescriptor | undefined {
  switch (sourceId) {
    case WIDGET_TOPOLOGY:
      return {
        title: t(WIDGET_TITLE_KEYS[WIDGET_TOPOLOGY]),
        subtitle: t(`${labels}.topologySubtitle`),
        icon: (
          <Radio
            className="osdl:size-4 osdl:shrink-0 osdl:text-sky-600 osdl:dark:text-cyan-400"
            aria-hidden="true"
          />
        ),
        headerExtra: <LaboratoryTopologyLegend />,
        body: (
          <LaboratoryTopology
            laboratoryName={laboratoryName}
            entries={entries}
            workers={workers}
            onSelect={onSelect}
          />
        ),
      };
    case WIDGET_SUMMARY:
      return {
        title: t(WIDGET_TITLE_KEYS[WIDGET_SUMMARY]),
        body: <LaboratorySummaryWidget entries={entries} workers={workers} />,
      };
    case WIDGET_DEVICES:
      return {
        title: t(WIDGET_TITLE_KEYS[WIDGET_DEVICES]),
        body: (
          <LaboratoryDeviceStatusWidget entries={entries} onSelect={onSelect} />
        ),
      };
    case WIDGET_NODES:
      return {
        title: t(WIDGET_TITLE_KEYS[WIDGET_NODES]),
        body: <LaboratoryNodeResourcesWidget workers={workers} />,
      };
    default:
      return undefined;
  }
}

export function LaboratoryDeviceOverview({
  layoutId,
  laboratoryName,
  settings,
  entries,
  workers,
  onSelect,
}: {
  layoutId: string;
  laboratoryName?: string;
  settings: OpenSDLDashboardSettings;
  entries: readonly LaboratoryEntry[];
  workers?: readonly OsdlWorkerStatus[];
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { containerRef, containerWidth, columns } =
    useDashboardContainerMetrics();
  const layout = useLaboratoryDashboard(layoutId, settings, entries, {
    columns,
    includeWidgets: true,
  });
  const {
    placed,
    byId,
    availableWidgets,
    availableEntries,
    editing,
    move,
    resize,
    remove,
    isPlaying,
    setPlaying,
  } = layout;
  const hasAddablePanels =
    availableWidgets.length > 0 || availableEntries.length > 0;

  const renderPanel = useCallback(
    (item: PlacedGridPanel, controls: DashboardPanelRenderControls) => {
      const previous = placed[controls.index - 1];
      const next = placed[controls.index + 1];
      const wide = isPanelWide(item.rect, columns);
      const editor = editing
        ? {
            earlier: previous
              ? () => move(item.sourceId, previous.sourceId)
              : undefined,
            later: next ? () => move(item.sourceId, next.sourceId) : undefined,
            resize: () => resize(item.sourceId),
            remove: () => remove(item.sourceId),
          }
        : undefined;
      const widget = buildWidgetDescriptor({
        sourceId: item.sourceId,
        entries,
        workers,
        laboratoryName,
        onSelect,
        t,
      });
      if (widget) {
        return (
          <DashboardPanelFrame
            panelId={item.sourceId}
            wide={wide}
            canResizeWidth={controls.columns > 1}
            title={widget.title}
            subtitle={widget.subtitle}
            icon={widget.icon}
            headerExtra={widget.headerExtra}
            onDragHandlePointerDown={controls.onDragHandlePointerDown}
            onKeyboardStep={controls.onKeyboardStep}
            editor={editor}
          >
            {widget.body}
          </DashboardPanelFrame>
        );
      }
      const entry = byId.get(item.sourceId);
      if (entry?.camera) {
        return (
          <LaboratoryCameraPanelCard
            panelId={item.sourceId}
            wide={wide}
            canResizeWidth={controls.columns > 1}
            entry={entry}
            camera={entry.camera}
            editing={editing}
            watching={isPlaying(item.sourceId)}
            onWatchChange={(watch) => setPlaying(item.sourceId, watch)}
            onSelect={onSelect}
            onDragHandlePointerDown={controls.onDragHandlePointerDown}
            onKeyboardStep={controls.onKeyboardStep}
            editor={editor}
          />
        );
      }
      return (
        <LaboratoryDevicePanelCard
          panelId={item.sourceId}
          wide={wide}
          canResizeWidth={controls.columns > 1}
          entry={entry}
          editing={editing}
          onSelect={onSelect}
          onDragHandlePointerDown={controls.onDragHandlePointerDown}
          onKeyboardStep={controls.onKeyboardStep}
          editor={editor}
        />
      );
    },
    [
      byId,
      columns,
      editing,
      entries,
      laboratoryName,
      move,
      onSelect,
      placed,
      isPlaying,
      remove,
      resize,
      setPlaying,
      t,
      workers,
    ],
  );

  return (
    <section className="osdl:mx-auto osdl:w-full osdl:max-w-7xl osdl:px-4 osdl:py-5 osdl:@[760px]/laboratory:px-6">
      <header className="osdl:mb-4 osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-3">
        <div className="osdl:min-w-0">
          <h2 className="osdl:text-base osdl:font-semibold">
            {t("app.devicesPanel.viewOverview")}
          </h2>
          <p className="osdl:text-xs osdl:text-muted-foreground">
            {t(`${labels}.gridHint`)}
          </p>
        </div>
        <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
          {editing ? (
            <>
              <Select
                value=""
                disabled={!hasAddablePanels}
                onValueChange={layout.add}
              >
                <SelectTrigger aria-label={t(`${labels}.add`)}>
                  <Plus aria-hidden="true" />
                  <SelectValue placeholder={t(`${labels}.add`)} />
                </SelectTrigger>
                <SelectContent>
                  {availableWidgets.map((widgetId) => (
                    <SelectItem key={widgetId} value={widgetId}>
                      {t(WIDGET_TITLE_KEYS[widgetId])}
                    </SelectItem>
                  ))}
                  {availableEntries.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {laboratoryEntryLabel(entry, t)} ·{" "}
                      {laboratoryShortId(entry.id)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={layout.reset}
              >
                <RotateCcw aria-hidden="true" />
                {t(`${labels}.resetLayout`)}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={layout.cancel}
              >
                <X aria-hidden="true" />
                {t(`${labels}.cancel`)}
              </Button>
              <Button type="button" size="sm" onClick={layout.save}>
                <Check aria-hidden="true" />
                {t(`${labels}.save`)}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={layout.edit}
            >
              <Pencil aria-hidden="true" />
              {t(`${labels}.edit`)}
            </Button>
          )}
        </div>
      </header>

      <div ref={containerRef} className="osdl:w-full">
        {placed.length === 0 ? (
          <div className="osdl:flex osdl:flex-col osdl:items-center osdl:gap-3 osdl:rounded-sm osdl:border osdl:border-dashed osdl:border-border osdl:bg-card osdl:p-10 osdl:text-center">
            <p className="osdl:text-sm osdl:text-muted-foreground">
              {t(
                `app.devicesPanel.${entries.length ? "dashboard.noPanels" : "empty"}`,
              )}
            </p>
            {!editing && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={layout.reset}
              >
                <RotateCcw aria-hidden="true" />
                {t(`${labels}.resetLayout`)}
              </Button>
            )}
          </div>
        ) : (
          <DashboardGrid
            items={placed}
            containerWidth={containerWidth}
            columns={columns}
            editing={editing}
            onCommit={layout.commit}
            renderPanel={renderPanel}
          />
        )}
      </div>
    </section>
  );
}
