import {
  PluginFailureError,
  pluginClientFailure,
  type PluginClientFailure,
} from "@liyanlabs/plugin-sdk";
import { QueryClientContext, replaceEqualDeep } from "@tanstack/react-query";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  callOpenSDLAction,
  callOpenSDLOperation,
  callOpenSDLTool,
} from "../core/opensdlClient";
import { refreshDevices, useOpenSDL, type OpenSDLContext } from "../runtime";
import { isOperationCancelled } from "../cancellation";
import { setActiveHubOrigin } from "../service/hubService";
import { persistHubOrigin } from "./useHubConfig";
import { laboratoryAccessDenied } from "../core/laboratoryAuthority";
import { useSurfaceVisible } from "../core/viewActive";
import { useOpenSDLAccess } from "./useOpenSDLAccess";
import type {
  CreateLaboratoryProfileInput,
  HubConfigSnapshot,
  LabCapabilities,
  LaboratoryProfile,
  RuntimeStatus,
  SavedLaboratoryConnection,
  SimulationStatus,
} from "../contract";
import { compactPayload } from "./compactPayload";
import { simulationRootQueryKey } from "./simulationQueryKeys";
import { scenesRootQueryKey } from "./useScenes";
import {
  CLEARED_CONNECTIONS_PATCH,
  INITIAL_COMMITTED_STATE,
  assertCanConfigureRuntime,
  buildInspectionTransition,
  canConfigureRuntimeAccess,
  canExecuteRuntimeAction,
  canRepairRuntimeConnection,
  defaultRuntimeConfig,
  isTransientInspectionFailure,
  normalizeRuntimeConfigForSave,
  runtimeInspectQueryKey,
  runtimeStatusFailure,
  syncRuntimeInspectCache,
  type CommittedRuntimeState,
  type RuntimeConfig,
  type RuntimeConnection,
  type RuntimeInspection,
  type SavedConnection,
} from "./runtimeSettingsState";
export type { HubConfig } from "./useHubConfig";
export {
  defaultRuntimeConfig,
  runtimeInspectQueryKey,
  syncRuntimeInspectCache,
  type RuntimeConfig,
  type RuntimeConnection,
  type RuntimeInspection,
  type SavedConnection,
};

const RUNTIME_POLL_INTERVAL_MS = 3000;

export type ConnectionSelectionResult = "connected" | "cancelled" | "failed";

type RuntimeAction =
  | [
      operation:
        | "runtime.connect"
        | "runtime.pair"
        | "runtime.stop"
        | "laboratory.profile.read",
      args?: object,
    ]
  | [
      operation: "laboratory.profile.update",
      args: Pick<
        LaboratoryProfile,
        "name" | "description" | "icon" | "revision"
      >,
    ];
interface RuntimeScope {
  context: OpenSDLContext;
  signal: AbortSignal;
  inFlight: boolean;
  inspectController: AbortController | null;
  inspectPromise: Promise<void> | null;
  hubInFlight: boolean;
  actionRevision: number;
  hubActionRevision: number;
}

type ScopedRuntimeMutationResult<TResult> =
  | { readonly kind: "busy" }
  | { readonly kind: "ok"; readonly result: TResult }
  | { readonly kind: "status_error"; readonly failure: PluginClientFailure }
  | { readonly kind: "cancelled"; readonly error?: unknown }
  | { readonly kind: "error"; readonly error: unknown };

