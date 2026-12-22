import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIsDarkMode } from "@liyanlabs/plugin-ui";
import { useReducedMotion } from "motion/react";
import { useTranslation } from "react-i18next";
import type { OsdlWorkerStatus } from "../shared/contract";
import type { TopologyThemeKind } from "./topology/topologyTheme";
import {
  resolveBundledControlPlaneAsset,
  resolveBundledWorkerHostAsset,
} from "../shared/core/deviceModels";
import type { LaboratoryEntry } from "../shared/core/laboratoryDevices";
import {
  useDeviceModelThumbnails,
  type DeviceThumbnailRequest,
} from "./deviceModelThumbnails";
import {
  buildLaboratoryTopologyLayout,
  type EntryTopologyNode,
  type HubTopologyNode,
  type TopologyGraphNode,
  type TopologyViewPreset,
  type WorkerTopologyNode,
} from "./laboratoryTopologyLayout";
import {
  LaboratoryTopologyLegend,
  TopologyControls,
} from "./topology/TopologyControls";
import {
  mountTopologyScene,
  type TopologySceneController,
  type TopologySceneSyncState,
} from "./topology/topologySceneController";
import { useViewportVisibility } from "./useViewportVisibility";
import { WorkerOsIcon, workerOsFlatTone } from "./WorkerOsIcon";

const COPY_PREFIX = "app.devicesPanel.dashboard";
const ZOOM_IN_FACTOR = 0.78;
const ZOOM_OUT_FACTOR = 1.28;

export { LaboratoryTopologyLegend };

export interface LaboratoryTopologyProps {
  readonly laboratoryName?: string;
  readonly laboratoryKind?: TopologyThemeKind;
  readonly entries: readonly LaboratoryEntry[];
  readonly workers?: readonly OsdlWorkerStatus[];
  readonly onSelect?: (id: string) => void;
}

