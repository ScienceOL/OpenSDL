import React, { memo } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Button, Input, Select, useThemeColors } from "@liyanlabs/plugin-ui";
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
  const { colors: c } = useThemeColors();
  const editor = useStepEditor(step, devices, onChange, markInput, inputs);
  const value =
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
    <View
      style={{
        padding: 12,
        borderWidth: 1,
        borderColor: c.separator,
        borderRadius: 12,
        gap: 12,
        minWidth: 0,
      }}
    >
      <Text style={{ color: c.text, fontWeight: "600" }}>
        {position + 1}. {t(`workflow.kind.${step.kind}`)}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button
          variant="secondary"
          disabled={disabled || position === 0}
          onPress={() => onMove(step.id, -1)}
        >
          {t("workflow.up")}
        </Button>
        <Button
          variant="secondary"
          disabled={disabled || position === total - 1}
          onPress={() => onMove(step.id, 1)}
        >
          {t("workflow.down")}
        </Button>
        <Button
          variant="ghost"
          disabled={disabled}
          onPress={() => onDelete(step.id)}
        >
          {t("workflow.remove")}
        </Button>
      </View>
      {stepFields(step).map((field) => (
        <Input
          key={field.key}
          label={t(`workflow.field.${field.key}`)}
          accessibilityLabel={t(`workflow.field.${field.key}`)}
          editable={!disabled}
          multiline={field.multiline}
          keyboardType={field.numeric ? "numbers-and-punctuation" : "default"}
          value={editor.text(field.key, field.value)}
          onChangeText={(text) => editor.edit(field.key, text)}
        />
      ))}
      {"device_id" in step && devices.length > 0 && (
        <View pointerEvents={disabled ? "none" : "auto"}>
          <Select
            label={t("workflow.chooseDevice")}
            value={step.device_id}
            options={devices.map((device) => ({
              value: device.device_id,
              label: device.description || device.device_id,
            }))}
            onChange={(device_id) => onChange({ ...step, device_id })}
          />
        </View>
      )}
      {step.kind === "device_action" && editor.device && (
        <View pointerEvents={disabled ? "none" : "auto"}>
          <Select
            label={t("workflow.field.action")}
            value={step.action}
            options={editor.device.actions.map((action) => ({
              value: action.name,
              label: action.name,
            }))}
            onChange={(action) => onChange({ ...step, action })}
          />
        </View>
      )}
      {value && (
        <View pointerEvents={disabled ? "none" : "auto"}>
          <Select
            label={t(
              step.kind === "device_action"
                ? "workflow.completion"
                : "workflow.operator",
            )}
            value={value}
            options={choices.map((choice) => ({
              value: choice,
              label: t(`workflow.option.${choice}`),
            }))}
            onChange={editor.select}
          />
        </View>
      )}
      {step.kind === "device_action" && (
        <>
          <Text style={{ color: c.textSecondary }}>
            {t("workflow.completionHint")}
          </Text>
          {editor.advanced ? (
            <Input
              label={t("workflow.params")}
              accessibilityLabel={t("workflow.params")}
              multiline
              editable={!disabled}
              inputStyle={{ minHeight: 100, textAlignVertical: "top" }}
              value={editor.text(
                "params",
                JSON.stringify(step.params, null, 2),
              )}
              onChangeText={editor.editParams}
            />
          ) : (
            editor.form.kind === "fields" &&
            editor.form.fields.map((field) => {
              const label = `${field.key}${field.required ? " *" : ""}${field.unit ? ` · ${field.unit}` : ""}`;
              return field.enum || field.type === "boolean" ? (
                <View
                  key={field.key}
                  pointerEvents={disabled ? "none" : "auto"}
                >
                  <Select
                    label={label}
                    value={editor.text(
                      `field:${field.key}`,
                      Object.hasOwn(step.params, field.key)
                        ? JSON.stringify(step.params[field.key])
                        : "",
                    )}
                    options={(field.enum ?? [true, false]).map((option) => ({
                      value: JSON.stringify(option),
                      label: String(option),
                    }))}
                    onChange={(selected) => editor.field(field.key, selected)}
                  />
                </View>
              ) : (
                <Input
                  key={field.key}
                  label={label}
                  editable={!disabled}
                  value={editor.text(
                    `field:${field.key}`,
                    step.params[field.key],
                  )}
                  keyboardType={
                    field.type === "string"
                      ? "default"
                      : "numbers-and-punctuation"
                  }
                  onChangeText={(text) => editor.field(field.key, text)}
                />
              );
            })
          )}
          {editor.form.kind === "fields" && (
            <Button
              variant="ghost"
              disabled={disabled}
              onPress={editor.switchMode}
            >
              {t(editor.advanced ? "workflow.fields" : "workflow.json")}
            </Button>
          )}
        </>
      )}
    </View>
  );
});
