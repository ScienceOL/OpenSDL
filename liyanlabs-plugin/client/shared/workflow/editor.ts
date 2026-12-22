import type { Definition, StepKind, WorkflowStep } from "./contract";
export function createStep(kind: StepKind): WorkflowStep {
  const identity = { id: crypto.randomUUID(), label: "" };
  switch (kind) {
    case "device_action":
      return {
        ...identity,
        kind,
        device_id: "",
        action: "",
        params: {},
        completion: "dispatch",
        timeout_s: 30,
      };
    case "wait_duration":
      return { ...identity, kind, duration_s: 1 };
    case "wait_state":
      return {
        ...identity,
        kind,
        device_id: "",
        property_pointer: "",
        operator: "eq",
        expected: null,
        timeout_s: 60,
      };
    case "manual_confirm":
      return { ...identity, kind, prompt: "" };
  }
}
export function moveStep(
  definition: Definition,
  id: string,
  direction: -1 | 1,
): Definition {
  const from = definition.steps.findIndex((step) => step.id === id),
    to = from + direction;
  if (from < 0 || to < 0 || to >= definition.steps.length) return definition;
  const steps = [...definition.steps];
  [steps[from], steps[to]] = [steps[to], steps[from]];
  return { ...definition, steps };
}
export function replaceStep(
  definition: Definition,
  step: WorkflowStep,
): Definition {
  return {
    ...definition,
    steps: definition.steps.map((current) =>
      current.id === step.id ? step : current,
    ),
  };
}
