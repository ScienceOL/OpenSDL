import React, { useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Button, useThemeColors } from "@liyanlabs/plugin-ui";
import {
  isActiveRun,
  type StepState,
  type WorkflowStep,
} from "../../shared/workflow/contract";
import {
  recordedOutcome,
  spectrum,
  stepFacts,
  workflowRunStarter,
  workflowYaml,
} from "../../shared/workflow/presentation";
import type { WorkflowController } from "../../shared/workflow/useWorkflow";
import { useOpenSDLAccess } from "../../shared/hooks/useOpenSDLAccess";
function StepResult({
  step,
  state,
  active,
  position,
}: {
  step: WorkflowStep;
  state?: StepState;
  active: boolean;
  position: number;
}) {
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  const [details, toggle] = useState(false);
  const outcome = recordedOutcome(step, state);
  return (
    <View style={{ gap: 4 }}>
      {position > 0 && (
        <Text
          accessibilityElementsHidden
          style={{ color: c.textSecondary, marginLeft: 16 }}
        >
          ↓
        </Text>
      )}
      <Button
        variant={active || details ? "secondary" : "ghost"}
        onPress={() => toggle(!details)}
      >
        {position + 1}. {step.label || t(`workflow.kind.${step.kind}`)}
        {state ? ` · ${t(`workflow.status.${state.status}`)}` : ""}
      </Button>
      {details && (
        <View style={{ gap: 5, padding: 8 }}>
          {stepFacts(step).map(([key, val]) => (
            <Text selectable key={key} style={{ color: c.textSecondary }}>
              {t(`workflow.studio.${key}`, { defaultValue: key })}: {val}
            </Text>
          ))}
          {outcome.sent && (
            <Text style={{ color: c.textSecondary }}>{t("workflow.sent")}</Text>
          )}
          {outcome.status && !outcome.sent && (
            <Text style={{ color: c.text }}>
              {t(`workflow.studio.commandStatus.${outcome.status}`)}
            </Text>
          )}
          {outcome.error && (
            <Text style={{ color: c.error }}>{outcome.error}</Text>
          )}
          {outcome.measurements.map(([key, val]) => (
            <Text selectable key={key} style={{ color: c.text }}>
              {t(`workflow.studio.${key}`, { defaultValue: key })}: {val}
            </Text>
          ))}
          {state?.error_code && (
            <Text accessibilityRole="alert" style={{ color: c.error }}>
              {t(`workflow.studio.issue.${state.error_code}`, {
                defaultValue: t("workflow.stepError"),
              })}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}
export function WorkflowRun({
  controller,
}: {
  controller: WorkflowController;
}) {
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  const access = useOpenSDLAccess();
  const { run } = controller;
  const [yamlRunId, setYamlRunId] = useState<string>();
  const value =
    run.snapshot?.run.workflow_id === controller.saved?.id
      ? run.snapshot
      : null;
  const runStarter = workflowRunStarter(value?.run);
  return (
    <View style={{ gap: 12, minWidth: 0 }}>
      <Text style={{ color: c.text, fontWeight: "600" }}>
        {t("workflow.run")}
      </Text>
      {access.canOperate && run.attempt && (
        <View style={{ gap: 8 }}>
          <Text style={{ color: c.text }}>
            {t(run.busy ? "workflow.starting" : "workflow.uncertain")}
          </Text>
          <Button disabled={run.busy} onPress={() => void run.recover()}>
            {t("workflow.recover")}
          </Button>
        </View>
      )}
      {run.error && (
        <Text accessibilityRole="alert" style={{ color: c.error }}>
          {t(`workflow.error.${run.error}`)}
        </Text>
      )}
      {value && (
        <>
          <Text style={{ color: c.text }}>
            {value.definition.title} ·{" "}
            {t(`workflow.studio.${value.run.target ?? "laboratory"}`)}
          </Text>
          <View
            style={{
              backgroundColor: c.surfaceRaised,
              padding: 12,
              flexDirection: "row",
              flexWrap: "wrap",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Text style={{ color: c.text, fontWeight: "600" }}>
              {t(`workflow.status.${value.run.status}`)}
            </Text>
            <Text style={{ color: c.textSecondary }}>
              {value.steps.filter((step) => step.status === "succeeded").length}
              /{value.definition.steps.length}
            </Text>
          </View>
          {Boolean(runStarter) && (
            <Text
              testID="workflow-run-starter"
              style={{ color: c.textSecondary }}
            >
              {t("workflow.startedBy", { name: runStarter })}
            </Text>
          )}
          <Button
            variant="ghost"
            onPress={() =>
              setYamlRunId(
                yamlRunId === value.run.id ? undefined : value.run.id,
              )
            }
          >
            {t("workflow.studio.runYaml")}
          </Button>
          {yamlRunId === value.run.id && (
            <Text selectable style={{ color: c.textSecondary }}>
              {workflowYaml(value.definition)}
            </Text>
          )}
          {value.definition.steps.map((step, position) => (
            <StepResult
              key={step.id}
              step={step}
              position={position}
              state={value.steps[position]}
              active={
                isActiveRun(value.run) && value.run.current_step_id === step.id
              }
            />
          ))}
          {spectrum(value.steps).map((point) => (
            <Text key={point.id} style={{ color: c.text }}>
              {point.wavelength} nm · {point.absorbance.toFixed(3)} AU
            </Text>
          ))}
          {access.canOperate && value.run.status === "awaiting_confirmation" && (
            <Button
              loading={run.busy}
              disabled={run.busy}
              onPress={() => void run.control("confirm")}
            >
              {t(run.busy ? "workflow.working" : "workflow.confirm")}
            </Button>
          )}
          {access.canOperate && isActiveRun(value.run) && (
            <Button
              loading={run.busy}
              disabled={run.busy}
              onPress={() => void run.control("stop")}
            >
              {t(run.busy ? "workflow.working" : "workflow.stop")}
            </Button>
          )}
          {run.error && (
            <Button onPress={() => void run.recover()}>
              {t("workflow.refresh")}
            </Button>
          )}
          <Text style={{ color: c.textSecondary }}>
            {t("workflow.stopHint")}
          </Text>
        </>
      )}
      {!value &&
        controller.definition.steps.map((step, position) => (
          <StepResult
            key={step.id}
            step={step}
            position={position}
            active={false}
          />
        ))}
      {controller.recent.map((item) => {
        const itemStarter = workflowRunStarter(item);
        return (
          <Button
            key={item.id}
            variant="secondary"
            disabled={run.busy}
            onPress={() => void run.select(item.id)}
          >
            {new Date(item.created_at).toLocaleString()} ·{" "}
            {t(`workflow.status.${item.status}`)}
            {itemStarter
              ? ` · ${t("workflow.startedBy", { name: itemStarter })}`
              : ""}
          </Button>
        );
      })}
    </View>
  );
}
