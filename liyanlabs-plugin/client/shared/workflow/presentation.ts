import type {
  Definition,
  PendingWorkflowSelection,
  Run,
  StepState,
  WorkflowStep,
} from "./contract";

export function workflowRunStarter(
  run:
    | Pick<Run, "started_by_name" | "started_by_subject">
    | null
    | undefined,
): string {
  if (!run) return "";
  return run.started_by_name?.trim() || run.started_by_subject?.trim() || "";
}

export function unsavedWorkflowPrompt(
  pendingSelection: PendingWorkflowSelection | null,
  translate: (key: string, options?: { title?: string }) => string,
): string {
  if (pendingSelection?.kind === "draft") {
    return translate("workflow.unsavedSwitch", {
      title: pendingSelection.title || translate("workflow.untitled"),
    });
  }
  if (pendingSelection?.kind === "new") {
    return translate("workflow.unsavedNew");
  }
  return translate("workflow.unsaved");
}

export function stepFacts(step: WorkflowStep): [string, string][] {
  switch (step.kind) {
    case "device_action":
      return [
        ["device", step.device_id],
        ["action", step.action],
        ...Object.entries(step.params).map(([key, value]): [string, string] => [
          key,
          printable(value),
        ]),
      ];
    case "wait_duration":
      return [["duration", `${step.duration_s} s`]];
    case "wait_state":
      return [
        ["device", step.device_id],
        [
          "condition",
          `${step.property_pointer.split("/").pop()} ${step.operator} ${printable(step.expected)}`,
        ],
      ];
    case "manual_confirm":
      return [["instruction", step.prompt]];
  }
}
function printable(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? "");
}
export function workflowYaml(definition: Definition): string {
  // JSON scalars and flow values are also valid in a YAML 1.2 document.
  return [
    `title: ${JSON.stringify(definition.title)}`,
    definition.steps.length ? "steps:" : "steps: []",
    ...definition.steps.flatMap(({ id, ...fields }) => [
      `  - id: ${JSON.stringify(id)}`,
      ...Object.entries(fields).map(
        ([key, value]) => `    ${key}: ${JSON.stringify(value)}`,
      ),
    ]),
  ].join("\n");
}
export interface SpectrumPoint {
  id: string;
  wavelength: number;
  absorbance: number;
}
export function spectrum(steps: readonly StepState[]): SpectrumPoint[] {
  const points: SpectrumPoint[] = [];
  for (const step of steps) {
    if (step.status !== "succeeded") continue;
    const properties = step.result?.final_status?.properties;
    const state = properties?.model_state as
      | { values?: Record<string, unknown> }
      | undefined;
    const values = state?.values ?? properties;
    if (
      !values ||
      values.cuvette_kind === "blank" ||
      values.status !== "measured"
    )
      continue;
    if (
      typeof values.wavelength_nm !== "number" ||
      typeof values.absorbance !== "number" ||
      !Number.isFinite(values.wavelength_nm) ||
      !Number.isFinite(values.absorbance)
    )
      continue;
    points.push({
      id: step.step_id,
      wavelength: values.wavelength_nm,
      absorbance: values.absorbance,
    });
  }
  return points;
}

export function recordedOutcome(step: WorkflowStep, state?: StepState) {
  const result = state?.result;
  const properties = result?.final_status?.properties;
  const measurements: [string, string][] = [];
  if (properties) {
    for (const [key, value] of Object.entries(properties)) {
      if (
        key === "model_state" &&
        value &&
        typeof value === "object" &&
        "values" in value &&
        value.values &&
        typeof value.values === "object"
      ) {
        for (const [reading, observed] of Object.entries(value.values)) {
          measurements.push([reading, printable(observed)]);
        }
      } else if (key !== "model_state") {
        measurements.push([key, printable(value)]);
      }
    }
  }
  return {
    status: result?.status,
    error: result?.error?.message,
    sent:
      state?.status === "succeeded" &&
      step.kind === "device_action" &&
      step.completion === "dispatch",
    measurements,
  };
}
