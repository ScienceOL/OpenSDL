import type { OsdlSendCommandResult } from "../contract";
export type StepKind =
  | "device_action"
  | "wait_duration"
  | "wait_state"
  | "manual_confirm";
type StepIdentity = { id: string; label: string };
export type WorkflowStep = StepIdentity &
  (
    | {
        kind: "device_action";
        device_id: string;
        action: string;
        params: Record<string, unknown>;
        completion: "command_result" | "dispatch";
        timeout_s: number;
      }
    | { kind: "wait_duration"; duration_s: number }
    | {
        kind: "wait_state";
        device_id: string;
        property_pointer: string;
        operator: "eq" | "ne" | "gt" | "gte" | "lt" | "lte";
        expected: string | number | boolean | null;
        timeout_s: number;
      }
    | { kind: "manual_confirm"; prompt: string }
  );
export interface Definition {
  title: string;
  steps: WorkflowStep[];
}
export interface Draft {
  id: string;
  revision: number;
  definition_digest: string;
  definition: Definition;
  updated_at: number;
}
export interface Issue {
  step_id?: string;
  path: string;
  code: string;
}
export type Target = "laboratory" | "simulation";
export interface Check {
  target?: "simulation";
  workflow_id: string;
  revision: number;
  definition_digest: string;
  execution_digest: string;
  definition: Definition;
  issues: Issue[];
  runtime_epoch: number;
  expires_at: number;
}
export type Start = Omit<Check, "issues"> & { run_id: string };
export type RunStatus =
  | "running"
  | "awaiting_confirmation"
  | "succeeded"
  | "failed"
  | "stopped"
  | "interrupted";
export interface Run {
  target?: "simulation";
  id: string;
  workflow_id: string;
  workflow_revision: number;
  revision: number;
  definition_digest: string;
  runtime_epoch: number;
  status: RunStatus;
  current_step_id?: string;
  started_by_subject?: string;
  started_by_name?: string;
  created_at: number;
  updated_at: number;
  finished_at?: number;
}
export interface StepState {
  step_id: string;
  position: number;
  status:
    | "pending"
    | "dispatching"
    | "running"
    | "awaiting_confirmation"
    | "succeeded"
    | "failed"
    | "stopped"
    | "unknown";
  command_id?: string;
  started_at?: number;
  finished_at?: number;
  result?: OsdlSendCommandResult;
  error_code?: string;
}
export interface RunSnapshot {
  run: Run;
  definition: Definition;
  steps: StepState[];
  last_sequence: number;
}
export interface Event {
  sequence: number;
  at: number;
  run_revision: number;
  run_status: RunStatus;
  step?: StepState;
}
export interface Events {
  events: Event[];
  next_sequence: number;
}
export interface Cursor {
  updated_at: number;
  id: string;
}
export interface DraftPage {
  drafts: { id: string; revision: number; title: string; updated_at: number }[];
  next_before?: Cursor;
}
export interface DraftRead {
  draft: Draft;
  recent_runs: Run[];
}
export type PendingWorkflowSelection =
  | { kind: "new" }
  | { kind: "draft"; id: string; title: string };
export const isActiveRun = (run: Pick<Run, "status">) =>
  run.status === "running" || run.status === "awaiting_confirmation";
