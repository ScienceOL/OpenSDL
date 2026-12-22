import { memo } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Input,
  Textarea,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@liyanlabs/plugin-ui";
import type { WorkflowStep } from "../../shared/workflow/contract";
import type { OsdlDevice } from "../../shared/contract";
import {
  useStepEditor,
  type StepInputCache,
} from "../../shared/workflow/useStepEditor";
import { stepFields } from "../../shared/workflow/stepFields";
export interface WorkflowStepCardProps {
  step: WorkflowStep;
  position: number;
  total: number;
  devices: OsdlDevice[];
  disabled: boolean;
  onChange: (step: WorkflowStep) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onDelete: (id: string) => void;
  markInput: (key: string, valid: boolean) => void;
  inputs: StepInputCache;
}
export const WorkflowStepCard = memo(function WorkflowStepCard({
  step,
  position,
  total,
  devices,
  disabled,
  onChange,
  onMove,
  onDelete,
  markInput,
  inputs,
}: WorkflowStepCardProps) {
  const { t } = useTranslation();
  const editor = useStepEditor(step, devices, onChange, markInput, inputs);
  const selectValue =
    step.kind === "device_action"
      ? step.completion
      : step.kind === "wait_state"
        ? step.operator
        : null;
  const choices =
    step.kind === "device_action"
      ? ["dispatch", "command_result"]
      : ["eq", "ne", "gt", "gte", "lt", "lte"];
  return (
    <section className="osdl:min-w-0 osdl:space-y-3 osdl:rounded-sm osdl:border osdl:border-border osdl:p-3">
      <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
        <strong>
          {position + 1}. {t(`workflow.kind.${step.kind}`)}
        </strong>
        <Button
          variant="ghost"
          disabled={disabled || position === 0}
          onClick={() => onMove(step.id, -1)}
          aria-label={t("workflow.up")}
        >
          ↑
        </Button>
        <Button
          variant="ghost"
          disabled={disabled || position === total - 1}
          onClick={() => onMove(step.id, 1)}
          aria-label={t("workflow.down")}
        >
          ↓
        </Button>
        <Button
          variant="ghost"
          disabled={disabled}
          onClick={() => onDelete(step.id)}
        >
          {t("workflow.remove")}
        </Button>
      </div>
      {stepFields(step).map((field) => (
        <label
          key={field.key}
          className="osdl:block osdl:space-y-1 osdl:text-sm"
        >
          <span>{t(`workflow.field.${field.key}`)}</span>
          {field.multiline ? (
            <Textarea
              value={field.value}
              disabled={disabled}
              onChange={(event) => editor.edit(field.key, event.target.value)}
            />
          ) : (
            <Input
              value={editor.text(field.key, field.value)}
              disabled={disabled}
              inputMode={field.numeric ? "decimal" : undefined}
              onChange={(event) => editor.edit(field.key, event.target.value)}
            />
          )}
        </label>
      ))}
      {"device_id" in step && devices.length > 0 && (
        <Select
          value={step.device_id}
          disabled={disabled}
          onValueChange={(device_id) => onChange({ ...step, device_id })}
        >
          <SelectTrigger aria-label={t("workflow.chooseDevice")}>
            <SelectValue placeholder={t("workflow.chooseDevice")} />
          </SelectTrigger>
          <SelectContent>
            {devices.map((device) => (
              <SelectItem key={device.device_id} value={device.device_id}>
                {device.description || device.device_id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {step.kind === "device_action" && editor.device && (
        <div className="osdl:flex osdl:flex-wrap osdl:gap-2">
          {editor.device.actions.map((action) => (
            <Button
              key={action.name}
              variant="outline"
              disabled={disabled}
              onClick={() => onChange({ ...step, action: action.name })}
            >
              {action.name}
            </Button>
          ))}
        </div>
      )}
      {selectValue && (
        <Select
          value={selectValue}
          disabled={disabled}
          onValueChange={editor.select}
        >
          <SelectTrigger
            aria-label={t(
              step.kind === "device_action"
                ? "workflow.completion"
                : "workflow.operator",
            )}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`workflow.option.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {step.kind === "device_action" && (
        <>
          <p className="osdl:text-sm osdl:text-neutral-500">
            {t("workflow.completionHint")}
          </p>
          {editor.advanced ? (
            <Textarea
              aria-label={t("workflow.params")}
              disabled={disabled}
              value={editor.text(
                "params",
                JSON.stringify(step.params, null, 2),
              )}
              onChange={(event) => editor.editParams(event.target.value)}
            />
          ) : (
            editor.form.kind === "fields" &&
            editor.form.fields.map((field) => (
              <label
                key={field.key}
                className="osdl:block osdl:space-y-1 osdl:text-sm"
              >
                <span>
                  {field.key}
                  {field.required ? " *" : ""}
                  {field.unit ? ` · ${field.unit}` : ""}
                </span>
                {field.enum || field.type === "boolean" ? (
                  <Select
                    value={editor.text(
                      `field:${field.key}`,
                      Object.hasOwn(step.params, field.key)
                        ? JSON.stringify(step.params[field.key])
                        : "",
                    )}
                    disabled={disabled}
                    onValueChange={(value) => editor.field(field.key, value)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={t("workflow.choose")} />
                    </SelectTrigger>
                    <SelectContent>
                      {(field.enum ?? [true, false]).map((value) => (
                        <SelectItem
                          key={JSON.stringify(value)}
                          value={JSON.stringify(value)}
                        >
                          {String(value)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    disabled={disabled}
                    value={editor.text(
                      `field:${field.key}`,
                      step.params[field.key],
                    )}
                    inputMode={field.type === "string" ? undefined : "decimal"}
                    onChange={(event) =>
                      editor.field(field.key, event.target.value)
                    }
                  />
                )}
              </label>
            ))
          )}
          {editor.form.kind === "fields" && (
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={editor.switchMode}
            >
              {t(editor.advanced ? "workflow.fields" : "workflow.json")}
            </Button>
          )}
        </>
      )}
    </section>
  );
});