export function useRuntimeSettings() {
  const surfaceVisible = useSurfaceVisible();
  const access = useOpenSDLAccess();
  const sharedOffline = access.isShared && access.deviceOnline === false;
  const sharedOfflineRef = useRef(sharedOffline);
  sharedOfflineRef.current = sharedOffline;
  const remoteDrafts = useRef({ account: "", public_key: "" });
  const scope = useRef<RuntimeScope | null>(null);
  const committedRef = useRef<CommittedRuntimeState>(INITIAL_COMMITTED_STATE);
  const queryClient = useContext(QueryClientContext);
  const context = useOpenSDL(),
    [config, setConfig] = useState<RuntimeConfig | null>(null),
    [committed, setCommitted] = useState<CommittedRuntimeState>(
      INITIAL_COMMITTED_STATE,
    ),
    [addingConnection, setAddingConnection] = useState(false),
    [hubBusy, setHubBusy] = useState(false),
    [hubFailure, setHubFailure] = useState<PluginClientFailure>(),
    [hubActionState, setHubActionState] = useState<
      "idle" | "loading" | "success" | "error"
    >("idle"),
    [busy, setBusy] = useState(false),
    [actionFailure, setActionFailure] = useState<PluginClientFailure>();
  const {
    inspected,
    savedConfig,
    connections,
    selectedProfileId,
    hub,
    status,
    runtimeFailure,
    inspectionStale,
  } = committed;
  const { state, laboratory, authorization } = status;
  const [feedback, setFeedback] = useState<{
    operation: string;
    state: "loading" | "success" | "error";
  } | null>(null);
  const updateCommitted = useCallback(
    (patch: Partial<CommittedRuntimeState>) => {
      const previous = committedRef.current;
      const next = replaceEqualDeep(previous, { ...previous, ...patch });
      if (next === previous) return previous;
      committedRef.current = next;
      setCommitted(next);
      return next;
    },
    [],
  );
  const commitStatus = useCallback(
    (next: RuntimeStatus) => {
      const failure = runtimeStatusFailure(next);
      updateCommitted({
        inspectionStale: false,
        status: next,
        runtimeFailure: failure,
        ...(next.state !== "running" ? { hub: null } : {}),
      });
      return failure;
    },
    [updateCommitted],
  );
  const invalidateRuntimeScopedQueries = useCallback(
    (identity: string) => {
      if (!queryClient) return;
      void queryClient
        .invalidateQueries({ queryKey: scenesRootQueryKey(identity) })
        .catch(() => {});
      void queryClient
        .invalidateQueries({ queryKey: simulationRootQueryKey(identity) })
        .catch(() => {});
    },
    [queryClient],
  );
  const commitInspection = useCallback(
    (
      runtimeScope: RuntimeScope,
      incoming: RuntimeInspection,
      options: {
        readonly syncHub: boolean;
        readonly forceConfig: boolean;
        readonly preserveRunningOnUnreachable: boolean;
        readonly forceInvalidate?: boolean;
        readonly forceRefreshDevices?: boolean;
      },
    ) => {
      syncRuntimeInspectCache(
        queryClient,
        runtimeScope.context.identity,
        incoming,
      );
      const transition = buildInspectionTransition(
        committedRef.current,
        incoming,
        {
          ...options,
          sharedMode: access.isShared,
        },
      );
      if (options.syncHub && incoming.hub?.origin) {
        setActiveHubOrigin(incoming.hub.origin);
      }
      updateCommitted(transition.patch);
      if (transition.shouldRefreshDevices || options.forceRefreshDevices) {
        refreshDevices(runtimeScope.context);
      }
      if (transition.profileChanged || options.forceInvalidate) {
        invalidateRuntimeScopedQueries(runtimeScope.context.identity);
      }
      if (transition.configChanged || options.forceConfig) {
        setConfig((previous) =>
          replaceEqualDeep(previous, transition.nextSavedConfig),
        );
        if (transition.nextSavedConfig?.connection.mode === "remote") {
          remoteDrafts.current[transition.nextSavedConfig.connection.auth] =
            transition.nextSavedConfig.connection.endpoint;
        }
      }
      return {
        statusFailure: transition.statusFailure,
        profileChanged: transition.profileChanged,
      };
    },
    [
      access.isShared,
      invalidateRuntimeScopedQueries,
      queryClient,
      updateCommitted,
    ],
  );
  const refreshInspection = useCallback(
    async (runtimeScope: RuntimeScope) => {
      if (sharedOfflineRef.current) return;
      if (runtimeScope.inspectPromise) {
        await runtimeScope.inspectPromise;
        return;
      }
      if (runtimeScope.inFlight) return;
      const revision = runtimeScope.actionRevision;
      const hubRevision = runtimeScope.hubActionRevision;
      const { signal } = runtimeScope;
      if (signal.aborted) return;
      const inspectController = new AbortController();
      const onScopeAbort = () => inspectController.abort();
      signal.addEventListener("abort", onScopeAbort, { once: true });
      runtimeScope.inspectController = inspectController;
      const task = (async () => {
        try {
          const incoming = await callOpenSDLTool<RuntimeInspection>(
            runtimeScope.context,
            "runtime.inspect",
            {},
            { signal: inspectController.signal },
          );
          if (
            signal.aborted ||
            inspectController.signal.aborted ||
            sharedOfflineRef.current ||
            revision !== runtimeScope.actionRevision
          ) {
            return;
          }
          commitInspection(runtimeScope, incoming, {
            syncHub: hubRevision === runtimeScope.hubActionRevision,
            forceConfig: false,
            preserveRunningOnUnreachable: true,
          });
        } catch (error) {
          const installDenied = laboratoryAccessDenied(error);
          if (
            !signal.aborted &&
            !inspectController.signal.aborted &&
            !sharedOfflineRef.current &&
            (installDenied || revision === runtimeScope.actionRevision)
          ) {
            const failure = pluginClientFailure("runtime", error);
            if (installDenied) {
              setAddingConnection(false);
            }
            if (
              (committedRef.current.savedConfig ||
                (access.isShared && committedRef.current.inspected)) &&
              !installDenied &&
              isTransientInspectionFailure(error, failure)
            ) {
              updateCommitted({
                inspected: true,
                inspectionStale: true,
                runtimeFailure: failure,
              });
            } else {
              runtimeScope.actionRevision++;
              setFeedback(null);
              updateCommitted({
                ...(installDenied ? CLEARED_CONNECTIONS_PATCH : {}),
                inspected: true,
                inspectionStale: false,
                status: { state: "unavailable", last_error: null },
                runtimeFailure: failure,
              });
            }
            if (!access.isShared) {
              setConfig((current) => current ?? defaultRuntimeConfig);
            }
          }
        } finally {
          signal.removeEventListener("abort", onScopeAbort);
          if (runtimeScope.inspectController === inspectController) {
            runtimeScope.inspectController = null;
          }
        }
      })();
      runtimeScope.inspectPromise = task;
      await task.finally(() => {
        if (runtimeScope.inspectPromise === task) {
          runtimeScope.inspectPromise = null;
        }
      });
    },
    [access.isShared, commitInspection, updateCommitted],
  );
  const refreshInspectionRef = useRef(refreshInspection);
  useEffect(() => {
    refreshInspectionRef.current = refreshInspection;
  }, [refreshInspection]);
  useEffect(() => {
    const controller = new AbortController();
    const runtimeScope: RuntimeScope = {
      context,
      signal: controller.signal,
      inFlight: false,
      inspectController: null,
      inspectPromise: null,
      hubInFlight: false,
      actionRevision: 0,
      hubActionRevision: 0,
    };
    scope.current = runtimeScope;
    committedRef.current = INITIAL_COMMITTED_STATE;
    remoteDrafts.current = { account: "", public_key: "" };
    setConfig(null);
    setCommitted(INITIAL_COMMITTED_STATE);
    setAddingConnection(false);
    setHubBusy(false);
    setHubFailure(undefined);
    setHubActionState("idle");
    setBusy(false);
    setActionFailure(undefined);
    setFeedback(null);
    return () => {
      controller.abort();
      scope.current = null;
    };
  }, [context]);
  useEffect(() => {
    if (!sharedOffline) return;
    const runtimeScope = scope.current;
    if (runtimeScope && runtimeScope.context === context) {
      runtimeScope.actionRevision += 1;
      runtimeScope.inspectController?.abort();
      runtimeScope.inspectController = null;
      runtimeScope.inspectPromise = null;
    }
    committedRef.current = INITIAL_COMMITTED_STATE;
    setCommitted(INITIAL_COMMITTED_STATE);
    setActionFailure(undefined);
    setFeedback(null);
    queryClient?.removeQueries({
      queryKey: runtimeInspectQueryKey(context.identity),
      exact: true,
    });
  }, [context, queryClient, sharedOffline]);
  useEffect(() => {
    if (!surfaceVisible || sharedOffline) return;
    const runtimeScope = scope.current;
    if (!runtimeScope || runtimeScope.context !== context) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      try {
        await refreshInspectionRef.current(runtimeScope);
      } finally {
        if (active && !runtimeScope.signal.aborted) {
          timer = setTimeout(() => {
            timer = undefined;
            void run();
          }, RUNTIME_POLL_INTERVAL_MS);
        }
      }
    };
    void run();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [access.role, context, sharedOffline, surfaceVisible]);
  const updateHubOrigin = useCallback(
    async (origin: string | null): Promise<HubConfigSnapshot | null> => {
      if (!canConfigureRuntimeAccess(access)) {
        return null;
      }
      const runtimeScope = scope.current;
      if (
        !runtimeScope ||
        runtimeScope.context !== context ||
        runtimeScope.hubInFlight
      ) {
        return null;
      }
      runtimeScope.hubInFlight = true;
      const hubRevision = ++runtimeScope.hubActionRevision;
      const { signal } = runtimeScope;
      const isCurrent = () =>
        !signal.aborted && hubRevision === runtimeScope.hubActionRevision;
      setHubBusy(true);
      setHubFailure(undefined);
      setHubActionState("loading");
      try {
        const updated = await persistHubOrigin(
          context,
          queryClient,
          origin,
          signal,
        );
        if (!isCurrent()) return null;
        updateCommitted({ hub: updated });
        setActiveHubOrigin(updated.origin);
        setHubActionState("success");
        return updated;
      } catch (error) {
        if (isCurrent()) {
          if (isOperationCancelled(error)) {
            setHubActionState("idle");
          } else {
            setHubFailure(pluginClientFailure("runtime", error));
            setHubActionState("error");
          }
        }
        return null;
      } finally {
        runtimeScope.hubInFlight = false;
        if (!signal.aborted) setHubBusy(false);
      }
    },
    [access, context, queryClient, updateCommitted],
  );
  const runScopedRuntimeMutation = useCallback(
    async <TResult>(
      operation: string,
      execute: (
        runtimeScope: RuntimeScope,
        signal: AbortSignal,
        isCurrent: () => boolean,
      ) => Promise<{
        readonly result: TResult;
        readonly statusFailure?: PluginClientFailure;
      }>,
    ): Promise<ScopedRuntimeMutationResult<TResult>> => {
      const runtimeScope = scope.current;
      if (
        !runtimeScope ||
        runtimeScope.context !== context ||
        runtimeScope.inFlight
      ) {
        return { kind: "busy" };
      }
      runtimeScope.inFlight = true;
      const revision = ++runtimeScope.actionRevision;
      const { signal } = runtimeScope;
      const isCurrent = () =>
        !signal.aborted && revision === runtimeScope.actionRevision;
      setBusy(true);
      setActionFailure(undefined);
      setFeedback({ operation, state: "loading" });
      try {
        const outcome = await execute(runtimeScope, signal, isCurrent);
        if (!isCurrent()) {
          return { kind: "cancelled" };
        }
        setActionFailure(outcome.statusFailure);
        if (outcome.statusFailure) {
          setFeedback({ operation, state: "error" });
          return { kind: "status_error", failure: outcome.statusFailure };
        }
        setFeedback({ operation, state: "success" });
        return { kind: "ok", result: outcome.result };
      } catch (error) {
        if (isCurrent()) {
          if (isOperationCancelled(error)) {
            setFeedback(null);
            return { kind: "cancelled", error };
          }
          const failure = pluginClientFailure("runtime", error);
          if (laboratoryAccessDenied(error)) {
            setAddingConnection(false);
            updateCommitted({
              ...CLEARED_CONNECTIONS_PATCH,
              inspectionStale: false,
              status: { state: "unavailable", last_error: null },
              runtimeFailure: failure,
            });
          }
          setActionFailure(failure);
          setFeedback({ operation, state: "error" });
          return { kind: "error", error };
        }
        return { kind: "cancelled", error };
      } finally {
        runtimeScope.inFlight = false;
        if (!signal.aborted) setBusy(false);
      }
    },
    [context, updateCommitted],
  );
  const runRuntimeAction = useCallback(
    async (
      ...[operation, args = {}]: RuntimeAction
    ): Promise<ConnectionSelectionResult> => {
      if (
        !canExecuteRuntimeAction({
          operation,
          access,
          state,
          laboratory,
        })
      )
        return "failed";
      const outcome = await runScopedRuntimeMutation<unknown>(
        operation,
        async (runtimeScope, signal, isCurrent) => {
          if (operation === "runtime.connect" || operation === "runtime.pair") {
            const result = await callOpenSDLAction<RuntimeInspection>(
              context,
              operation,
              args,
              { signal },
            );
            if (!isCurrent()) {
              return { result };
            }
            const committedInspection = commitInspection(runtimeScope, result, {
              syncHub: true,
              forceConfig: true,
              preserveRunningOnUnreachable: false,
              forceInvalidate: true,
            });
            setAddingConnection(false);
            return {
              result,
              statusFailure: committedInspection.statusFailure,
            };
          }
          if (operation === "runtime.stop") {
            const stopped = await callOpenSDLAction<RuntimeStatus>(
              context,
              operation,
              selectedProfileId ? { profile_id: selectedProfileId } : args,
              { signal },
            );
            if (!isCurrent()) {
              return { result: stopped };
            }
            const statusFailure = commitStatus(stopped);
            invalidateRuntimeScopedQueries(context.identity);
            return { result: stopped, statusFailure };
          }
          const profile = await callOpenSDLOperation<LaboratoryProfile>(
            context,
            operation,
            args,
            { signal },
          );
          if (isCurrent()) {
            const currentCommitted = committedRef.current;
            const activeProfileId = currentCommitted.selectedProfileId;
            const nextConnections = activeProfileId
              ? currentCommitted.connections.map((entry) =>
                  entry.id === activeProfileId
                    ? {
                        ...entry,
                        name: profile.name.trim() || null,
                        description: profile.description.trim() || null,
                        icon: profile.icon || null,
                      }
                    : entry,
                )
              : currentCommitted.connections;
            updateCommitted({
              connections: nextConnections,
              status: { ...currentCommitted.status, laboratory: profile },
            });
          }
          return { result: profile };
        },
      );
      if (outcome.kind === "ok") {
        return "connected";
      }
      if (outcome.kind === "busy" || outcome.kind === "cancelled") {
        return "cancelled";
      }
      return "failed";
    },
    [
      access,
      commitInspection,
      commitStatus,
      context,
      invalidateRuntimeScopedQueries,
      laboratory,
      runScopedRuntimeMutation,
      selectedProfileId,
      state,
      updateCommitted,
    ],
  );
  const runProfileMutation = useCallback(
    async (
      operation: "runtime.profile.create" | "runtime.profile.delete",
      payload: object,
    ): Promise<RuntimeInspection> => {
      assertCanConfigureRuntime(access);
      const outcome = await runScopedRuntimeMutation<RuntimeInspection>(
        operation,
        async (runtimeScope, signal, isCurrent) => {
          const result = await callOpenSDLAction<RuntimeInspection>(
            context,
            operation,
            payload,
            { signal },
          );
          if (!isCurrent()) {
            return { result };
          }
          const committedInspection = commitInspection(runtimeScope, result, {
            syncHub: true,
            forceConfig: true,
            preserveRunningOnUnreachable: false,
            forceInvalidate: true,
            forceRefreshDevices: true,
          });
          if (operation === "runtime.profile.create") {
            setAddingConnection(false);
          }
          return {
            result,
            statusFailure: committedInspection.statusFailure,
          };
        },
      );
      if (outcome.kind === "busy") {
        throw new Error("Runtime operation already running");
      }
      if (outcome.kind === "ok") {
        return outcome.result;
      }
      if (outcome.kind === "status_error") {
        throw outcome.failure.failure
          ? new PluginFailureError(outcome.failure.failure)
          : new Error(outcome.failure.message);
      }
      if (outcome.kind === "cancelled") {
        throw outcome.error ?? new DOMException("Aborted", "AbortError");
      }
      throw outcome.error;
    },
    [
      access,
      commitInspection,
      context,
      runScopedRuntimeMutation,
    ],
  );
  const createProfile = useCallback(
    (input: CreateLaboratoryProfileInput) =>
      runProfileMutation("runtime.profile.create", compactPayload(input)),
    [runProfileMutation],
  );
  const deleteProfile = useCallback(
    (profileId: string) =>
      runProfileMutation("runtime.profile.delete", { profile_id: profileId }),
    [runProfileMutation],
  );
  const act = useCallback(
    async (...action: RuntimeAction): Promise<boolean> =>
      (await runRuntimeAction(...action)) === "connected",
    [runRuntimeAction],
  );
  const refresh = useCallback(async (): Promise<void> => {
    if (sharedOfflineRef.current) return;
    const runtimeScope = scope.current;
    if (!runtimeScope) return;
    await refreshInspection(runtimeScope);
  }, [refreshInspection]);
  const editConfig = useCallback((value: RuntimeConfig) => {
    setConfig(value);
    if (value.connection.mode === "remote")
      remoteDrafts.current[value.connection.auth] = value.connection.endpoint;
    setFeedback(null);
  }, []);
  const actionState = useCallback(
    (operation: string): "idle" | "loading" | "success" | "error" =>
      feedback?.operation === operation ? feedback.state : "idle",
    [feedback],
  );
  const setMode = useCallback(
    (mode: string) => {
      if (
        !config ||
        (mode !== "local" && mode !== "account" && mode !== "public_key")
      )
        return;
      editConfig({
        ...config,
        registry_path: "",
        config_path: null,
        asset_reference: null,
        espnow_gateway_ports: [],
        connection:
          mode === "local"
            ? { mode: "local" }
            : {
                mode: "remote",
                auth: mode,
                endpoint: remoteDrafts.current[mode],
              },
      });
    },
    [config, editConfig],
  );
  const save = useCallback(
    async (
      operation: "runtime.connect" | "runtime.pair" = "runtime.connect",
    ) => {
      if (!canConfigureRuntimeAccess(access) || !config) return;
      await act(operation, normalizeRuntimeConfigForSave(config));
    },
    [access, act, config],
  );
  const beginAddConnection = useCallback(() => {
    if (!canConfigureRuntimeAccess(access) || busy || inspectionStale) return;
    remoteDrafts.current = { account: "", public_key: "" };
    setActionFailure(undefined);
    editConfig(defaultRuntimeConfig);
    setAddingConnection(true);
  }, [access, busy, editConfig, inspectionStale]);
  const cancelAddConnection = useCallback(() => {
    if (busy) return;
    if (savedConfig) {
      setConfig((previous) => replaceEqualDeep(previous, savedConfig));
      if (savedConfig.connection.mode === "remote") {
        remoteDrafts.current[savedConfig.connection.auth] =
          savedConfig.connection.endpoint;
      }
    }
    setActionFailure(undefined);
    setFeedback(null);
    setAddingConnection(false);
  }, [busy, savedConfig]);
  const selectConnection = useCallback(
    (profile: SavedLaboratoryConnection): Promise<ConnectionSelectionResult> => {
      if (!canConfigureRuntimeAccess(access)) {
        return Promise.resolve("failed");
      }
      return runRuntimeAction("runtime.connect", {
        profile_id: profile.id,
        connection: profile.connection,
      });
    },
    [access, runRuntimeAction],
  );
  const connection = config?.connection;
  const selectedConnection = useMemo(
    () =>
      selectedProfileId
        ? (connections.find((item) => item.id === selectedProfileId) ?? null)
        : null,
    [connections, selectedProfileId],
  );
  const capabilities: LabCapabilities | null = status.capabilities ?? null;
  const hasPhysical = capabilities
    ? capabilities.has_physical
    : access.isShared
      ? false
      : (selectedConnection?.has_physical ??
        !(connection?.mode === "local" && connection.simulation_only === true));
  const hasSimulation = capabilities ? capabilities.has_simulation : true;
  const simulationStatus: SimulationStatus | null = status.simulation ?? null;
  const failure = actionFailure ?? runtimeFailure;
  const canRepair =
    canConfigureRuntimeAccess(access) &&
    canRepairRuntimeConnection({
      inspectionStale,
      state,
      config,
      savedConfig,
      runtimeFailure,
      feedback,
    });
  const connecting =
    feedback?.state === "loading" &&
    (feedback.operation === "runtime.connect" ||
      feedback.operation === "runtime.pair");
  const dirty = replaceEqualDeep(savedConfig, config) !== savedConfig;
  const remote = connection?.mode === "remote";
  const attached =
    !addingConnection && ["running", "starting", "unavailable"].includes(state);
  const resolvedCanRepair = !addingConnection && canRepair;
  const resolvedState = addingConnection ? "" : connecting ? "starting" : state;
  const resolvedAuthorization = authorization ?? null;
  const hubError = hubFailure?.message ?? "";
  const error = failure?.message ?? "";
  return useMemo(
    () => ({
      inspected,
      config,
      hub,
      hubBusy,
      hubFailure,
      hubError,
      hubActionState,
      updateHubOrigin,
      connections,
      selectedProfileId,
      selectedConnection,
      addingConnection,
      beginAddConnection,
      cancelAddConnection,
      selectConnection,
      createProfile,
      deleteProfile,
      dirty,
      setConfig: editConfig,
      setMode,
      remote,
      attached,
      canRepair: resolvedCanRepair,
      state: resolvedState,
      authorization: resolvedAuthorization,
      laboratory,
      capabilities,
      hasPhysical,
      hasSimulation,
      simulationStatus,
      inspectionStale,
      busy,
      actionFailure,
      runtimeFailure,
      failure,
      error,
      act,
      save,
      refresh,
      actionState,
    }),
    [
      inspected,
      config,
      hub,
      hubBusy,
      hubFailure,
      hubError,
      hubActionState,
      updateHubOrigin,
      connections,
      selectedProfileId,
      selectedConnection,
      addingConnection,
      beginAddConnection,
      cancelAddConnection,
      selectConnection,
      createProfile,
      deleteProfile,
      dirty,
      editConfig,
      setMode,
      remote,
      attached,
      resolvedCanRepair,
      resolvedState,
      resolvedAuthorization,
      laboratory,
      capabilities,
      hasPhysical,
      hasSimulation,
      simulationStatus,
      inspectionStale,
      busy,
      actionFailure,
      runtimeFailure,
      failure,
      error,
      act,
      save,
      refresh,
      actionState,
    ],
  );
}
