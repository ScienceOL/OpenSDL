import { useMemo, useRef, useState } from "react";
import type { OsdlDevice } from "../contract";
import {
  actionForm,
  actionParamsFromFields,
  actionValuesFromParams,
  validateActionParams,
} from "../core/actionParameters";
import type { WorkflowStep } from "./contract";

type ParameterDraft = {
  control: string;
  params: Record<string, unknown>;
} & (
  | { mode: "fields"; values: Record<string, string> }
  | { mode: "json"; raw: string }
);
interface StepInput {
  texts?: Record<string, string>;
  parameters?: ParameterDraft;
}
export type StepInputCache = Map<string, StepInput>;

/** A field can unmount when a node closes without losing its uncommitted input. */
export function useStepEditor(
  step: WorkflowStep,
  devices: OsdlDevice[],
  change: (step: WorkflowStep) => void,
  mark: (key: string, valid: boolean) => void,
  inputCache?: StepInputCache,
) {
  const local = useRef<StepInputCache>(new Map());
  const cache = inputCache ?? local.current;
  const input = cache.get(step.id);
  const [, refresh] = useState(0);
  function remember(patch: StepInput) {
    cache.set(step.id, { ...cache.get(step.id), ...patch });
    refresh((n) => n + 1);
  }
  const parameterDraft = input?.parameters;
  const texts = input?.texts ?? {};
  const device =
    "device_id" in step
      ? devices.find((item) => item.device_id === step.device_id)
      : undefined;
  const action =
    step.kind === "device_action"
      ? device?.actions.find((item) => item.name === step.action)
      : undefined;
  const form = useMemo(
    () => (action ? actionForm(action) : { kind: "json" as const }),
    [action],
  );
  const params = step.kind === "device_action" ? step.params : {};
  const control =
    step.kind === "device_action" ? `${step.device_id}:${step.action}` : "";
  const fieldValues = action ? actionValuesFromParams(action, params) : null;
  // Raw parameter input belongs only to this accepted parameter object/schema.
  // Authoritative JSON or action changes must never revive an older field cache.
  const currentDraft =
    parameterDraft?.control === control && parameterDraft?.params === params
      ? parameterDraft
      : undefined;
  const values =
    currentDraft?.mode === "fields"
      ? currentDraft.values
      : fieldValues?.ok
        ? fieldValues.values
        : {};
  const raw = currentDraft?.mode === "json" ? currentDraft.raw : undefined;
  const fieldsPossible = fieldValues?.ok === true;
  const advanced = currentDraft?.mode === "json" || !fieldsPossible;
  function text(key: string, value: unknown) {
    if (key === "params") return raw ?? String(value ?? "");
    if (key.startsWith("field:"))
      return values[key.slice(6)] ?? String(value ?? "");
    return texts[key] ?? String(value ?? "");
  }
  function editText<T>(
    key: string,
    value: string,
    convert: (value: string) => T,
    apply: (value: T) => WorkflowStep,
  ) {
    remember({ texts: { ...texts, [key]: value } });
    try {
      const parsed = convert(value);
      mark(`${step.id}:${key}`, true);
      change(apply(parsed));
    } catch {
      mark(`${step.id}:${key}`, false);
    }
  }
  function number(key: "timeout_s" | "duration_s", value: string) {
    editText(
      key,
      value,
      (raw) => {
        const n = raw.trim() ? Number(raw) : 0;
        if (!Number.isFinite(n)) throw new Error("finite");
        return n;
      },
      (n) =>
        key === "duration_s" && step.kind === "wait_duration"
          ? { ...step, duration_s: n }
          : key === "timeout_s" && "timeout_s" in step
            ? { ...step, timeout_s: n }
            : step,
    );
  }
  function setParameterDraft(parameters: ParameterDraft) {
    remember({ parameters });
  }
  function editParams(raw: string) {
    if (step.kind !== "device_action") return;
    const result = validateActionParams(
      { name: step.action, description: "" },
      raw,
    );
    setParameterDraft({
      control,
      params: result.ok ? result.params : params,
      mode: "json",
      raw,
    });
    mark(`${step.id}:params`, result.ok);
    if (result.ok) change({ ...step, params: result.params });
  }
  function field(key: string, value: string) {
    if (step.kind !== "device_action" || form.kind !== "fields") return;
    const next = { ...values, [key]: value };
    const result = validateActionParams(
      { name: step.action, description: "" },
      actionParamsFromFields(form.fields, next),
    );
    setParameterDraft({
      control,
      params: result.ok ? result.params : params,
      mode: "fields",
      values: next,
    });
    mark(`${step.id}:params`, result.ok);
    if (result.ok) change({ ...step, params: result.params });
  }
  function switchMode() {
    if (!action || step.kind !== "device_action") return;
    const parsed = validateActionParams(
      { name: action.name, description: "" },
      advanced
        ? (raw ?? params)
        : form.kind === "fields"
          ? actionParamsFromFields(form.fields, values)
          : params,
    );
    if (!parsed.ok) return;
    if (advanced) {
      const converted = actionValuesFromParams(action, parsed.params);
      if (!converted.ok) return;
      setParameterDraft({
        control,
        params: parsed.params,
        mode: "fields",
        values: converted.values,
      });
      change({ ...step, params: parsed.params });
    } else {
      setParameterDraft({
        control,
        params,
        mode: "json",
        raw: JSON.stringify(parsed.params, null, 2),
      });
    }
    mark(`${step.id}:params`, true);
  }
  function expected(value: string) {
    if (step.kind !== "wait_state") return;
    editText(
      "expected",
      value,
      (raw) => {
        const result: unknown = JSON.parse(raw);
        if (
          result !== null &&
          typeof result !== "number" &&
          typeof result !== "string" &&
          typeof result !== "boolean"
        )
          throw new Error("scalar");
        if (typeof result === "number" && !Number.isFinite(result))
          throw new Error("finite");
        return result;
      },
      (value) => ({
        ...step,
        expected: value,
      }),
    );
  }
  function edit(key: string, value: string) {
    if (key === "expected") return expected(value);
    if (key === "timeout_s" || key === "duration_s") return number(key, value);
    if (key === "label") change({ ...step, label: value });
    else if (key === "device_id" && "device_id" in step) {
      remember({ parameters: undefined });
      mark(`${step.id}:params`, true);
      change({ ...step, device_id: value });
    } else if (key === "action" && step.kind === "device_action") {
      remember({ parameters: undefined });
      mark(`${step.id}:params`, true);
      change({ ...step, action: value });
    } else if (key === "property_pointer" && step.kind === "wait_state")
      change({ ...step, property_pointer: value });
    else if (key === "prompt" && step.kind === "manual_confirm")
      change({ ...step, prompt: value });
  }
  function select(value: string) {
    if (
      step.kind === "device_action" &&
      (value === "command_result" || value === "dispatch")
    )
      change({ ...step, completion: value });
    if (
      step.kind === "wait_state" &&
      (value === "eq" ||
        value === "ne" ||
        value === "gt" ||
        value === "gte" ||
        value === "lt" ||
        value === "lte")
    )
      change({ ...step, operator: value });
  }
  return {
    edit,
    select,
    text,
    number,
    expected,
    editParams,
    field,
    form,
    advanced,
    switchMode,
    device,
    action,
    params,
  };
}