export const LaboratoryTopology = memo(function LaboratoryTopology({
  laboratoryName,
  laboratoryKind = "physical",
  entries,
  workers,
  onSelect,
}: LaboratoryTopologyProps) {
  const { t, i18n } = useTranslation();
  const [viewPreset, setViewPreset] = useState<TopologyViewPreset>("oblique");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [webglStatus, setWebglStatus] = useState<
    "pending" | "ready" | "context-lost" | "unavailable"
  >("pending");
  const webglUnavailable =
    webglStatus === "unavailable" || webglStatus === "context-lost";
  const stageRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<TopologySceneController | null>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  const { ref: visibilityRef, visible: viewportVisible } =
    useViewportVisibility<HTMLDivElement>();
  const dark = useIsDarkMode();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const animationsActive = viewportVisible && !prefersReducedMotion;

  const layout = useMemo(
    () =>
      buildLaboratoryTopologyLayout({
        laboratoryName,
        laboratoryKind,
        entries,
        workers,
        t,
        language: i18n.resolvedLanguage,
      }),
    [
      laboratoryName,
      laboratoryKind,
      entries,
      workers,
      t,
      i18n.resolvedLanguage,
    ],
  );

  const thumbnailRequests = useMemo<readonly DeviceThumbnailRequest[]>(() => {
    const items: DeviceThumbnailRequest[] = [];
    for (const node of layout.nodes) {
      if (node.kind === "hub" && node.laboratoryKind === "physical") {
        items.push({
          id: node.id,
          assetPath: node.controlPlaneHost
            ? resolveBundledWorkerHostAsset(node.controlPlaneHost.workerOs)
            : resolveBundledControlPlaneAsset(),
        });
      } else if (node.kind === "worker") {
        items.push({
          id: node.id,
          assetPath: resolveBundledWorkerHostAsset(node.workerOs),
        });
      } else if (
        (node.kind === "device" || node.kind === "camera") &&
        node.model !== undefined
      ) {
        items.push({ id: node.id, model: node.model });
      }
    }
    return items;
  }, [layout.nodes]);

  const thumbnails = useDeviceModelThumbnails(thumbnailRequests, {
    fetchEnabled: webglStatus === "ready",
    retainCache: webglStatus !== "unavailable",
  });

  const hubNode = layout.nodes[0];
  const onlineRatio =
    hubNode?.kind === "hub"
      ? `${hubNode.onlineCount}/${hubNode.totalCount}`
      : "0/0";
  const hubStatusSummary = `${onlineRatio} ${t("app.devicesPanel.onlineBadge", {
    defaultValue: "online",
  })}`;

  const activeHoveredId =
    hoveredId && layout.nodeById.has(hoveredId) ? hoveredId : null;
  const hoveredNode = activeHoveredId
    ? (layout.nodeById.get(activeHoveredId) ?? null)
    : null;

  useEffect(() => {
    if (hoveredId !== null && !layout.nodeById.has(hoveredId)) {
      setHoveredId(null);
    }
  }, [hoveredId, layout.nodeById]);

  const syncState = useMemo<TopologySceneSyncState>(
    () => ({
      layout,
      dark,
      hubStatusSummary,
      thumbnails,
      hoveredNodeId: activeHoveredId,
      reducedMotion: prefersReducedMotion,
      animationActive: animationsActive,
      clickableEntries: Boolean(onSelect),
    }),
    [
      layout,
      dark,
      hubStatusSummary,
      thumbnails,
      activeHoveredId,
      prefersReducedMotion,
      animationsActive,
      onSelect,
    ],
  );

  const latestSyncStateRef = useRef(syncState);
  useEffect(() => {
    latestSyncStateRef.current = syncState;
  }, [syncState]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const initialRect = stage.getBoundingClientRect();
    const controller = mountTopologyScene(
      stage,
      latestSyncStateRef.current,
      {
        onSelectEntry: (entryId) => onSelectRef.current?.(entryId),
        onHoverNode: (nodeId) => setHoveredId(nodeId),
        onContextLost: () => {
          setHoveredId(null);
          setWebglStatus("context-lost");
        },
        onContextRestored: () => setWebglStatus("ready"),
      },
      "oblique",
      initialRect.width > 0 && initialRect.height > 0
        ? { width: initialRect.width, height: initialRect.height }
        : undefined,
    );
    if (!controller) {
      setWebglStatus("unavailable");
      return;
    }
    controllerRef.current = controller;
    setWebglStatus("ready");

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((observerEntries) => {
            const latest = observerEntries[observerEntries.length - 1];
            if (!latest) return;
            controller.resize(
              latest.contentRect.width,
              latest.contentRect.height,
            );
          })
        : null;
    resizeObserver?.observe(stage);

    return () => {
      resizeObserver?.disconnect();
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.sync(syncState);
  }, [syncState]);

  const handleSelectViewPreset = useCallback(
    (preset: TopologyViewPreset) => {
      setViewPreset(preset);
      controllerRef.current?.setViewPreset(preset, !prefersReducedMotion);
    },
    [prefersReducedMotion],
  );

  const handleZoomIn = useCallback(() => {
    controllerRef.current?.zoomBy(ZOOM_IN_FACTOR, !prefersReducedMotion);
  }, [prefersReducedMotion]);

  const handleZoomOut = useCallback(() => {
    controllerRef.current?.zoomBy(ZOOM_OUT_FACTOR, !prefersReducedMotion);
  }, [prefersReducedMotion]);

  const handleFitView = useCallback(() => {
    controllerRef.current?.fitView(!prefersReducedMotion);
  }, [prefersReducedMotion]);

  const hasHubControlPlaneHost =
    hubNode?.kind === "hub" && hubNode.controlPlaneHost !== undefined;
  const hasSatellites = layout.nodes.length > 1 || hasHubControlPlaneHost;

  return (
    <div
      ref={visibilityRef}
      data-slot="laboratory-topology"
      data-topology-view={viewPreset}
      data-laboratory-kind={laboratoryKind}
      data-animations-active={animationsActive ? "true" : "false"}
      className="osdl:relative osdl:flex osdl:min-h-0 osdl:w-full osdl:flex-1 osdl:flex-col osdl:overflow-hidden osdl:bg-[#f4f7fb] osdl:select-none osdl:dark:bg-[#070b14]"
    >
      <div
        ref={stageRef}
        data-slot="topology-webgl-stage"
        className={
          webglUnavailable ? "osdl:hidden" : "osdl:absolute osdl:inset-0"
        }
      />

      {webglUnavailable ? (
        <TopologyWebglFallback nodes={layout.nodes} onSelect={onSelect} />
      ) : webglStatus === "ready" ? (
        <>
          <TopologyControls
            viewPreset={viewPreset}
            onSelectViewPreset={handleSelectViewPreset}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onFitView={handleFitView}
          />
          {hoveredNode && <TopologyHoverCard node={hoveredNode} />}
          {!hasSatellites && (
            <p
              data-slot="topology-empty-hint"
              className="osdl:pointer-events-none osdl:absolute osdl:bottom-12 osdl:left-1/2 osdl:z-10 osdl:max-w-[calc(100%-1.5rem)] osdl:-translate-x-1/2 osdl:truncate osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:px-3 osdl:py-1 osdl:text-xs osdl:text-muted-foreground osdl:shadow-xs"
            >
              {t(`${COPY_PREFIX}.topologyEmptyHint`)}
            </p>
          )}
        </>
      ) : null}
    </div>
  );
});

