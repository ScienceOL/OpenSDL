import type { Target } from "./contract";

export interface ResolveWorkflowExecutionTargetInput {
  readonly hasPhysical: boolean;
  readonly preferredTarget?: Target;
  readonly laboratoryName?: string | null;
  readonly simulationRunning?: boolean;
  readonly runtimePending?: boolean;
}

export interface WorkflowExecutionTarget {
  readonly target: Target;
  readonly hasPhysical: boolean;
  readonly canSwitchTarget: boolean;
  readonly laboratoryName: string | null;
  readonly ready: boolean;
  readonly simulationStopped: boolean;
  readonly runtimeStatusKey: string;
}

export function resolveWorkflowExecutionTarget({
  hasPhysical,
  preferredTarget,
  laboratoryName = null,
  simulationRunning = false,
  runtimePending = false,
}: ResolveWorkflowExecutionTargetInput): WorkflowExecutionTarget {
  const target: Target = hasPhysical
    ? (preferredTarget ?? "laboratory")
    : "simulation";
  const ready = !runtimePending;
  const simulationStopped =
    ready && target === "simulation" && !simulationRunning;
  const runtimeStatusKey = `${ready ? "ready" : "pending"}:${target}:${hasPhysical ? "1" : "0"}:${simulationRunning ? "1" : "0"}`;
  return {
    target,
    hasPhysical,
    canSwitchTarget: hasPhysical,
    laboratoryName,
    ready,
    simulationStopped,
    runtimeStatusKey,
  };
}

export function formatWorkflowTargetLabel({
  target,
  laboratoryName,
  historicalRun,
  translate,
}: {
  readonly target: Target;
  readonly laboratoryName?: string | null;
  readonly historicalRun: boolean;
  readonly translate: (
    key: string,
    options?: Record<string, unknown>,
  ) => string;
}): string {
  if (historicalRun) {
    return translate(`workflow.studio.${target}`);
  }
  if (target === "laboratory") {
    return laboratoryName
      ? translate("workflow.studio.laboratoryWithLab", {
          name: laboratoryName,
        })
      : translate("workflow.studio.laboratory");
  }
  return translate("workflow.studio.simulation");
}
