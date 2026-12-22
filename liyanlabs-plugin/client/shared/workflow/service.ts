import { callOpenSDLOperation } from "../core/opensdlClient";
import type { OpenSDLContext } from "../runtime";
import type {
  OsdlDevicesResponse,
  RuntimeStatus,
  SimulationStatus,
} from "../contract";
import type {
  Check,
  Cursor,
  Definition,
  Draft,
  DraftPage,
  DraftRead,
  Events,
  Run,
  RunSnapshot,
  Start,
  Target,
} from "./contract";
export type WorkflowTargetStatus = RuntimeStatus | SimulationStatus;
export function workflowService(context: OpenSDLContext) {
  const call = <T>(operation: string, args: object, signal?: AbortSignal) =>
    callOpenSDLOperation<T>(context, operation, args, { signal });
  return {
    list: (before?: Cursor, signal?: AbortSignal) =>
      call<DraftPage>(
        "workflow.list",
        { limit: 20, ...(before ? { before } : {}) },
        signal,
      ),
    read: (id: string, signal?: AbortSignal) =>
      call<DraftRead>("workflow.read", { workflow_id: id }, signal),
    save: (definition: Definition, draft?: Draft, signal?: AbortSignal) =>
      call<Draft>(
        "workflow.save",
        {
          definition,
          ...(draft
            ? { workflow_id: draft.id, expected_revision: draft.revision }
            : {}),
        },
        signal,
      ),
    check: (draft: Draft, target: Target, signal?: AbortSignal) =>
      call<Check>(
        "workflow.check",
        {
          workflow_id: draft.id,
          revision: draft.revision,
          ...(target === "simulation" ? { target } : {}),
        },
        signal,
      ),
    start: (args: Start, signal?: AbortSignal) =>
      call<Run>("workflow.start", args, signal),
    run: (id: string, signal?: AbortSignal) =>
      call<RunSnapshot>("workflow.run.read", { run_id: id }, signal),
    events: (id: string, after: number, signal: AbortSignal) =>
      call<Events>(
        "workflow.run.events",
        { run_id: id, after, limit: 100, wait_ms: 25000 },
        signal,
      ),
    confirm: ({ run, definition }: RunSnapshot, signal?: AbortSignal) => {
      const step = definition.steps.find(
        (value) => value.id === run.current_step_id,
      );
      if (step?.kind !== "manual_confirm")
        throw Object.assign(
          new Error("Current step is not a manual confirmation"),
          { detail: "workflow_conflict" },
        );
      return call<Run>(
        "workflow.confirm",
        {
          ...(run.target === "simulation" ? { target: run.target } : {}),
          run_id: run.id,
          step_id: step.id,
          revision: run.revision,
          reviewed_step: { label: step.label, prompt: step.prompt },
        },
        signal,
      );
    },
    stop: (id: string, signal?: AbortSignal) =>
      call<Run>("workflow.stop", { run_id: id }, signal),
    devices: (target: Target, signal?: AbortSignal) =>
      call<OsdlDevicesResponse>(
        target === "simulation" ? "simulation.devices" : "devices.list",
        {},
        signal,
      ),
    status: (target: Target, signal?: AbortSignal) =>
      call<WorkflowTargetStatus>(
        target === "simulation" ? "simulation.status" : "runtime.status",
        {},
        signal,
      ),
  };
}
const errors = new Set([
  "workflow_invalid",
  "workflow_conflict",
  "workflow_incomplete",
  "workflow_check_stale",
  "workflow_busy",
  "workflow_not_found",
  "local_persistence_failed",
  "permission_denied",
  "workflow_unavailable",
]);
/** The HTTP contract exposes an allowlisted detail, not arbitrary driver messages. */
export function workflowError(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    if (
      "detail" in error &&
      typeof error.detail === "string" &&
      errors.has(error.detail)
    )
      return error.detail;
    if (
      "failure" in error &&
      typeof error.failure === "object" &&
      error.failure !== null &&
      "reason" in error.failure &&
      typeof error.failure.reason === "string" &&
      errors.has(error.failure.reason)
    )
      return error.failure.reason;
    if (
      "message" in error &&
      typeof error.message === "string" &&
      errors.has(error.message)
    )
      return error.message;
  }
  return "workflow_unavailable";
}
