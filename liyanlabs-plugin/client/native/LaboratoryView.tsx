import { useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Button, SegmentedControl, useThemeColors } from "@liyanlabs/plugin-ui";
import type {
  OpenSDLCameraViewSettings,
  OpenSDLDashboardSettings,
} from "../shared/core/openSDLDashboardLayout";
import { createPreferencesOpenSDLSettings } from "../shared/core/openSDLDashboardSettings";
import { useTranslation } from "react-i18next";
import type { SavedLaboratoryConnection } from "../shared/contract";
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
import { useRuntimeSettings } from "../shared/hooks/useRuntimeSettings";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import { useLaboratoryAuthorityDenied, useOpenSDL } from "../shared/runtime";
import { laboratoryTitle, viewTitle } from "../shared/translations";
import { LaboratoryInventory } from "./LaboratoryInventory";
import { LaboratoryDeviceOverview } from "./LaboratoryDeviceOverview";
import { LaboratoryDirectoryBar } from "./LaboratoryDirectoryBar";
import { LaboratoryHeader } from "./LaboratoryHeader";
import { LaboratoryProfileModals } from "./LaboratoryProfileModals";
import { LaboratorySettings } from "./LaboratorySettings";
import { RuntimeSettingsForm } from "./RuntimeSettings";
import { SharedLaboratoryWaitingCard } from "./SharedLaboratoryWaitingCard";
import { SimulationTab } from "./SimulationTab";
import { WorkflowTab } from "./workflow/WorkflowTab";

const panel = "app.devicesPanel";
type Runtime = ReturnType<typeof useRuntimeSettings>;
type ConnectedLaboratoryTab =
  | "overview"
  | "devices"
  | "simulation"
  | "workflow";

export function LaboratoryView({
  dashboardSettings,
  cameraViewSettings,
}: {
  dashboardSettings?: OpenSDLDashboardSettings;
  cameraViewSettings?: OpenSDLCameraViewSettings;
} = {}) {
  const { t: translate, i18n } = useTranslation();
  const { colors: themeColors } = useThemeColors();
  const window = useWindowDimensions();
  const runtime = useRuntimeSettings();
  const authorityDenied = useLaboratoryAuthorityDenied();
  const context = useOpenSDL();
  const access = useOpenSDLAccess();
  const preferenceScope = preferenceScopeKey(resolveOpenSDLScope(context));
  const {
    connections,
    selectedConnection,
    selectedRunning,
    activeProfileId,
    selectionBusy,
    selectionError,
    dialogs,
    handleSelectConnection,
    handleAddPhysical,
  } = useLaboratoryDirectorySelection({
    runtime,
    translate,
  });
  const preferenceSettings = context.preferences
    ? createPreferencesOpenSDLSettings(context.preferences, context.signal)
    : undefined;
  const resolvedDashboardSettings =
    dashboardSettings ??
    preferenceSettings?.dashboardSettings ??
    NOOP_DASHBOARD_SETTINGS;
  const resolvedCameraViewSettings =
    cameraViewSettings ?? preferenceSettings?.cameraViewSettings;
  const layoutId = laboratoryDashboardId(
    preferenceScope,
    runtime.config,
    runtime.authorization?.lab_id,
    selectedConnection ?? undefined,
    runtime.selectedProfileId,
  );
  const [width, setWidth] = useState(window.width);
  const inspectionPending = runtime.config === null && !runtime.runtimeFailure;
  const directoryError = Boolean(
    runtime.runtimeFailure && connections.length === 0,
  );

  if (access.isShared) {
    const sharedViewState = resolveSharedLaboratoryViewState(access, {
      state: runtime.state,
      inspected: runtime.inspected,
      hasFailure: Boolean(runtime.runtimeFailure),
    });
    return (
      <CameraViewSettingsProvider settings={resolvedCameraViewSettings}>
        <View
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={[styles.page, { backgroundColor: themeColors.bg }]}
        >
          {sharedViewState === "running" ? (
            <ConnectedLaboratory
              key={runtime.selectedProfileId ?? layoutId}
              selectedConnection={null}
              fallbackTitle={access.shareName}
              layoutId={layoutId}
              dashboardSettings={resolvedDashboardSettings}
              runtime={runtime}
              width={width}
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
            <View style={styles.sharedLoading}>
              <ActivityIndicator
                color={themeColors.accent}
                accessibilityLabel={translate("laboratories.shared.connecting")}
              />
              <Text style={{ color: themeColors.textSecondary }}>
                {translate("laboratories.shared.connecting")}
              </Text>
            </View>
          )}
        </View>
      </CameraViewSettingsProvider>
    );
  }

  return (
    <CameraViewSettingsProvider settings={resolvedCameraViewSettings}>
      <View
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={[styles.page, { backgroundColor: themeColors.bg }]}
      >
        <LaboratoryDirectoryBar
          connections={connections}
          activeProfileId={activeProfileId}
          addingConnection={runtime.addingConnection}
          busy={selectionBusy || runtime.busy}
          inspectionStale={runtime.inspectionStale}
          loading={inspectionPending}
          error={directoryError}
          onSelect={(profile) => {
            void handleSelectConnection(profile);
          }}
          onCreateSimulation={dialogs.openCreate}
          onAddPhysical={handleAddPhysical}
          onCancelAddPhysical={runtime.cancelAddConnection}
        />
        {directoryError && (
          <View style={styles.errorRow} testID="laboratory-directory-error">
            <Text
              accessibilityRole="alert"
              style={{ color: themeColors.error, flex: 1 }}
            >
              {translate("laboratories.loadError")}
            </Text>
            <Button
              size="sm"
              fullWidth={false}
              variant="ghost"
              disabled={runtime.busy}
              onPress={() => void runtime.refresh()}
            >
              {translate("common.tryAgain")}
            </Button>
          </View>
        )}
        {Boolean(selectionError) && (
          <Text
            accessibilityRole="alert"
            testID="laboratory-selection-error"
            style={{ color: themeColors.error }}
          >
            {selectionError}
          </Text>
        )}
        {selectedRunning ? (
          <ConnectedLaboratory
            key={runtime.selectedProfileId ?? layoutId}
            selectedConnection={selectedConnection}
            layoutId={layoutId}
            dashboardSettings={resolvedDashboardSettings}
            runtime={runtime}
            width={width}
            authorityDenied={authorityDenied}
            onDeleteProfile={dialogs.openDelete}
          />
        ) : (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            <LaboratoryHeader
              name={viewTitle("laboratory", i18n.resolvedLanguage ?? "en")}
              description={translate(`${panel}.labServer.connectHint`)}
            />
            <RuntimeSettingsForm runtime={runtime} />
          </ScrollView>
        )}
        <LaboratoryProfileModals controller={dialogs} busy={runtime.busy} />
      </View>
    </CameraViewSettingsProvider>
  );
}

