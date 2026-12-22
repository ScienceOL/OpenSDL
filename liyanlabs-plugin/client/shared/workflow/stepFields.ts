import type { WorkflowStep } from "./contract";
export function stepFields(step: WorkflowStep) {
  const fields: {
    key: string;
    value: string;
    multiline?: boolean;
    numeric?: boolean;
  }[] = [{ key: "label", value: step.label }];
  if ("device_id" in step)
    fields.push({ key: "device_id", value: step.device_id });
  if (step.kind === "device_action")
    fields.push({ key: "action", value: step.action });
  if (step.kind === "manual_confirm")
    fields.push({ key: "prompt", value: step.prompt, multiline: true });
  if (step.kind === "wait_state")
    fields.push(
      { key: "property_pointer", value: step.property_pointer },
      { key: "expected", value: JSON.stringify(step.expected) },
    );
  if ("timeout_s" in step)
    fields.push({
      key: "timeout_s",
      value: String(step.timeout_s),
      numeric: true,
    });
  if (step.kind === "wait_duration")
    fields.push({
      key: "duration_s",
      value: String(step.duration_s),
      numeric: true,
    });
  return fields;
}
