import { useState } from "react";
import {
  actionForm,
  actionParamsFromFields,
  actionValuesFromJson,
  validateActionParams,
  type ActionIssue,
} from "../core/actionParameters";
import type { OsdlDeviceAction } from "../contract";
import type { SimulationOperationFeedback } from "./useSimulationWorld";

export interface SimulationActionEditorOptions {
  action: OsdlDeviceAction;
  disabled: boolean;
  feedback: SimulationOperationFeedback;
  onSubmit: (action: OsdlDeviceAction, params: unknown) => Promise<boolean>;
}

export interface SimulationActionFormOptions extends SimulationActionEditorOptions {
  submitLabel?: string;
  compact?: boolean;
  destructive?: boolean;
}
type ActionDraft =
  | { kind: "fields"; values: Record<string, string> }
  | { kind: "json"; text: string };

/** The parent keys the editor by device/action; command authority stays in the world. */
export function useSimulationActionEditor(
  options: SimulationActionEditorOptions,
) {
  const { action, onSubmit } = options;
  const form = actionForm(action);
  const [draft, setDraft] = useState<ActionDraft>(() =>
    form.kind === "fields"
      ? { kind: "fields", values: {} }
      : { kind: "json", text: "{}" },
  );
  const [issues, setIssues] = useState<ActionIssue[]>([]);
  const feedback: SimulationOperationFeedback =
    options.feedback.status !== "idle" &&
    options.feedback.target.action === action.name
      ? options.feedback
      : { status: "idle" };
  const disabled = options.disabled || feedback.status === "pending";
  const state: "idle" | "loading" | "success" | "error" = issues.length
    ? "error"
    : feedback.status === "pending"
      ? "loading"
      : feedback.status === "accepted"
        ? "success"
        : feedback.status;
  const visibleIssues = issues.length
    ? issues
    : feedback.status === "error"
      ? (feedback.issues ?? [])
      : [];
  function editField(key: string, value: string) {
    if (disabled || draft.kind !== "fields") return;
    setDraft({ kind: "fields", values: { ...draft.values, [key]: value } });
    setIssues([]);
  }
  function editJson(text: string) {
    if (disabled || draft.kind !== "json") return;
    setDraft({ kind: "json", text });
    setIssues([]);
  }
  function paramsFromFields() {
    return form.kind === "fields" && draft.kind === "fields"
      ? actionParamsFromFields(form.fields, draft.values)
      : {};
  }
  function switchEditor() {
    if (disabled || form.kind !== "fields") return;
    if (draft.kind === "fields") {
      setDraft({
        kind: "json",
        text: JSON.stringify(paramsFromFields(), null, 2),
      });
    } else {
      const result = actionValuesFromJson(action, draft.text);
      if (!result.ok) {
        setIssues(result.issues);
        return;
      }
      setDraft({ kind: "fields", values: result.values });
    }
    setIssues([]);
  }
  async function submit() {
    if (disabled) return;
    const result = validateActionParams(
      action,
      draft.kind === "json" ? draft.text : paramsFromFields(),
    );
    if (!result.ok) {
      setIssues(result.issues);
      return;
    }
    setIssues([]);
    await onSubmit(action, result.params);
  }
  return {
    form,
    draft,
    feedback,
    disabled,
    state,
    visibleIssues,
    editField,
    editJson,
    switchEditor,
    submit,
  };
}
