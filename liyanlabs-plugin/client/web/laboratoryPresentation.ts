import type {
  LaboratoryProfile,
  OsdlDevice,
  SavedLaboratoryConnection,
  SimulationStatus,
} from "../shared/contract";

export type LaboratoryTranslate = (
  key: string,
  options?: Record<string, unknown>,
) => string;

export type LaboratoryLiveFeed =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly devices: readonly OsdlDevice[] };

export type LivePhysicalLabDevices = {
  readonly labId: string;
} & LaboratoryLiveFeed;

export function resolveLaboratoryLiveFeed(
  livePhysicalLab: LivePhysicalLabDevices | null | undefined,
  laboratoryId: string,
): LaboratoryLiveFeed | undefined {
  if (!livePhysicalLab || livePhysicalLab.labId !== laboratoryId) {
    return undefined;
  }
  return livePhysicalLab;
}

export function liveFeedDeviceCount(
  liveFeed: LaboratoryLiveFeed | undefined,
): number {
  return liveFeed?.status === "ready" ? liveFeed.devices.length : 0;
}

export interface LaboratoryCoreMeta {
  readonly isPhysical: boolean;
  readonly isPhysicalOnline: boolean;
  readonly isSimulationRunning: boolean;
  readonly isSimulationStarting: boolean;
  readonly isSimulationActive: boolean;
  readonly canDelete: boolean;
  readonly deleteDisabled: boolean;
  readonly deleteTitle: string;
  readonly kindLabel: string;
  readonly simulationStatusKey: string;
  readonly statusText: string;
}

export interface LaboratoryVisualMeta extends LaboratoryCoreMeta {
  readonly statusDotClass: string;
  readonly accentTextClass: string;
  readonly activeBarClass: string;
  readonly metaLine: string;
}

export function selectOnlinePhysicalConnection(
  connections: readonly SavedLaboratoryConnection[],
  activeProfileId: string | null,
  connectedState: string,
): SavedLaboratoryConnection | null {
  if (!activeProfileId || connectedState !== "running") return null;
  const active = connections.find((item) => item.id === activeProfileId);
  return active && active.has_physical ? active : null;
}

export function compactEndpointHost(endpoint: string): string {
  return endpoint
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
}

export function resolveConnectionTitle(
  connection: SavedLaboratoryConnection,
  translate: LaboratoryTranslate,
  liveProfile?: LaboratoryProfile | null,
): string {
  const liveName = liveProfile?.name?.trim();
  if (liveName) return liveName;
  const cachedName = connection.name?.trim();
  if (cachedName) return cachedName;
  if (connection.connection.mode === "remote") {
    const host = compactEndpointHost(connection.connection.endpoint);
    if (host) return host;
  }
  return translate("laboratories.localConnection");
}

export function resolveConnectionDescription(
  connection: SavedLaboratoryConnection,
  liveProfile?: LaboratoryProfile | null,
): string {
  return liveProfile
    ? liveProfile.description.trim()
    : connection.description?.trim() || "";
}

export function resolveConnectionIcon(
  connection: SavedLaboratoryConnection,
  liveProfile?: LaboratoryProfile | null,
): string | undefined {
  return liveProfile
    ? liveProfile.icon || undefined
    : connection.icon || undefined;
}

export function resolveLaboratoryCoreMeta({
  connection,
  isConnected = false,
  connectedState = "",
  simulationStatus = null,
  busy,
  translate,
}: {
  readonly connection: SavedLaboratoryConnection;
  readonly isConnected?: boolean;
  readonly connectedState?: string;
  readonly simulationStatus?: SimulationStatus | null;
  readonly busy: boolean;
  readonly translate: LaboratoryTranslate;
}): LaboratoryCoreMeta {
  const isPhysical = connection.has_physical;
  const isConnectedRunning = isConnected && connectedState === "running";
  const isPhysicalOnline = isPhysical && isConnectedRunning;
  const isSimulationRunning =
    isConnectedRunning && simulationStatus?.state === "running";
  const isSimulationStarting =
    isConnectedRunning && simulationStatus?.state === "starting";
  const isSimulationActive = isSimulationRunning || isSimulationStarting;
  const simulationStatusKey = isSimulationStarting
    ? "laboratories.simulationStarting"
    : isSimulationRunning
      ? "laboratories.simulationRunning"
      : "laboratories.simulationStopped";
  const canDelete = !connection.adopted;

  return {
    isPhysical,
    isPhysicalOnline,
    isSimulationRunning,
    isSimulationStarting,
    isSimulationActive,
    canDelete,
    deleteDisabled: busy || !canDelete,
    deleteTitle: connection.adopted
      ? translate("laboratories.adoptedHint")
      : translate("laboratories.deleteAction"),
    kindLabel: translate(
      isPhysical ? "laboratories.physicalBadge" : "laboratories.virtualBadge",
    ),
    simulationStatusKey,
    statusText: isPhysical
      ? translate(
          isPhysicalOnline
            ? "laboratories.physicalOnline"
            : "laboratories.physicalOffline",
        )
      : translate(simulationStatusKey),
  };
}