function ConnectedLaboratory({
  selectedConnection,
  fallbackTitle,
  runtime,
  width,
  layoutId,
  dashboardSettings,
  authorityDenied,
  onDeleteProfile,
}: {
  selectedConnection: SavedLaboratoryConnection | null;
  fallbackTitle?: string;
  runtime: Runtime;
  width: number;
  layoutId: string;
  dashboardSettings: OpenSDLDashboardSettings;
  authorityDenied: boolean;
  onDeleteProfile?: (profile: SavedLaboratoryConnection) => void;
}) {
  const { t: translate } = useTranslation();
  const { colors: themeColors } = useThemeColors();
  const hasPhysical = runtime.hasPhysical;
  const inventory = useLaboratoryInventory(
    translate,
    runtime.selectedProfileId ?? undefined,
    hasPhysical,
  );
  const query = inventory.world.devicesQuery;
  const [settings, setSettings] = useState(false);
  const [view, setView] = useState<ConnectedLaboratoryTab>(() =>
    hasPhysical ? "overview" : "simulation",
  );
  const resolvedView: ConnectedLaboratoryTab =
    !hasPhysical && (view === "overview" || view === "devices")
      ? "simulation"
      : view;
  if (authorityDenied || (hasPhysical && query.accessDenied))
    return (
      <Text
        accessibilityRole="alert"
        style={{ color: themeColors.textSecondary }}
      >
        {translate(`${panel}.loadError`)}
      </Text>
    );

  function openDevice(id: string) {
    inventory.setFilter("all");
    inventory.setSearch("");
    inventory.world.selectDevice(id);
    setView("devices");
  }
  function toggleSettings() {
    if (!settings && runtime.laboratory)
      void runtime.act("laboratory.profile.read");
    setSettings(!settings);
  }

  function refreshLaboratory() {
    if (hasPhysical) {
      void inventory.world.devicesQuery.refetch();
    }
    if (runtime.laboratory) void runtime.act("laboratory.profile.read");
  }
  const showingDevicesTab =
    hasPhysical && (resolvedView === "overview" || resolvedView === "devices");
  const wide = width >= 760;
  const phoneDetail =
    !wide &&
    !settings &&
    hasPhysical &&
    resolvedView === "devices" &&
    Boolean(query.data) &&
    Boolean(inventory.selected);
  const headerTitle =
    runtime.laboratory?.name?.trim() ||
    selectedConnection?.name?.trim() ||
    laboratoryTitle(runtime.laboratory?.name || fallbackTitle, translate);
  const simulationRunning = runtime.simulationStatus?.state === "running";
  const simulationStarting = runtime.simulationStatus?.state === "starting";
  const headerDescription = hasPhysical
    ? translate(`${panel}.labServer.states.running`)
    : translate(
        simulationRunning
          ? "laboratories.simulationRunning"
          : simulationStarting
            ? "laboratories.simulationStarting"
            : "laboratories.simulationStopped",
      );
  const segments: { value: ConnectedLaboratoryTab; label: string }[] =
    hasPhysical
      ? [
          {
            value: "overview",
            label: translate("laboratories.tabs.overview"),
          },
          {
            value: "devices",
            label: translate("laboratories.tabs.devices"),
          },
          {
            value: "simulation",
            label: translate("laboratories.tabs.simulation"),
          },
          {
            value: "workflow",
            label: translate("laboratories.tabs.workflow"),
          },
        ]
      : [
          {
            value: "simulation",
            label: translate("laboratories.tabs.simulation"),
          },
          {
            value: "workflow",
            label: translate("laboratories.tabs.workflow"),
          },
        ];
  return (
    <>
      {!phoneDetail && (
        <LaboratoryHeader
          name={headerTitle}
          description={headerDescription}
          connected
          onSettings={toggleSettings}
          showingSettings={settings}
          onRefresh={
            settings || !showingDevicesTab ? undefined : refreshLaboratory
          }
          refreshing={query.isFetching}
        />
      )}
      {runtime.inspectionStale && (
        <Text
          accessibilityRole="alert"
          style={{ color: themeColors.textSecondary }}
        >
          {translate(`${panel}.runtimeRefreshError`)}
        </Text>
      )}
      {!settings && showingDevicesTab && query.isError && (
        <Text
          accessibilityRole="alert"
          style={{ color: themeColors.textSecondary }}
        >
          {translate(`${panel}.${query.data ? "refreshError" : "loadError"}`)}
        </Text>
      )}
      {!phoneDetail && !settings && (
        <SegmentedControl<ConnectedLaboratoryTab>
          segments={segments}
          value={resolvedView}
          onChange={setView}
        />
      )}
      {!settings && showingDevicesTab && !query.data && query.isFetching && (
        <View style={{ padding: 32, alignItems: "center" }}>
          <ActivityIndicator
            color={themeColors.accent}
            accessibilityLabel={translate("common.loading")}
          />
        </View>
      )}
      {settings ? (
        <ScrollView
          key="settings"
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <LaboratorySettings
            runtime={runtime}
            onDeleteProfile={onDeleteProfile}
          />
        </ScrollView>
      ) : resolvedView === "simulation" ? (
        <SimulationTab
          hasPhysical={hasPhysical}
          profileId={runtime.selectedProfileId}
          hub={runtime.hub}
        />
      ) : resolvedView === "workflow" ? (
        <WorkflowTab
          embedded
          hasPhysical={hasPhysical}
          laboratoryName={headerTitle}
          simulationRunning={simulationRunning}
        />
      ) : resolvedView === "overview" ? (
        query.data ? (
          <ScrollView
            key="overview"
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            <LaboratoryDeviceOverview
              layoutId={layoutId}
              settings={dashboardSettings}
              entries={inventory.entries}
              workers={query.data.workers}
              width={width}
              onSelect={openDevice}
            />
          </ScrollView>
        ) : null
      ) : query.data ? (
        <LaboratoryInventory wide={wide} inventory={inventory} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, minHeight: 0, padding: 16, paddingBottom: 0, gap: 12 },
  scroll: { flex: 1, minHeight: 0 },
  scrollContent: { paddingBottom: 24, gap: 14 },
  errorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sharedLoading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    padding: 24,
  },
});
