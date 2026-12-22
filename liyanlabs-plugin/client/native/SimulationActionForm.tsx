import React from "react";
import { Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Button, Select, useThemeColors } from "@liyanlabs/plugin-ui";
import { simulationStyles as s } from "./simulationStyles";
import {
  useSimulationActionEditor,
  type SimulationActionFormOptions,
} from "../shared/hooks/useSimulationActionEditor";
export type SimulationActionFormProps = SimulationActionFormOptions;

export function SimulationActionForm(props: SimulationActionFormProps) {
  const { action, compact, submitLabel, destructive } = props;
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  const {
    form,
    draft,
    feedback: scoped,
    disabled,
    state,
    visibleIssues,
    editField: edit,
    editJson,
    switchEditor,
    submit,
  } = useSimulationActionEditor(props);
  return (
    <View style={{ gap: 8 }}>
      {!compact && !!action.description && (
        <Text style={[s.text, { color: c.textSecondary }]}>
          {action.description}
        </Text>
      )}
      {compact ? null : draft.kind === "json" ? (
        <TextInput
          accessibilityLabel={t("capsule.simulation.params")}
          value={draft.text}
          editable={!disabled}
          multiline
          style={[s.input, s.json, { color: c.text, borderColor: c.separator }]}
          onChangeText={editJson}
        />
      ) : (
        form.kind === "fields" &&
        form.fields.map((field) => {
          const label = t(`capsule.simulation.fields.${field.key}`, {
            defaultValue: field.key.replaceAll("_", " "),
          });
          const fieldLabel = [label + (field.required ? " *" : ""), field.unit]
            .filter(Boolean)
            .join(" · ");
          if (field.enum || field.type === "boolean") {
            return (
              <Select
                key={field.key}
                label={fieldLabel}
                disabled={disabled}
                value={draft.values[field.key] ?? ""}
                placeholder={t("capsule.simulation.chooseValue")}
                onChange={(value) => edit(field.key, value)}
                options={(field.enum ?? [true, false]).map((value) => ({
                  value: JSON.stringify(value),
                  label:
                    typeof value === "boolean"
                      ? t(`capsule.simulation.${value ? "on" : "off"}`)
                      : typeof value === "number"
                        ? String(value)
                        : t("capsule.simulation.values." + value, {
                            defaultValue: String(value),
                          }),
                }))}
              />
            );
          }
          return (
            <View key={field.key} style={{ gap: 4 }}>
              <Text style={[s.text, { color: c.textSecondary }]}>
                {fieldLabel}
              </Text>
              <TextInput
                accessibilityLabel={fieldLabel}
                value={draft.values[field.key] ?? ""}
                editable={!disabled}
                keyboardType={
                  field.type === "string"
                    ? "default"
                    : "numbers-and-punctuation"
                }
                style={[s.input, { color: c.text, borderColor: c.separator }]}
                onChangeText={(value) => edit(field.key, value)}
              />
            </View>
          );
        })
      )}
      {!compact && form.kind === "fields" && (
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          onPress={switchEditor}
        >
          {t(
            `capsule.simulation.${draft.kind === "json" ? "typedFields" : "advancedJson"}`,
          )}
        </Button>
      )}
      {visibleIssues.map((issue, index) => (
        <Text
          accessibilityRole="alert"
          key={`${issue.path}:${index}`}
          style={[s.text, { color: c.error }]}
        >
          {issue.path ? issue.path.slice(1) + ": " : null}
          {t(`capsule.simulation.validation.${issue.code}`, {
            defaultValue: t("capsule.simulation.validation.schema"),
          })}
        </Text>
      ))}
      {scoped.status === "error" && !visibleIssues.length && (
        <Text accessibilityRole="alert" style={[s.text, { color: c.error }]}>
          {scoped.code === "unavailable"
            ? t("capsule.simulation.deviceUnavailable")
            : scoped.message || t("capsule.simulation.actionFailed")}
        </Text>
      )}
      <Button
        accessibilityLabel={submitLabel}
        variant={destructive ? "danger" : compact ? "secondary" : "primary"}
        size={compact ? "sm" : undefined}
        fullWidth={!compact}
        disabled={disabled}
        loading={state === "loading"}
        onPress={() => {
          void submit();
        }}
      >
        {state === "idle" && submitLabel
          ? submitLabel
          : t(
              `capsule.simulation.${{ idle: "runAction", loading: "running", success: scoped.status === "accepted" ? "commandSent" : "actionSucceeded", error: "tryAgain" }[state]}`,
            )}
      </Button>
    </View>
  );
}