function TopologyStatusDot({
  online,
  kind = "device",
}: {
  readonly online: boolean;
  readonly kind?: "worker" | "device" | "camera";
}) {
  const colorClass = !online
    ? "osdl:bg-muted-foreground/50"
    : kind === "camera"
      ? "osdl:bg-cyan-500"
      : "osdl:bg-emerald-500";
  return (
    <span
      aria-hidden="true"
      className={`osdl:size-1.5 osdl:shrink-0 osdl:rounded-full ${colorClass}`}
    />
  );
}

function ControlPlanePill({ label }: { readonly label: string }) {
  return (
    <span
      data-slot="topology-control-plane-badge"
      className="osdl:inline-flex osdl:shrink-0 osdl:items-center osdl:rounded-xs osdl:border osdl:border-sky-500/35 osdl:bg-sky-500/10 osdl:px-1.5 osdl:py-0.5 osdl:text-[10px] osdl:leading-none osdl:font-medium osdl:text-sky-700 osdl:dark:border-sky-400/35 osdl:dark:bg-sky-400/15 osdl:dark:text-sky-300"
    >
      {label}
    </span>
  );
}

function formatHubSummary(
  node: HubTopologyNode,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  const onlineSummary = `${node.onlineCount}/${node.totalCount} ${t(
    "app.devicesPanel.onlineBadge",
    { defaultValue: "online" },
  )}`;
  if (node.workerCount <= 0) return onlineSummary;
  return `${onlineSummary} · ${t(`${COPY_PREFIX}.topologyNodeCount`, {
    count: node.workerCount,
    defaultValue: `${node.workerCount} nodes`,
  })}`;
}

