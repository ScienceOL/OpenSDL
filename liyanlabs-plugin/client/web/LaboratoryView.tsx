import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@liyanlabs/plugin-ui";
import type {
  OpenSDLCameraViewSettings,
  OpenSDLDashboardSettings,
} from "../shared/core/openSDLDashboardLayout";
import { createPreferencesOpenSDLSettings } from "../shared/core/openSDLDashboardSettings";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CameraViewSettingsProvider } from "../shared/core/cameraViewPreferences";
import {
  preferenceScopeKey,
  resolveOpenSDLScope,
} from "../shared/core/openSDLScope";
import { resolveSharedLaboratoryViewState } from "../shared/core/sharedLaboratoryState";
import { useLaboratoryDirectorySelection } from "../shared/hooks/useLaboratoryDirectorySelection";
import { useLaboratoryInventory } from "../shared/hooks/useLaboratoryInventory";
import {
  NOOP_DASHBOARD_SETTINGS,
  laboratoryDashboardId,
} from "../shared/hooks/useLaboratoryDashboard";
import { usePhysicalLaboratoryDevices } from "../shared/hooks/usePhysicalLaboratoryDevices";
import { useRuntimeSettings } from "../shared/hooks/useRuntimeSettings";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import { useLaboratoryAuthorityDenied, useOpenSDL } from "../shared/runtime";
import type { SavedLaboratoryConnection } from "../shared/contract";
import { laboratoryTitle } from "../shared/translations";
import { LaboratoryProfileDialogs } from "./LaboratoryCreateDialog";
import {
  LaboratoryDetailShell,
  buildLaboratoryDetailTabs,
  type LaboratoryDetailPanelItem,
  type LaboratoryDetailTab,
} from "./LaboratoryDetailShell";
import { LaboratoryDeviceOverview } from "./LaboratoryDeviceOverview";
import { LaboratoryDeviceWorkspace } from "./LaboratoryDeviceWorkspace";
import { LaboratoryPosterGallery } from "./LaboratoryPosterGallery";
import {
  resolveConnectionDescription,
  resolveConnectionIcon,
  resolveConnectionTitle,
  selectOnlinePhysicalConnection,
  type LivePhysicalLabDevices,
} from "./laboratoryPresentation";
import { LaboratorySettings } from "./LaboratorySettings";
import {
  readLaboratoryViewMemory,
  writeLaboratoryViewMemory,
  type LaboratoryViewMemory,
} from "./laboratoryViewMemory";
import { RuntimeSettingsForm } from "./RuntimeSettings";
import { SharedLaboratoryWaitingCard } from "./SharedLaboratoryWaitingCard";
import { SimulationTab } from "./SimulationTab";
import { WorkflowTab } from "./workflow/WorkflowTab";

type Runtime = ReturnType<typeof useRuntimeSettings>;

const panel = "app.devicesPanel";

function reconcileLaboratoryViewMemory({
  current,
  inspectionPending,
  connections,
  selectedProfileId,
}: {
  readonly current: LaboratoryViewMemory;
  readonly inspectionPending: boolean;
  readonly connections: readonly { readonly id: string }[];
  readonly selectedProfileId: string | null;
}): LaboratoryViewMemory | null {
  if (current.mode !== "detail") return null;
  const rememberedExists = connections.some(
    (candidate) => candidate.id === current.labId,
  );
  if (!rememberedExists) {
    return !inspectionPending && connections.length > 0
      ? { mode: "gallery" }
      : null;
  }
  if (
    selectedProfileId &&
    selectedProfileId !== current.labId &&
    connections.some((candidate) => candidate.id === selectedProfileId)
  ) {
    return { mode: "detail", labId: selectedProfileId };
  }
  return null;
}

export interface LaboratoryViewProps {
  dashboardSettings?: OpenSDLDashboardSettings;
  cameraViewSettings?: OpenSDLCameraViewSettings;
}

