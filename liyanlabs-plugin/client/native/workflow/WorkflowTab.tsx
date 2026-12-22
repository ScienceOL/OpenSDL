import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useTranslation } from "react-i18next";
import {
  Button,
  Input,
  CapsuleContentViewport,
  SegmentedControl,
  useThemeColors,
} from "@liyanlabs/plugin-ui";
import { formatWorkflowTargetLabel } from "../../shared/workflow/executionTarget";
import {
  isEmbeddedWorkflowProps,
  useWorkflowSurface,
  type EmbeddedWorkflowTabProps,
  type WorkflowTabProps,
} from "../../shared/workflow/useWorkflowSurface";
import { useOpenSDLAccess } from "../../shared/hooks/useOpenSDLAccess";
import {
  createStep,
  moveStep,
  replaceStep,
} from "../../shared/workflow/editor";
import {
  unsavedWorkflowPrompt,
  workflowYaml,
} from "../../shared/workflow/presentation";
import {
  isActiveRun,
  type StepKind,
  type Target,
  type WorkflowStep,
} from "../../shared/workflow/contract";
import { WorkflowStepCard } from "./WorkflowStepCard";
import { WorkflowRun } from "./WorkflowRun";
import { SharedLaboratoryWaitingCard } from "../SharedLaboratoryWaitingCard";
const kinds: StepKind[] = [
  "device_action",
  "wait_duration",
  "wait_state",
  "manual_confirm",
];

export type { EmbeddedWorkflowTabProps, WorkflowTabProps };