export function resolvePosterMeta({
  connection,
  liveDeviceCount = 0,
  translate,
}: {
  readonly connection: SavedLaboratoryConnection;
  readonly liveDeviceCount?: number;
  readonly translate: LaboratoryTranslate;
}): string {
  const host =
    connection.connection.mode === "remote"
      ? compactEndpointHost(connection.connection.endpoint)
      : translate("laboratories.localConnection");
  if (liveDeviceCount > 0) {
    return `${host} · ${translate("laboratories.instrumentCount", {
      count: liveDeviceCount,
    })}`;
  }
  return host;
}

export function resolveLaboratoryVisualMeta({
  connection,
  isConnected = false,
  connectedState = "",
  simulationStatus = null,
  liveDeviceCount = 0,
  busy,
  translate,
}: {
  readonly connection: SavedLaboratoryConnection;
  readonly isConnected?: boolean;
  readonly connectedState?: string;
  readonly simulationStatus?: SimulationStatus | null;
  readonly liveDeviceCount?: number;
  readonly busy: boolean;
  readonly translate: LaboratoryTranslate;
}): LaboratoryVisualMeta {
  const core = resolveLaboratoryCoreMeta({
    connection,
    isConnected,
    connectedState,
    simulationStatus,
    busy,
    translate,
  });
  const statusDotClass = core.isPhysical
    ? core.isPhysicalOnline
      ? "osdl:bg-emerald-400"
      : "osdl:bg-white/40"
    : core.isSimulationRunning
      ? "osdl:bg-emerald-400"
      : core.isSimulationStarting
        ? "osdl:bg-amber-400 osdl:motion-safe:animate-pulse"
        : "osdl:bg-white/40";

  return {
    ...core,
    statusDotClass,
    accentTextClass: core.isPhysical
      ? "osdl:text-emerald-300"
      : "osdl:text-indigo-300",
    activeBarClass: core.isPhysical
      ? "osdl:bg-emerald-400"
      : "osdl:bg-gradient-to-r osdl:from-indigo-400 osdl:to-cyan-300",
    metaLine: resolvePosterMeta({
      connection,
      liveDeviceCount,
      translate,
    }),
  };
}

export function posterFallbackBackdropStyle(
  hasPhysical: boolean,
  dark: boolean,
): { backgroundImage: string } {
  if (hasPhysical) {
    return {
      backgroundImage: dark
        ? "radial-gradient(110% 82% at 62% 24%, rgba(16, 185, 129, 0.22) 0%, rgba(15, 23, 30, 0.94) 52%, rgba(8, 11, 16, 1) 100%)"
        : "radial-gradient(110% 82% at 62% 24%, rgba(16, 185, 129, 0.20) 0%, rgba(28, 39, 46, 0.92) 54%, rgba(13, 18, 24, 1) 100%)",
    };
  }
  return {
    backgroundImage: dark
      ? "radial-gradient(110% 82% at 62% 24%, rgba(99, 102, 241, 0.26) 0%, rgba(16, 20, 34, 0.95) 52%, rgba(8, 10, 17, 1) 100%)"
      : "radial-gradient(110% 82% at 62% 24%, rgba(99, 102, 241, 0.22) 0%, rgba(31, 37, 54, 0.92) 54%, rgba(14, 17, 26, 1) 100%)",
  };
}