export function LaboratoryView({
  dashboardSettings,
  cameraViewSettings,
}: LaboratoryViewProps = {}) {
  const { t: translate } = useTranslation();
  const context = useOpenSDL();
  const { identity } = context;
  const access = useOpenSDLAccess();
  const preferenceScope = preferenceScopeKey(resolveOpenSDLScope(context));
  const preferenceSettings = context.preferences
    ? createPreferencesOpenSDLSettings(context.preferences, context.signal)
    : undefined;
  const resolvedDashboardSettings =
    dashboardSettings ??
    preferenceSettings?.dashboardSettings ??
    NOOP_DASHBOARD_SETTINGS;
  const resolvedCameraViewSettings =
    cameraViewSettings ?? preferenceSettings?.cameraViewSettings;
  const runtime = useRuntimeSettings();
  const authorityDenied = useLaboratoryAuthorityDenied();
  const [viewMemory, setViewMemory] = useState<LaboratoryViewMemory>(
    () => readLaboratoryViewMemory(identity) ?? { mode: "gallery" },
  );

  useEffect(() => {
    setViewMemory(readLaboratoryViewMemory(identity) ?? { mode: "gallery" });
  }, [identity]);

  const commitViewMemory = useCallback(
    (nextMemory: LaboratoryViewMemory) => {
      setViewMemory(nextMemory);
      writeLaboratoryViewMemory(identity, nextMemory);
    },
    [identity],
  );

  const {
    connections,
    selectedProfileId,
    selectedConnection,
    selectedRunning,
    activeProfileId,
    pendingProfileId,
    selectionBusy,
    selectionError,
    dialogs,
    handleSelectConnection,
    handleAddPhysical,
  } = useLaboratoryDirectorySelection({
    runtime,
    translate,
    onSelected: (connection) => {
      commitViewMemory({ mode: "detail", labId: connection.id });
    },
    onCreated: (created) => {
      if (created) {
        commitViewMemory({ mode: "detail", labId: created.id });
      }
    },
    onDeleted: (deletedProfile) => {
      setViewMemory((current) => {
        if (current.mode === "detail" && current.labId === deletedProfile.id) {
          const next: LaboratoryViewMemory = { mode: "gallery" };
          writeLaboratoryViewMemory(identity, next);
          return next;
        }
        return current;
      });
    },
  });

  const rememberedLabExists =
    viewMemory.mode === "detail" &&
    connections.some((candidate) => candidate.id === viewMemory.labId);
  const inspectionPending = access.isShared
    ? !runtime.inspected && !runtime.runtimeFailure && runtime.state === ""
    : runtime.config === null && !runtime.runtimeFailure;

  useEffect(() => {
    if (access.isShared) return;
    const reconciled = reconcileLaboratoryViewMemory({
      current: viewMemory,
      inspectionPending,
      connections,
      selectedProfileId,
    });
    if (reconciled) {
      commitViewMemory(reconciled);
    }
  }, [
    access.isShared,
    commitViewMemory,
    connections,
    inspectionPending,
    selectedProfileId,
    viewMemory,
  ]);

  const handleBackToGallery = useCallback(() => {
    if (runtime.addingConnection) {
      runtime.cancelAddConnection();
    }
    commitViewMemory({ mode: "gallery" });
  }, [commitViewMemory, runtime]);

  const layoutId = laboratoryDashboardId(
    preferenceScope,
    runtime.config,
    runtime.authorization?.lab_id,
    selectedConnection ?? undefined,
    runtime.selectedProfileId,
  );

  const hasConnections = connections.length > 0;
  const showDetailScreen =
    runtime.addingConnection ||
    (hasConnections
      ? viewMemory.mode === "detail" && rememberedLabExists
      : selectedRunning);
  const canReturnToGallery = hasConnections || runtime.addingConnection;
  const activeOnlinePhysicalConnection = useMemo(
    () =>
      selectOnlinePhysicalConnection(
        connections,
        activeProfileId,
        runtime.state,
      ),
    [activeProfileId, connections, runtime.state],
  );
  const { devices: galleryLiveDevices, devicesQuery: galleryLiveDevicesQuery } =
    usePhysicalLaboratoryDevices(
      !access.isShared &&
        !showDetailScreen &&
        activeOnlinePhysicalConnection !== null,
      activeOnlinePhysicalConnection?.id,
    );
  const livePhysicalLab = useMemo<LivePhysicalLabDevices | null>(() => {
    if (!activeOnlinePhysicalConnection) return null;
    if (galleryLiveDevices.length === 0 && galleryLiveDevicesQuery.isPending) {
      return { labId: activeOnlinePhysicalConnection.id, status: "loading" };
    }
    return {
      labId: activeOnlinePhysicalConnection.id,
      status: "ready",
      devices: galleryLiveDevices,
    };
  }, [
    activeOnlinePhysicalConnection,
    galleryLiveDevices,
    galleryLiveDevicesQuery.isPending,
  ]);

  const setupTitle = runtime.addingConnection
    ? translate("laboratories.addPhysical")
    : selectedConnection
      ? resolveConnectionTitle(selectedConnection, translate)
      : translate("laboratories.setupConnection");

  if (access.isShared) {
    const sharedViewState = resolveSharedLaboratoryViewState(access, {
      state: runtime.state,
      inspected: runtime.inspected,
      hasFailure: Boolean(runtime.runtimeFailure),
    });
    return (
      <CameraViewSettingsProvider settings={resolvedCameraViewSettings}>
        <div className="osdl:@container/laboratory osdl:flex osdl:h-full osdl:min-h-0 osdl:min-w-0 osdl:flex-col osdl:bg-background osdl:text-foreground">
          {sharedViewState === "running" ? (
            <ConnectedLaboratory
              key={runtime.selectedProfileId ?? layoutId}
              layoutId={layoutId}
              dashboardSettings={resolvedDashboardSettings}
              selectedConnection={null}
              fallbackTitle={access.shareName}
              runtime={runtime}
              authorityDenied={authorityDenied}
            />
          ) : sharedViewState === "offline" ||
            sharedViewState === "disconnected" ? (
            <SharedLaboratoryWaitingCard
              reason={sharedViewState}
              ownerName={access.ownerName}
              deviceName={access.deviceName}
              teamName={access.teamName}
              shareName={access.shareName}
              busy={runtime.busy}
              onRefresh={
                sharedViewState === "disconnected"
                  ? () => {
                      void runtime.refresh();
                    }
                  : undefined
              }
            />
          ) : (
            <div className="osdl:flex osdl:min-h-[320px] osdl:w-full osdl:flex-1 osdl:items-center osdl:justify-center osdl:p-6">
              <div
                role="status"
                className="osdl:flex osdl:items-center osdl:gap-2 osdl:text-sm osdl:text-muted-foreground"
              >
                <LoaderCircle
                  aria-hidden="true"
                  className="osdl:size-4 osdl:motion-safe:animate-spin"
                />
                {translate("laboratories.shared.connecting")}
              </div>
            </div>
          )}
        </div>
      </CameraViewSettingsProvider>
    );
  }

  return (
    <CameraViewSettingsProvider settings={resolvedCameraViewSettings}>
      <div className="osdl:@container/laboratory osdl:flex osdl:h-full osdl:min-h-0 osdl:min-w-0 osdl:flex-col osdl:bg-background osdl:text-foreground">
        {!showDetailScreen ? (
          <LaboratoryPosterGallery
            connections={connections}
            activeProfileId={activeProfileId}
            connectedState={runtime.state}
            liveProfile={runtime.laboratory}
            simulationStatus={runtime.simulationStatus}
            enteringProfileId={pendingProfileId}
            livePhysicalLab={livePhysicalLab}
            busy={Boolean(
              runtime.busy || runtime.inspectionStale || selectionBusy,
            )}
            loading={inspectionPending}
            directoryError={Boolean(
              runtime.runtimeFailure && connections.length === 0,
            )}
            onRetryDirectory={() => {
              void runtime.refresh();
            }}
            selectionError={selectionError}
            onSelect={(connection) => {
              void handleSelectConnection(connection);
            }}
            onCreateSimulation={dialogs.openCreate}
            onAddPhysical={handleAddPhysical}
            onDelete={dialogs.openDelete}
          />
        ) : selectedRunning ? (
          <ConnectedLaboratory
            key={runtime.selectedProfileId ?? layoutId}
            layoutId={layoutId}
            dashboardSettings={resolvedDashboardSettings}
            selectedConnection={selectedConnection}
            runtime={runtime}
            authorityDenied={authorityDenied}
            onDeleteProfile={dialogs.openDelete}
            onBack={canReturnToGallery ? handleBackToGallery : undefined}
          />
        ) : (
          <LaboratoryDetailShell
            slotName="laboratory-runtime-settings"
            title={setupTitle}
            icon={
              selectedConnection
                ? resolveConnectionIcon(selectedConnection)
                : undefined
            }
            badge={
              selectedConnection
                ? {
                    label: translate(
                      selectedConnection.has_physical
                        ? "laboratories.physicalBadge"
                        : "laboratories.virtualBadge",
                    ),
                    tone: selectedConnection.has_physical
                      ? "physical"
                      : "virtual",
                  }
                : undefined
            }
            status={
              selectedConnection
                ? {
                    label: translate(
                      selectedConnection.has_physical
                        ? "laboratories.physicalOffline"
                        : "laboratories.simulationStopped",
                    ),
                    tone: "offline",
                  }
                : undefined
            }
            alerts={
              selectionError ? (
                <p
                  role="alert"
                  data-slot="laboratory-selection-error"
                  className="osdl:shrink-0 osdl:border-b osdl:border-destructive/30 osdl:bg-destructive/10 osdl:px-4 osdl:py-2 osdl:text-xs osdl:text-destructive"
                >
                  {selectionError}
                </p>
              ) : undefined
            }
            onBack={canReturnToGallery ? handleBackToGallery : undefined}
            actions={
              runtime.addingConnection ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={runtime.busy}
                  onClick={handleBackToGallery}
                >
                  {translate("connections.cancel")}
                </Button>
              ) : undefined
            }
          >
            <RuntimeSettingsForm runtime={runtime} />
          </LaboratoryDetailShell>
        )}
      </div>
      <LaboratoryProfileDialogs controller={dialogs} busy={runtime.busy} />
    </CameraViewSettingsProvider>
  );
}

