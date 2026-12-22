import {
  pluginClientFailure,
  type PluginClientFailure,
} from "@liyanlabs/plugin-sdk";
import { replaceEqualDeep, type QueryClient } from "@tanstack/react-query";
import type {
  HubConfigSnapshot,
  LaboratoryProfile,
  RuntimeConnection,
  RuntimeStatus,
  SavedLaboratoryConnection,
} from "../contract";
import { laboratoryHttpStatus } from "../core/laboratoryAuthority";

export type { RuntimeConnection };

export function runtimeInspectQueryKey(identity: string) {
  return ["opensdl", "runtime-inspect", identity] as const;
}

export interface RuntimeConfig {
  connection: RuntimeConnection;
  instance: string;
  asset_reference?: string | null;
  registry_path: string;
  espnow_gateway_ports: string[];
  config_path: string | null;
}

export const defaultRuntimeConfig: RuntimeConfig = {
  connection: { mode: "local" },
  instance: "liyanlabs-desktop",
  registry_path: "",
  espnow_gateway_ports: [],
  config_path: null,
};

export type SavedConnection = SavedLaboratoryConnection;

export interface RuntimeInspection {
  connections?: SavedLaboratoryConnection[];
  selected_profile_id?: string | null;
  config?: RuntimeConfig | null;
  status: RuntimeStatus;
  hub?: HubConfigSnapshot | null;
}

export interface CommittedRuntimeState {
  inspected: boolean;
  savedConfig: RuntimeConfig | null;
  connections: SavedLaboratoryConnection[];
  selectedProfileId: string | null;
  hub: HubConfigSnapshot | null;
  status: RuntimeStatus;
  runtimeFailure: PluginClientFailure | undefined;
  inspectionStale: boolean;
}

export const EMPTY_CONNECTIONS: SavedLaboratoryConnection[] = [];

export const CLEARED_CONNECTIONS_PATCH: Pick<
  CommittedRuntimeState,
  "connections" | "selectedProfileId" | "hub"
> = {
  connections: EMPTY_CONNECTIONS,
  selectedProfileId: null,
  hub: null,
};

export const INITIAL_COMMITTED_STATE: CommittedRuntimeState = {
  inspected: false,
  savedConfig: null,
  connections: EMPTY_CONNECTIONS,
  selectedProfileId: null,
  hub: null,
  status: { state: "", last_error: null },
  runtimeFailure: undefined,
  inspectionStale: false,
};

export function syncRuntimeInspectCache<Snapshot>(
  queryClient: QueryClient | undefined,
  identity: string,
  incoming: Snapshot,
): void {
  if (!queryClient) return;
  const queryKey = runtimeInspectQueryKey(identity);
  const previous = queryClient.getQueryData<Snapshot>(queryKey);
  const next = replaceEqualDeep(previous, incoming);
  if (next !== previous) {
    queryClient.setQueryData(queryKey, next);
  }
}

export function isTransientInspectionFailure(
  error: unknown,
  failure: PluginClientFailure,
): boolean {
  const status = laboratoryHttpStatus(error);
  if (
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  ) {
    return false;
  }
  return [
    "plugin_client_unavailable",
    "service_unreachable",
    "transport_unavailable",
    "device_offline",
  ].includes(failure.message);
}

export function runtimeStatusFailure(
  status: RuntimeStatus,
): PluginClientFailure | undefined {
  return status.last_error
    ? pluginClientFailure("runtime", { failure: status.last_error })
    : undefined;
}

export interface InspectionTransition {
  readonly patch: Partial<CommittedRuntimeState>;
  readonly nextSavedConfig: RuntimeConfig | null;
  readonly configChanged: boolean;
  readonly shouldRefreshDevices: boolean;
  readonly profileChanged: boolean;
  readonly statusFailure: PluginClientFailure | undefined;
}