function TopologyHoverCard({ node }: { readonly node: TopologyGraphNode }) {
  const { t } = useTranslation();
  const controlPlaneBadge = t(`${COPY_PREFIX}.controlPlaneBadge`, {
    defaultValue: "Control Plane",
  });
  return (
    <div
      data-slot="topology-hover-card"
      className="osdl:pointer-events-none osdl:absolute osdl:bottom-2.5 osdl:left-2.5 osdl:z-10 osdl:max-w-[min(260px,calc(100%-8.25rem))] osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-card/95 osdl:px-2.5 osdl:py-1.5 osdl:text-xs osdl:shadow-sm"
    >
      {node.kind === "hub" && node.controlPlaneHost && (
        <div className="osdl:flex osdl:items-start osdl:gap-2">
          <WorkerOsIcon
            os={node.controlPlaneHost.workerOs}
            className={`osdl:mt-0.5 osdl:size-4 osdl:shrink-0 ${workerOsFlatTone(node.controlPlaneHost.workerOs)}`}
          />
          <div className="osdl:flex osdl:min-w-0 osdl:flex-col osdl:gap-0.5">
            <div className="osdl:flex osdl:items-center osdl:gap-1.5">
              <span className="osdl:truncate osdl:font-medium osdl:text-foreground">
                {node.controlPlaneHost.workerId}
              </span>
              <ControlPlanePill label={controlPlaneBadge} />
              <TopologyStatusDot
                online={node.controlPlaneHost.online}
                kind="worker"
              />
            </div>
            <span
              className={`osdl:truncate osdl:text-[11px] ${
                node.controlPlaneHost.online
                  ? "osdl:text-muted-foreground"
                  : "osdl:text-amber-600 osdl:dark:text-amber-400"
              }`}
            >
              {node.controlPlaneHost.online
                ? node.controlPlaneHost.subtitle
                : node.controlPlaneHost.offlineLabel}
            </span>
            <span className="osdl:truncate osdl:text-[11px] osdl:text-muted-foreground">
              {node.laboratoryName} · {formatHubSummary(node, t)}
            </span>
          </div>
        </div>
      )}
      {node.kind === "hub" && !node.controlPlaneHost && (
        <div className="osdl:flex osdl:flex-col osdl:gap-0.5">
          <div className="osdl:flex osdl:items-center osdl:gap-1.5">
            <span className="osdl:truncate osdl:font-medium osdl:text-foreground">
              {node.laboratoryName}
            </span>
            {node.laboratoryKind === "physical" && (
              <ControlPlanePill label={node.controlPlaneLabel} />
            )}
          </div>
          <span className="osdl:text-[11px] osdl:text-muted-foreground">
            {formatHubSummary(node, t)}
          </span>
        </div>
      )}
      {node.kind === "worker" && (
        <div className="osdl:flex osdl:items-center osdl:gap-2">
          <WorkerOsIcon
            os={node.workerOs}
            className={`osdl:size-4 osdl:shrink-0 ${workerOsFlatTone(node.workerOs)}`}
          />
          <div className="osdl:min-w-0">
            <div className="osdl:flex osdl:items-center osdl:gap-1.5">
              <span className="osdl:truncate osdl:font-medium osdl:text-foreground">
                {node.workerId}
              </span>
              {node.isControlPlane && (
                <ControlPlanePill label={controlPlaneBadge} />
              )}
              <TopologyStatusDot online={node.online} kind="worker" />
            </div>
            <div className="osdl:truncate osdl:text-[11px] osdl:text-muted-foreground">
              {node.subtitle}
            </div>
          </div>
        </div>
      )}
      {(node.kind === "device" || node.kind === "camera") && (
        <div className="osdl:flex osdl:flex-col osdl:gap-0.5">
          <div className="osdl:flex osdl:items-center osdl:gap-1.5">
            <TopologyStatusDot online={node.online} kind={node.kind} />
            <span className="osdl:truncate osdl:font-medium osdl:text-foreground">
              {node.label}
            </span>
          </div>
          <span className="osdl:truncate osdl:text-[11px] osdl:text-muted-foreground">
            {node.subtitle}
          </span>
        </div>
      )}
    </div>
  );
}

