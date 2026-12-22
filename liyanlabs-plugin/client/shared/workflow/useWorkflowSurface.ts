import { useCallback, useContext, useEffect, useState } from "react";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import type { CapsuleExtensionProps } from "@liyanlabs/plugin-sdk";
import { callOpenSDLTool } from "../core/opensdlClient";
import {
  resolveSharedLaboratoryViewState,
  type SharedLaboratoryViewState,
} from "../core/sharedLaboratoryState";
import { useSurfaceActive, useSurfaceVisible } from "../core/viewActive";
import {
  runtimeInspectQueryKey,
  type RuntimeInspection,
} from "../hooks/runtimeSettingsState";
import { useOpenSDLAccess } from "../hooks/useOpenSDLAccess";
import { useOpenSDL } from "../runtime";
import type { Target } from "./contract";
import {
  resolveWorkflowExecutionTarget,
  type WorkflowExecutionTarget,
} from "./executionTarget";
import {
  useWorkflow,
  type WorkflowController,
  type WorkflowSource,
} from "./useWorkflow";

export interface EmbeddedWorkflowTabProps {
  readonly embedded: true;
  readonly hasPhysical: boolean;
  readonly laboratoryName?: string | null;
  readonly simulationRunning?: boolean;
}

export type WorkflowTabProps = CapsuleExtensionProps | EmbeddedWorkflowTabProps;

export function isEmbeddedWorkflowProps(
  props: WorkflowTabProps,
): props is EmbeddedWorkflowTabProps {
  return "embedded" in props && props.embedded === true;
}

export interface WorkflowSurfaceState {
  readonly embedded: boolean;
  readonly hasPhysical: boolean;
  readonly canSwitchTarget: boolean;
  readonly executionTarget: WorkflowExecutionTarget;
  readonly controller: WorkflowController;
  readonly setTarget: (target: Target) => void;
  readonly sharedViewState: SharedLaboratoryViewState | null;
  readonly sharedBusy: boolean;
  readonly refreshSharedSurface: () => void;
}

export function useWorkflowSurface(
  props: WorkflowTabProps,
): WorkflowSurfaceState {
  const embedded = isEmbeddedWorkflowProps(props);
  const surfaceActive = useSurfaceActive();
  const surfaceVisible = useSurfaceVisible();
  const context = useOpenSDL();
  const access = useOpenSDLAccess();
  const queryClient = useContext(QueryClientContext);
  const sharedOffline = access.isShared && access.deviceOnline === false;
  const inspectEnabled = !embedded && surfaceVisible && !sharedOffline;
  const [preferredTarget, setPreferredTarget] = useState<Target>("laboratory");
  useEffect(() => {
    if (!embedded && sharedOffline && queryClient) {
      void queryClient.cancelQueries({
        queryKey: runtimeInspectQueryKey(context.identity),
        exact: true,
      });
      queryClient.removeQueries({
        queryKey: runtimeInspectQueryKey(context.identity),
        exact: true,
      });
    }
  }, [context.identity, embedded, queryClient, sharedOffline]);
  const inspectQuery = useQuery<RuntimeInspection>({
    queryKey: runtimeInspectQueryKey(context.identity),
    enabled: inspectEnabled,
    queryFn: ({ signal }) =>
      callOpenSDLTool<RuntimeInspection>(
        context,
        "runtime.inspect",
        {},
        { signal },
      ),
    refetchInterval: inspectEnabled ? 5000 : false,
    retry: false,
  });
  const inspection = inspectQuery.data;
  const sharedViewState: SharedLaboratoryViewState | null =
    !embedded && access.isShared
      ? resolveSharedLaboratoryViewState(access, {
          state: inspection?.status.state ?? "",
          inspected: inspectQuery.isFetched,
          hasFailure: inspectQuery.isError,
        })
      : null;
  const selectedConnection = inspection?.selected_profile_id
    ? (inspection.connections?.find(
        (item) => item.id === inspection.selected_profile_id,
      ) ?? null)
    : null;
  const resolvedHasPhysical = embedded
    ? props.hasPhysical
    : (inspection?.status.capabilities?.has_physical ??
      selectedConnection?.has_physical ??
      false);
  const resolvedLabName = embedded
    ? (props.laboratoryName ?? null)
    : (inspection?.status.laboratory?.name ??
      selectedConnection?.name ??
      inspection?.status.instance ??
      null);
  const resolvedSimulationRunning = embedded
    ? (props.simulationRunning ?? false)
    : inspection?.status.simulation?.state === "running";
  const executionTarget = resolveWorkflowExecutionTarget({
    hasPhysical: resolvedHasPhysical,
    preferredTarget,
    laboratoryName: resolvedLabName,
    simulationRunning: resolvedSimulationRunning,
    runtimePending: !embedded && inspectQuery.isPending,
  });
  const setTarget = useCallback((nextTarget: Target) => {
    setPreferredTarget(nextTarget);
  }, []);
  const refetchInspect = inspectQuery.refetch;
  const refreshSharedSurface = useCallback(() => {
    if (sharedOffline || !inspectEnabled) return;
    void refetchInspect();
  }, [inspectEnabled, refetchInspect, sharedOffline]);
  const source: WorkflowSource = embedded
    ? { kind: "embedded", active: surfaceActive }
    : { kind: "dock", props };
  const controller = useWorkflow(source, executionTarget, {
    suspended: sharedViewState !== null && sharedViewState !== "running",
  });
  return {
    embedded,
    hasPhysical: resolvedHasPhysical,
    canSwitchTarget: executionTarget.canSwitchTarget,
    executionTarget,
    controller,
    setTarget,
    sharedViewState,
    sharedBusy: inspectQuery.isFetching,
    refreshSharedSurface,
  };
}