export function buildInspectionTransition(
  previous: CommittedRuntimeState,
  incoming: RuntimeInspection,
  options: {
    readonly syncHub: boolean;
    readonly forceConfig: boolean;
    readonly preserveRunningOnUnreachable: boolean;
    readonly sharedMode: boolean;
  },
): InspectionTransition {
  const nextConnections = incoming.connections ?? EMPTY_CONNECTIONS;
  const selected = incoming.selected_profile_id ?? null;
  const previousSelected = previous.selectedProfileId;
  const nextSavedConfig = options.sharedMode
    ? incoming.config
      ? replaceEqualDeep(previous.savedConfig, incoming.config)
      : null
    : replaceEqualDeep(
        previous.savedConfig,
        incoming.config ?? defaultRuntimeConfig,
      );
  const configChanged = nextSavedConfig !== previous.savedConfig;
  const patch: Partial<CommittedRuntimeState> = {
    inspected: true,
    connections: nextConnections,
    selectedProfileId: selected,
  };
  if (options.syncHub) {
    patch.hub = incoming.hub ?? null;
  }
  if (configChanged || options.forceConfig) {
    patch.savedConfig = nextSavedConfig;
  }
  const incomingStatus = incoming.status ?? {
    state: "unavailable",
    last_error: null,
  };
  const incomingError = incomingStatus.last_error;
  let statusFailure: PluginClientFailure | undefined;
  if (
    options.preserveRunningOnUnreachable &&
    !configChanged &&
    previous.status.state === "running" &&
    incomingStatus.state === "unavailable" &&
    incomingError?.reason === "service_unreachable"
  ) {
    statusFailure = pluginClientFailure("runtime", { failure: incomingError });
    patch.inspectionStale = true;
    patch.runtimeFailure = statusFailure;
  } else {
    statusFailure = runtimeStatusFailure(incomingStatus);
    patch.inspectionStale = false;
    patch.status = incomingStatus;
    patch.runtimeFailure = statusFailure;
  }
  const profileChanged = previousSelected !== selected;
  return {
    patch,
    nextSavedConfig,
    configChanged,
    shouldRefreshDevices: profileChanged && Boolean(previousSelected),
    profileChanged,
    statusFailure,
  };
}

export function normalizeRuntimeConfigForSave(
  config: RuntimeConfig,
): RuntimeConfig {
  return {
    ...config,
    connection:
      config.connection.mode === "remote"
        ? {
            ...config.connection,
            endpoint: config.connection.endpoint.trim(),
          }
        : config.connection,
    asset_reference: null,
    config_path: config.config_path?.trim() || null,
    espnow_gateway_ports: config.espnow_gateway_ports
      .map((port) => port.trim())
      .filter(Boolean),
  };
}

export function canConfigureRuntimeAccess(access: {
  readonly canConfigureRuntime: boolean;
}): boolean {
  return access.canConfigureRuntime;
}

export function assertCanConfigureRuntime(access: {
  readonly canConfigureRuntime: boolean;
}): void {
  if (!canConfigureRuntimeAccess(access)) {
    throw new Error("Runtime configuration is only available to the owner");
  }
}

export function canExecuteRuntimeAction(params: {
  readonly operation:
    | "runtime.connect"
    | "runtime.pair"
    | "runtime.stop"
    | "laboratory.profile.read"
    | "laboratory.profile.update";
  readonly access: {
    readonly canConfigureRuntime: boolean;
    readonly canManage: boolean;
  };
  readonly state: string;
  readonly laboratory: LaboratoryProfile | null | undefined;
}): boolean {
  const isProfile =
    params.operation === "laboratory.profile.read" ||
    params.operation === "laboratory.profile.update";
  if (!isProfile) {
    return canConfigureRuntimeAccess(params.access);
  }
  if (params.state !== "running" || !params.laboratory) {
    return false;
  }
  if (params.operation === "laboratory.profile.update") {
    return params.laboratory.writable === true && params.access.canManage;
  }
  return true;
}

export function canRepairRuntimeConnection({
  inspectionStale,
  state,
  config,
  savedConfig,
  runtimeFailure,
  feedback,
}: {
  readonly inspectionStale: boolean;
  readonly state: string;
  readonly config: RuntimeConfig | null;
  readonly savedConfig: RuntimeConfig | null;
  readonly runtimeFailure: PluginClientFailure | undefined;
  readonly feedback: {
    readonly operation: string;
    readonly state: "loading" | "success" | "error";
  } | null;
}): boolean {
  const connection = config?.connection;
  const savedConnection = savedConfig?.connection;
  const reason = runtimeFailure?.failure?.reason;
  return (
    !inspectionStale &&
    state !== "running" &&
    connection?.mode === "remote" &&
    connection.auth === "public_key" &&
    savedConnection?.mode === "remote" &&
    savedConnection.auth === "public_key" &&
    connection.endpoint.trim() === savedConnection.endpoint &&
    (reason === "grant_revoked" ||
      reason === "grant_expired" ||
      reason === "grant_inactive" ||
      reason === "identity_changed" ||
      (feedback?.operation === "runtime.pair" && feedback.state !== "success"))
  );
}