function TopologyWebglFallback({
  nodes,
  onSelect,
}: {
  readonly nodes: readonly TopologyGraphNode[];
  readonly onSelect?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const controlPlaneBadge = t(`${COPY_PREFIX}.controlPlaneBadge`, {
    defaultValue: "Control Plane",
  });
  const hubNode = nodes.find((node) => node.kind === "hub");
  const workerNodes = nodes.filter(
    (node): node is WorkerTopologyNode => node.kind === "worker",
  );
  const entryNodes = nodes.filter(
    (node): node is EntryTopologyNode =>
      node.kind === "device" || node.kind === "camera",
  );
  const hasHubControlPlaneHost =
    hubNode?.kind === "hub" && hubNode.controlPlaneHost !== undefined;

  return (
    <div
      data-slot="topology-webgl-fallback"
      className="osdl:flex osdl:min-h-0 osdl:w-full osdl:flex-1 osdl:flex-col osdl:gap-3 osdl:overflow-auto osdl:p-3"
    >
      {hubNode && hubNode.kind === "hub" && (
        <div
          data-slot="topology-hub-node"
          data-laboratory-kind={hubNode.laboratoryKind}
          data-topology-control-plane-host={
            hubNode.controlPlaneHost?.workerId
          }
          className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-2 osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-card osdl:px-2.5 osdl:py-1.5 osdl:text-xs"
        >
          {hubNode.controlPlaneHost ? (
            <div className="osdl:flex osdl:min-w-0 osdl:flex-wrap osdl:items-center osdl:gap-1.5">
              <WorkerOsIcon
                os={hubNode.controlPlaneHost.workerOs}
                className={`osdl:size-3.5 osdl:shrink-0 ${workerOsFlatTone(hubNode.controlPlaneHost.workerOs)}`}
              />
              <TopologyStatusDot
                online={hubNode.controlPlaneHost.online}
                kind="worker"
              />
              <span className="osdl:truncate osdl:font-medium osdl:text-foreground">
                {hubNode.controlPlaneHost.workerId}
              </span>
              <ControlPlanePill label={controlPlaneBadge} />
              <span
                data-slot="topology-hub-host-status"
                className={`osdl:truncate ${
                  hubNode.controlPlaneHost.online
                    ? "osdl:text-muted-foreground"
                    : "osdl:text-amber-600 osdl:dark:text-amber-400"
                }`}
              >
                {hubNode.controlPlaneHost.online
                  ? hubNode.controlPlaneHost.subtitle
                  : hubNode.controlPlaneHost.offlineLabel}
              </span>
              <span className="osdl:truncate osdl:text-muted-foreground">
                {hubNode.laboratoryName}
              </span>
            </div>
          ) : (
            <div className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-1.5">
              <span className="osdl:truncate osdl:font-medium osdl:text-foreground">
                {hubNode.laboratoryName}
              </span>
              {hubNode.laboratoryKind === "physical" && (
                <ControlPlanePill label={hubNode.controlPlaneLabel} />
              )}
            </div>
          )}
          <span className="osdl:shrink-0 osdl:text-muted-foreground">
            {hubNode.onlineCount}/{hubNode.totalCount}
          </span>
        </div>
      )}

      <p className="osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-card osdl:px-2.5 osdl:py-1.5 osdl:text-xs osdl:text-muted-foreground">
        {t(`${COPY_PREFIX}.topologyWebglUnavailable`, {
          defaultValue:
            "3D radar view is unavailable in this environment; showing device summary.",
        })}
      </p>

      {workerNodes.length > 0 && (
        <div className="osdl:flex osdl:flex-wrap osdl:gap-2">
          {workerNodes.map((worker) => (
            <div
              key={worker.id}
              data-topology-worker={worker.workerId}
              data-topology-worker-os={worker.workerOs ?? "unknown"}
              className="osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:px-2 osdl:py-1 osdl:text-xs"
            >
              <WorkerOsIcon
                os={worker.workerOs}
                className={`osdl:size-3.5 ${workerOsFlatTone(worker.workerOs)}`}
              />
              <TopologyStatusDot online={worker.online} kind="worker" />
              <span className="osdl:font-medium osdl:text-foreground">
                {worker.workerId}
              </span>
              {worker.isControlPlane && (
                <ControlPlanePill label={controlPlaneBadge} />
              )}
              <span className="osdl:text-muted-foreground">
                {worker.subtitle}
              </span>
            </div>
          ))}
        </div>
      )}

      {entryNodes.length > 0 && (
        <div className="osdl:flex osdl:flex-wrap osdl:gap-2">
          {entryNodes.map((entry) => {
            const entryTitle = entry.model
              ? `${entry.label} · ${entry.model.namespace}/${entry.model.name} (${entry.model.format.toUpperCase()})`
              : entry.label;
            const content = (
              <>
                <TopologyStatusDot online={entry.online} kind={entry.kind} />
                <span className="osdl:font-medium osdl:text-foreground">
                  {entry.label}
                </span>
                <span className="osdl:text-muted-foreground">
                  {entry.subtitle}
                </span>
              </>
            );
            const sharedProps = {
              "data-topology-node": entry.entry.id,
              "data-topology-parent-worker": entry.parentWorkerId ?? "hub",
              title: entryTitle,
            };
            if (!onSelect) {
              return (
                <div
                  key={entry.id}
                  {...sharedProps}
                  className="osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:px-2 osdl:py-1 osdl:text-xs"
                >
                  {content}
                </div>
              );
            }
            return (
              <button
                key={entry.id}
                type="button"
                {...sharedProps}
                onClick={() => onSelect(entry.entry.id)}
                className="osdl:inline-flex osdl:cursor-pointer osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:px-2 osdl:py-1 osdl:text-xs osdl:transition-colors osdl:hover:bg-muted osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring osdl:focus-visible:outline-none"
              >
                {content}
              </button>
            );
          })}
        </div>
      )}

      {workerNodes.length === 0 &&
        entryNodes.length === 0 &&
        !hasHubControlPlaneHost && (
        <p
          data-slot="topology-empty-hint"
          className="osdl:text-xs osdl:text-muted-foreground"
        >
          {t(`${COPY_PREFIX}.topologyEmptyHint`)}
        </p>
      )}
    </div>
  );
}