function ConnectedLaboratory({
  runtime,
  layoutId,
  dashboardSettings,
  selectedConnection,
  fallbackTitle,
  authorityDenied,
  onDeleteProfile,
  onBack,
}: {
  runtime: Runtime;
  layoutId: string;
  dashboardSettings: OpenSDLDashboardSettings;
  selectedConnection: SavedLaboratoryConnection | null;
  fallbackTitle?: string;
  authorityDenied: boolean;
  onDeleteProfile?: (profile: SavedLaboratoryConnection) => void;
  onBack?: () => void;
}) {
  const { t } = useTranslation();
  const hasPhysical = runtime.hasPhysical;
  const inventory = useLaboratoryInventory(
    t,
    runtime.selectedProfileId ?? undefined,
    hasPhysical,
  );
  const { world, entries, setFilter, setSearch } = inventory;
  const query = world.devicesQuery;
  const [activeTab, setActiveTab] = useState<LaboratoryDetailTab>(() =>
    hasPhysical ? "overview" : "simulation",
  );
  const resolvedActiveTab: LaboratoryDetailTab =
    !hasPhysical && (activeTab === "overview" || activeTab === "devices")
      ? "simulation"
      : activeTab;
  const selectDeviceRef = useRef(world.selectDevice);
  useEffect(() => {
    selectDeviceRef.current = world.selectDevice;
  }, [world.selectDevice]);
  const openDevice = useCallback(
    (id: string) => {
      setFilter("all");
      setSearch("");
      selectDeviceRef.current(id);
      setActiveTab("devices");
    },
    [setFilter, setSearch],
  );
  const handleTabChange = useCallback(
    (nextTab: LaboratoryDetailTab) => {
      if (
        nextTab === "settings" &&
        resolvedActiveTab !== "settings" &&
        runtime.laboratory
      ) {
        void runtime.act("laboratory.profile.read");
      }
      setActiveTab(nextTab);
    },
    [resolvedActiveTab, runtime],
  );
  const tabs = useMemo(
    () =>
      buildLaboratoryDetailTabs(t, {
        hasPhysical,
        deviceCount: hasPhysical && query.data ? entries.length : undefined,
      }),
    [entries.length, hasPhysical, query.data, t],
  );
  if (authorityDenied)
    return (
      <p
        role="alert"
        className="osdl:p-4 osdl:text-sm osdl:text-muted-foreground"
      >
        {t(`${panel}.loadError`)}
      </p>
    );
  if (hasPhysical && query.accessDenied) {
    return <InventoryLoading query={query} />;
  }
  const title = selectedConnection
    ? resolveConnectionTitle(selectedConnection, t, runtime.laboratory)
    : laboratoryTitle(runtime.laboratory?.name || fallbackTitle, t);
  const description = selectedConnection
    ? resolveConnectionDescription(selectedConnection, runtime.laboratory) ||
      undefined
    : runtime.laboratory?.description?.trim() || undefined;
  const icon = selectedConnection
    ? resolveConnectionIcon(selectedConnection, runtime.laboratory)
    : runtime.laboratory?.icon || undefined;
  const simulationRunning = runtime.simulationStatus?.state === "running";
  const simulationStarting = runtime.simulationStatus?.state === "starting";

  function refreshLaboratory() {
    if (hasPhysical) {
      void query.refetch();
    }
    if (runtime.laboratory) void runtime.act("laboratory.profile.read");
  }

  const refreshAction =
    (hasPhysical && query.data) || runtime.laboratory ? (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={refreshLaboratory}
        disabled={(hasPhysical && query.isFetching) || runtime.busy}
      >
        <RefreshCw aria-hidden="true" className="osdl:size-3.5" />
        {t(`${panel}.refresh`)}
      </Button>
    ) : undefined;

  const alerts = (
    <>
      {runtime.inspectionStale && (
        <p
          role="alert"
          className="osdl:shrink-0 osdl:border-b osdl:border-border osdl:px-4 osdl:py-2 osdl:text-xs osdl:text-muted-foreground"
        >
          {t(`${panel}.runtimeRefreshError`)}
        </p>
      )}
      {hasPhysical && query.data && query.isError && (
        <p
          role="alert"
          className="osdl:shrink-0 osdl:border-b osdl:border-border osdl:px-4 osdl:py-2 osdl:text-xs osdl:text-muted-foreground"
        >
          {t("app.devicesPanel.refreshError")}
        </p>
      )}
    </>
  );

  const panels: readonly LaboratoryDetailPanelItem<LaboratoryDetailTab>[] = [
    ...(hasPhysical
      ? ([
          {
            id: "overview",
            content: query.data ? (
              <LaboratoryDeviceOverview
                layoutId={layoutId}
                laboratoryName={title}
                settings={dashboardSettings}
                entries={entries}
                workers={query.data.workers}
                onSelect={openDevice}
              />
            ) : (
              <InventoryLoading query={query} />
            ),
          },
          {
            id: "devices",
            content: query.data ? (
              <LaboratoryDeviceWorkspace inventory={inventory} />
            ) : (
              <InventoryLoading query={query} />
            ),
          },
        ] satisfies LaboratoryDetailPanelItem<LaboratoryDetailTab>[])
      : []),
    {
      id: "simulation",
      layout: "viewport",
      content: (
        <SimulationTab
          hasPhysical={hasPhysical}
          profileId={runtime.selectedProfileId}
          hub={runtime.hub}
        />
      ),
    },
    {
      id: "workflow",
      content: (
        <WorkflowTab
          embedded
          hasPhysical={hasPhysical}
          laboratoryName={title}
          simulationRunning={simulationRunning}
        />
      ),
    },
    {
      id: "settings",
      content: (
        <LaboratorySettings
          runtime={runtime}
          onDeleteProfile={onDeleteProfile}
        />
      ),
    },
  ];

  const headerStatus = hasPhysical
    ? {
        label: t(`${panel}.labServer.states.running`),
        tone: "online" as const,
      }
    : simulationRunning
      ? {
          label: t("laboratories.simulationRunning"),
          tone: "online" as const,
        }
      : simulationStarting
        ? {
            label: t("laboratories.simulationStarting"),
            tone: "starting" as const,
          }
        : {
            label: t("laboratories.simulationStopped"),
            tone: "offline" as const,
          };

  return (
    <LaboratoryDetailShell
      slotName={
        hasPhysical
          ? "physical-laboratory-shell"
          : "simulation-laboratory-shell"
      }
      title={title}
      subtitle={description}
      icon={icon}
      badge={{
        label: t(
          hasPhysical
            ? "laboratories.physicalBadge"
            : "laboratories.virtualBadge",
        ),
        tone: hasPhysical ? "physical" : "virtual",
      }}
      status={headerStatus}
      tabs={tabs}
      activeTab={resolvedActiveTab}
      onTabChange={handleTabChange}
      panels={panels}
      actions={refreshAction}
      alerts={alerts}
      onBack={onBack}
    />
  );
}

function InventoryLoading({
  query,
}: {
  query: ReturnType<typeof useLaboratoryInventory>["world"]["devicesQuery"];
}) {
  const { t } = useTranslation();
  return (
    <div className="osdl:flex osdl:min-h-[320px] osdl:w-full osdl:items-center osdl:justify-center osdl:p-6">
      {query.isError ? (
        <div className="osdl:flex osdl:flex-col osdl:items-center osdl:gap-3">
          <p role="alert" className="osdl:text-sm osdl:text-muted-foreground">
            {t(`${panel}.loadError`)}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={query.refetch}
          >
            <RefreshCw aria-hidden="true" />
            {t("common.tryAgain")}
          </Button>
        </div>
      ) : (
        <div
          role="status"
          className="osdl:flex osdl:items-center osdl:gap-2 osdl:text-sm osdl:text-muted-foreground"
        >
          <LoaderCircle
            aria-hidden="true"
            className="osdl:size-4 osdl:motion-safe:animate-spin"
          />
          {t(`${panel}.loadingDevices`)}
        </div>
      )}
    </div>
  );
}