export function WorkflowTab(props: WorkflowTabProps) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();
  const access = useOpenSDLAccess();
  const {
    embedded,
    canSwitchTarget,
    executionTarget,
    controller,
    setTarget,
    sharedViewState,
    sharedBusy,
    refreshSharedSurface,
  } = useWorkflowSurface(props);
  const [yaml, setYaml] = useState(false);
  const [editing, setEditing] = useState(false);
  const [width, setWidth] = useState(0);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    if (controller.closeRequested)
      scroll.current?.scrollTo({ y: 0, animated: true });
  }, [controller.closeRequested]);
  useEffect(() => {
    if (!access.canManage && editing) {
      setEditing(false);
    }
  }, [access.canManage, editing]);
  const { change, definition } = controller;
  const running = controller.run.snapshot
    ? isActiveRun(controller.run.snapshot.run)
    : false;
  const executionBlocked = !running && !executionTarget.ready;
  const activeTarget =
    running && controller.run.snapshot?.run.target
      ? controller.run.snapshot.run.target
      : executionTarget.target;
  const targetLabel = formatWorkflowTargetLabel({
    target: activeTarget,
    laboratoryName: executionTarget.laboratoryName,
    historicalRun: false,
    translate,
  });
  const changeStep = useCallback(
    (step: WorkflowStep) => change(replaceStep(definition, step)),
    [change, definition],
  );
  const move = useCallback(
    (id: string, direction: -1 | 1) =>
      change(moveStep(definition, id, direction)),
    [change, definition],
  );
  const remove = useCallback(
    (id: string) =>
      change({
        ...definition,
        steps: definition.steps.filter((step) => step.id !== id),
      }),
    [change, definition],
  );
  async function openNewDraft() {
    if (await controller.select()) setEditing(true);
  }
  async function openDraft(draftId: string) {
    if (await controller.select(draftId)) setEditing(false);
  }
  const content = (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1 }}
    >
      <ScrollView
        ref={scroll}
        testID="workflow-tab"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{
          padding: width >= 700 ? 24 : 16,
          gap: 16,
          paddingBottom: 24,
          width: "100%",
          maxWidth: 960,
          alignSelf: "center",
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ color: colors.text, fontSize: 20, fontWeight: "600" }}
        >
          {translate("workflow.title")}
        </Text>
        <Text style={{ color: colors.text, fontWeight: "600" }}>
          {definition.title || translate("workflow.untitled")}
        </Text>
        {access.canOperate && canSwitchTarget && !running ? (
          <View testID="workflow-target-switcher">
            <SegmentedControl<Target>
              segments={[
                {
                  value: "laboratory",
                  label: translate("workflow.studio.laboratory"),
                },
                {
                  value: "simulation",
                  label: translate("workflow.studio.simulation"),
                },
              ]}
              value={executionTarget.target}
              onChange={setTarget}
            />
          </View>
        ) : !embedded && (executionTarget.ready || running) ? (
          <View
            testID="workflow-target-badge"
            style={{
              alignSelf: "flex-start",
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: colors.separator,
              backgroundColor: colors.surface,
            }}
          >
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 12,
                fontWeight: "500",
              }}
            >
              {targetLabel}
            </Text>
          </View>
        ) : null}
        {executionTarget.ready ? (
          <Text style={{ color: colors.text }}>
            {controller.labAvailable === true
              ? translate("workflow.labOnline")
              : executionTarget.simulationStopped &&
                  controller.labAvailable === false
                ? translate("workflow.studio.startSimulationHint")
                : translate("workflow.labUnavailable")}
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {access.canManage && (
            <Button
              disabled={controller.busy}
              onPress={() => void openNewDraft()}
            >
              {translate("workflow.new")}
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={controller.busy}
            onPress={() => void controller.refresh()}
          >
            {translate("workflow.refresh")}
          </Button>
        </View>
        {controller.page.drafts.map((draft) => (
          <Button
            key={draft.id}
            variant={
              draft.id === controller.saved?.id ? "primary" : "secondary"
            }
            disabled={controller.busy}
            onPress={() => void openDraft(draft.id)}
          >
            {draft.title || translate("workflow.untitled")}
          </Button>
        ))}
        {controller.page.next_before && (
          <Button onPress={() => void controller.list(true)}>
            {translate("workflow.nextPage")}
          </Button>
        )}
        {controller.closeRequested && (
          <View
            accessibilityRole="alert"
            style={{
              padding: 12,
              gap: 8,
              borderWidth: 1,
              borderColor: colors.separator,
            }}
          >
            <Text style={{ color: colors.text }}>
              {unsavedWorkflowPrompt(controller.pendingSelection, translate)}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {access.canManage && (
                <Button
                  variant="primary"
                  disabled={controller.busy}
                  onPress={() => void controller.resolveClose("save")}
                >
                  {translate("workflow.save")}
                </Button>
              )}
              <Button
                variant="danger"
                disabled={controller.busy}
                onPress={() => void controller.resolveClose("discard")}
              >
                {translate("workflow.discard")}
              </Button>
              <Button
                variant="ghost"
                disabled={controller.busy}
                onPress={() => void controller.resolveClose("cancel")}
              >
                {translate("workflow.cancel")}
              </Button>
            </View>
          </View>
        )}
        {controller.error && (
          <Text accessibilityRole="alert" style={{ color: colors.error }}>
            {translate(`workflow.error.${controller.error}`)}
          </Text>
        )}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {access.canManage && (
            <Button variant="ghost" onPress={() => setEditing(!editing)}>
              {translate("workflow.studio.edit")}
            </Button>
          )}
          <Button variant="ghost" onPress={() => setYaml(!yaml)}>
            YAML
          </Button>
        </View>
        {yaml && (
          <Text selectable style={{ color: colors.textSecondary }}>
            {workflowYaml(definition)}
          </Text>
        )}
        {access.canManage && editing && (
          <>
            <Input
              label={`${translate("workflow.name")}${controller.dirty ? " *" : ""}`}
              accessibilityLabel={translate("workflow.name")}
              value={controller.definition.title}
              editable={!controller.busy}
              onChangeText={(title) =>
                controller.change({ ...controller.definition, title })
              }
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {kinds.map((kind) => (
                <Button
                  key={kind}
                  variant="secondary"
                  disabled={
                    controller.busy || controller.definition.steps.length >= 128
                  }
                  onPress={() =>
                    controller.change({
                      ...controller.definition,
                      steps: [...controller.definition.steps, createStep(kind)],
                    })
                  }
                >
                  {translate("workflow.add")}{" "}
                  {translate(`workflow.kind.${kind}`)}
                </Button>
              ))}
            </View>
            <Text style={{ color: colors.textSecondary }}>
              {translate("workflow.draftHint")}
            </Text>
            {controller.definition.steps.map((step, position) => (
              <WorkflowStepCard
                key={`${controller.editorEpoch}:${step.id}`}
                step={step}
                position={position}
                total={controller.definition.steps.length}
                devices={controller.devices}
                disabled={controller.busy}
                onChange={changeStep}
                onMove={move}
                onDelete={remove}
                markInput={controller.markInput}
                inputs={controller.inputs}
              />
            ))}
          </>
        )}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {access.canManage && (
            <Button
              loading={controller.saveState === "loading"}
              disabled={controller.busy}
              onPress={() => void controller.save()}
            >
              {translate(
                controller.saveState === "success"
                  ? "workflow.saved"
                  : controller.saveState === "loading"
                    ? "workflow.saving"
                    : "workflow.save",
              )}
            </Button>
          )}
          {access.canOperate && (
            <Button
              loading={controller.busy}
              disabled={
                controller.busy ||
                !!controller.run.attempt ||
                running ||
                executionBlocked
              }
              onPress={() => void controller.checkDraft()}
            >
              {translate(
                controller.busy ? "workflow.checking" : "workflow.check",
              )}
            </Button>
          )}
          {controller.saved && (
            <Button
              variant="secondary"
              disabled={controller.busy}
              onPress={() => void controller.select(controller.saved?.id)}
            >
              {translate("workflow.reload")}
            </Button>
          )}
        </View>
        {controller.check && (
          <View style={{ gap: 8 }}>
            <Text style={{ color: colors.text }}>
              {translate("workflow.checked", {
                revision: controller.check.revision,
              })}
            </Text>
            {controller.check.issues.map((issue, index) => (
              <Text
                accessibilityRole="alert"
                style={{ color: colors.error }}
                key={index}
              >
                {issue.path}: {issue.code}
              </Text>
            ))}
            {access.canOperate && (
              <Button
                loading={controller.run.busy}
                disabled={
                  controller.run.busy ||
                  !!controller.run.attempt ||
                  running ||
                  executionBlocked ||
                  controller.check.issues.length > 0
                }
                onPress={() => void controller.run.start(controller.check!)}
              >
                {translate(
                  controller.run.busy ? "workflow.starting" : "workflow.start",
                )}
              </Button>
            )}
          </View>
        )}
        <WorkflowRun controller={controller} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
  if (isEmbeddedWorkflowProps(props)) return content;
  if (sharedViewState && sharedViewState !== "running") {
    return (
      <CapsuleContentViewport enabled={props.active}>
        <View testID="workflow-tab" style={{ flex: 1, padding: 16 }}>
          {sharedViewState === "offline" ||
          sharedViewState === "disconnected" ? (
            <SharedLaboratoryWaitingCard
              reason={sharedViewState}
              ownerName={access.ownerName}
              deviceName={access.deviceName}
              teamName={access.teamName}
              shareName={access.shareName}
              busy={sharedBusy}
              onRefresh={
                sharedViewState === "disconnected"
                  ? refreshSharedSurface
                  : undefined
              }
            />
          ) : (
            <View
              style={{
                flex: 1,
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                padding: 24,
              }}
            >
              <ActivityIndicator
                color={colors.accent}
                accessibilityLabel={translate("laboratories.shared.connecting")}
              />
              <Text style={{ color: colors.textSecondary }}>
                {translate("laboratories.shared.connecting")}
              </Text>
            </View>
          )}
        </View>
      </CapsuleContentViewport>
    );
  }
  return (
    <CapsuleContentViewport enabled={props.active}>
      {content}
    </CapsuleContentViewport>
  );
}
