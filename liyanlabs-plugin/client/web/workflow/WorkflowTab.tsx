import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Braces,
  ChevronDown,
  LoaderCircle,
  Plus,
  RefreshCw,
} from "lucide-react";
import {
  Button,
  StatefulButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@liyanlabs/plugin-ui";
import {
  AnimatedTabs,
  AnimatedTabsList,
  AnimatedTabsTrigger,
} from "../AnimatedTabs";
import { formatWorkflowTargetLabel } from "../../shared/workflow/executionTarget";
import {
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
  isActiveRun,
  type StepKind,
  type Target,
} from "../../shared/workflow/contract";
import {
  recordedOutcome,
  stepFacts,
  unsavedWorkflowPrompt,
  workflowRunStarter,
  workflowYaml,
} from "../../shared/workflow/presentation";
import { SharedLaboratoryWaitingCard } from "../SharedLaboratoryWaitingCard";
import { WorkflowStepCard } from "./WorkflowStepCard";
import { WorkflowGraph } from "./WorkflowGraph";
import { WorkflowResults } from "./WorkflowResults";

const kinds: StepKind[] = [
  "device_action",
  "wait_duration",
  "wait_state",
  "manual_confirm",
];

export type { EmbeddedWorkflowTabProps, WorkflowTabProps };

export function WorkflowTab(props: WorkflowTabProps) {
  const { t } = useTranslation();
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
  const [selected, selectStep] = useState<string>();
  const [yaml, setYaml] = useState(false);
  const [edit, setEdit] = useState(false);
  const [history, setHistory] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(true);
  useEffect(() => {
    if (!access.canManage && edit) {
      setEdit(false);
    }
  }, [access.canManage, edit]);
  const snapshot =
    controller.run.snapshot?.run.workflow_id === controller.saved?.id
      ? controller.run.snapshot
      : null;
  const active = snapshot && isActiveRun(snapshot.run);
  const showRun = snapshot && (active || history);
  const definition = showRun ? snapshot.definition : controller.definition;
  const states = showRun ? snapshot.steps : [];
  const activeStepId = active ? snapshot.run.current_step_id : undefined;
  const position = definition.steps.findIndex((step) => step.id === selected);
  const step = definition.steps[position];
  const state = states[position];
  const outcome = step && recordedOutcome(step, state);
  const displayTarget = showRun
    ? (snapshot.run.target ?? "laboratory")
    : executionTarget.target;
  const targetBadgeLabel = formatWorkflowTargetLabel({
    target: displayTarget,
    laboratoryName: executionTarget.laboratoryName,
    historicalRun: Boolean(showRun && !active),
    translate: t,
  });
  const feedback = controller.run.error ?? controller.error;
  const completed = states.filter((item) => item.status === "succeeded").length;
  async function openNewDraft() {
    if (await controller.select()) {
      setHistory(false);
      setEdit(true);
      selectStep(undefined);
    }
  }
  async function openDraft(draftId: string) {
    if (await controller.select(draftId)) {
      setHistory(false);
      setEdit(false);
      selectStep(undefined);
    }
  }
  async function run() {
    const check = await controller.checkDraft();
    if (check && check.issues.length === 0) {
      setEdit(false);
      if (await controller.run.start(check)) setHistory(true);
    }
  }
  const headerActions = (
    <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
      {access.canOperate && canSwitchTarget && !showRun ? (
        <AnimatedTabs
          value={executionTarget.target}
          onValueChange={(nextTarget) => {
            if (nextTarget === "laboratory" || nextTarget === "simulation") {
              setTarget(nextTarget as Target);
            }
          }}
        >
          <AnimatedTabsList
            size="xs"
            data-testid="workflow-target-switcher"
            aria-label={t("workflow.studio.targetLabel")}
          >
            <AnimatedTabsTrigger value="laboratory">
              {t("workflow.studio.laboratory")}
            </AnimatedTabsTrigger>
            <AnimatedTabsTrigger value="simulation">
              {t("workflow.studio.simulation")}
            </AnimatedTabsTrigger>
          </AnimatedTabsList>
        </AnimatedTabs>
      ) : !embedded && (executionTarget.ready || showRun) ? (
        <span
          data-testid="workflow-target-badge"
          data-target={displayTarget}
          className="osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-muted/50 osdl:px-2 osdl:py-1 osdl:text-xs osdl:font-medium osdl:text-muted-foreground"
        >
          <span
            aria-hidden="true"
            className={`osdl:size-1.5 osdl:rounded-full ${
              controller.labAvailable === true
                ? "osdl:bg-emerald-500"
                : "osdl:bg-muted-foreground/45"
            }`}
          />
          <span className="osdl:max-w-[200px] osdl:truncate">
            {targetBadgeLabel}
          </span>
        </span>
      ) : null}
      {active ? (
        access.canOperate ? (
          <StatefulButton
            variant="outline"
            size="sm"
            state={controller.run.busy ? "loading" : "idle"}
            loadingText={t("workflow.working")}
            onClick={() => void controller.run.control("stop")}
          >
            {t("workflow.stop")}
          </StatefulButton>
        ) : null
      ) : showRun ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setHistory(false);
            selectStep(undefined);
          }}
        >
          {t("workflow.studio.backToDraft")}
        </Button>
      ) : access.canOperate ? (
        <StatefulButton
          size="sm"
          state={controller.busy || controller.run.busy ? "loading" : "idle"}
          loadingText={t("workflow.checking")}
          disabled={
            !controller.definition.steps.length ||
            !!controller.run.attempt ||
            controller.labAvailable !== true
          }
          onClick={() => void run()}
        >
          {t("workflow.start")}
        </StatefulButton>
      ) : null}
    </div>
  );

  const closeGuardBanner = controller.closeRequested ? (
    <section
      role="alertdialog"
      aria-label={t("workflow.unsaved")}
      className={
        embedded
          ? "osdl:space-y-2.5 osdl:rounded-sm osdl:border osdl:border-amber-500/30 osdl:bg-amber-500/10 osdl:px-4 osdl:py-3"
          : "osdl:shrink-0 osdl:space-y-2.5 osdl:border-b osdl:border-amber-500/30 osdl:bg-amber-500/10 osdl:px-4 osdl:py-3"
      }
    >
      <p className="osdl:text-sm osdl:font-medium">
        {unsavedWorkflowPrompt(controller.pendingSelection, t)}
      </p>
      <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
        {access.canManage && (
          <Button
            size="sm"
            variant="default"
            disabled={controller.busy}
            onClick={() => void controller.resolveClose("save")}
          >
            {t("workflow.save")}
          </Button>
        )}
        <Button
          size="sm"
          variant="destructive"
          disabled={controller.busy}
          onClick={() => void controller.resolveClose("discard")}
        >
          {t("workflow.discard")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={controller.busy}
          onClick={() => void controller.resolveClose("cancel")}
        >
          {t("workflow.cancel")}
        </Button>
      </div>
    </section>
  ) : null;

  const runStarter = showRun ? workflowRunStarter(snapshot.run) : "";

  const runStatusBar = showRun ? (
    <div
      className={
        embedded
          ? "osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-2 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:px-4 osdl:py-2.5"
          : "osdl:mx-auto osdl:flex osdl:w-full osdl:max-w-3xl osdl:shrink-0 osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-2 osdl:px-4 osdl:py-2"
      }
    >
      <div
        role="status"
        className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2 osdl:text-sm"
      >
        <span className="osdl:font-medium">
          {t(`workflow.status.${snapshot.run.status}`)}
        </span>
        <span className="osdl:font-mono osdl:text-xs osdl:text-muted-foreground">
          {completed}/{states.length}
        </span>
        {runStarter && (
          <span
            data-testid="workflow-run-starter"
            className="osdl:text-xs osdl:text-muted-foreground"
          >
            {t("workflow.startedBy", { name: runStarter })}
          </span>
        )}
      </div>
      {access.canOperate && snapshot.run.status === "awaiting_confirmation" && (
        <StatefulButton
          size="sm"
          state={controller.run.busy ? "loading" : "idle"}
          loadingText={t("workflow.working")}
          onClick={() => void controller.run.control("confirm")}
        >
          {t("workflow.confirm")}
        </StatefulButton>
      )}
    </div>
  ) : null;

  const headerTitle = (
    <div className="osdl:min-w-0">
      <p className="osdl:mb-0.5 osdl:text-xs osdl:text-muted-foreground">
        {t("workflow.title")}
      </p>
      <h2 className="osdl:truncate osdl:text-base osdl:font-semibold">
        {definition.title || t("workflow.untitled")}
      </h2>
    </div>
  );

  const workflowBody = (
    <>
      {controller.labAvailable === false ? (
        <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-2">
          <p role="status" className="osdl:text-sm osdl:text-muted-foreground">
            {executionTarget.simulationStopped
              ? t("workflow.studio.startSimulationHint")
              : t("workflow.labUnavailable")}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void controller.refreshDevices()}
          >
            {t("workflow.refresh")}
          </Button>
        </div>
      ) : null}
      <section className="osdl:border-b osdl:border-border osdl:pb-3">
        <div className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-2">
          <button
            type="button"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((open) => !open)}
            className="osdl:flex osdl:cursor-pointer osdl:items-center osdl:gap-1.5 osdl:text-xs osdl:text-muted-foreground hover:osdl:text-foreground"
          >
            <ChevronDown
              aria-hidden
              className={`osdl:size-3.5 osdl:transition-transform ${historyOpen ? "osdl:rotate-180" : ""}`}
            />
            <span>{t("workflow.studio.history")}</span>
            {controller.page.drafts.length > 0 && (
              <span className="osdl:rounded-sm osdl:bg-muted osdl:px-1.5 osdl:py-0.5 osdl:font-mono osdl:text-[11px] osdl:text-foreground">
                {controller.page.drafts.length}
              </span>
            )}
          </button>
          <Button
            size="sm"
            variant="ghost"
            disabled={controller.busy}
            aria-label={t("workflow.refresh")}
            onClick={() => void controller.refresh()}
          >
            <RefreshCw className="osdl:size-3.5" />
            {t("workflow.refresh")}
          </Button>
        </div>
        {historyOpen && (
          <div className="osdl:mt-2 osdl:flex osdl:max-h-28 osdl:flex-wrap osdl:gap-1.5 osdl:overflow-y-auto">
            {access.canManage && (
              <Button
                size="sm"
                variant="outline"
                disabled={controller.busy}
                onClick={() => void openNewDraft()}
              >
                <Plus className="osdl:size-3.5" />
                {t("workflow.new")}
              </Button>
            )}
            {controller.page.drafts.map((item) => {
              const isCurrent = item.id === controller.saved?.id;
              return (
                <Button
                  key={item.id}
                  size="sm"
                  variant={isCurrent ? "secondary" : "ghost"}
                  aria-current={isCurrent ? "true" : undefined}
                  disabled={controller.busy}
                  onClick={() => void openDraft(item.id)}
                >
                  {item.title || t("workflow.untitled")}
                </Button>
              );
            })}
            {controller.page.next_before && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void controller.list(true)}
              >
                {t("workflow.nextPage")}
              </Button>
            )}
            {controller.recent.map((item) => {
              const itemStarter = workflowRunStarter(item);
              return (
                <Button
                  key={item.id}
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEdit(false);
                    selectStep(undefined);
                    void controller.run.select(item.id).then((opened) => {
                      if (opened) setHistory(true);
                    });
                  }}
                >
                  {new Date(item.created_at).toLocaleTimeString()} ·{" "}
                  {t(`workflow.status.${item.status}`)}
                  {itemStarter
                    ? ` · ${t("workflow.startedBy", { name: itemStarter })}`
                    : ""}
                </Button>
              );
            })}
          </div>
        )}
      </section>
      <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-2">
        <h3 className="osdl:text-sm osdl:font-semibold">
          {t("workflow.studio.graph")}
        </h3>
        <div className="osdl:flex osdl:gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={yaml}
            onClick={() => setYaml(!yaml)}
          >
            <Braces className="osdl:size-3.5" /> YAML
          </Button>
          {access.canManage && !showRun && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={edit}
              onClick={() => setEdit(!edit)}
            >
              {t("workflow.studio.edit")}
            </Button>
          )}
        </div>
      </div>
      {feedback && (
        <p role="alert" className="osdl:text-sm osdl:text-destructive">
          {t(`workflow.error.${feedback}`)}
        </p>
      )}
      {access.canOperate && controller.run.attempt && !controller.run.busy && (
        <Button
          variant="outline"
          onClick={() =>
            void controller.run.recover().then((opened) => {
              if (opened) setHistory(true);
            })
          }
        >
          {t("workflow.recover")}
        </Button>
      )}
      {controller.check?.issues.length ? (
        <p role="alert" className="osdl:text-sm osdl:text-destructive">
          {t("workflow.studio.checkIssues", {
            count: controller.check.issues.length,
          })}
        </p>
      ) : null}
      {access.canManage && edit && !showRun && (
        <div className="osdl:space-y-2">
          <Input
            value={controller.definition.title}
            aria-label={t("workflow.name")}
            placeholder={t("workflow.name")}
            disabled={controller.busy}
            onChange={(event) =>
              controller.change({
                ...controller.definition,
                title: event.target.value,
              })
            }
          />
          <Select
            onValueChange={(kind) => {
              const next = createStep(kind as StepKind);
              controller.change({
                ...controller.definition,
                steps: [...controller.definition.steps, next],
              });
              selectStep(next.id);
            }}
            key={controller.definition.steps.length}
            disabled={
              controller.busy || controller.definition.steps.length >= 128
            }
          >
            <SelectTrigger aria-label={t("workflow.add")}>
              <Plus className="osdl:size-4" />
              <SelectValue placeholder={t("workflow.add")} />
            </SelectTrigger>
            <SelectContent>
              {kinds.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {t(`workflow.kind.${kind}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {yaml ? (
        <pre className="osdl:overflow-auto osdl:rounded-sm osdl:bg-muted osdl:p-3 osdl:text-xs">
          {workflowYaml(definition)}
        </pre>
      ) : (
        <>
          {!definition.steps.length && (
            <p className="osdl:text-sm osdl:text-muted-foreground">
              {t("workflow.studio.empty")}
            </p>
          )}
          <WorkflowGraph
            steps={definition.steps}
            states={states}
            active={activeStepId}
            selected={step?.id}
            follow={!step}
            select={selectStep}
            detail={
              step &&
              (access.canManage && edit && !showRun ? (
                <WorkflowStepCard
                  key={`${controller.editorEpoch}:${step.id}`}
                  step={step}
                  position={position}
                  total={definition.steps.length}
                  devices={controller.devices}
                  disabled={controller.busy}
                  onChange={(next) =>
                    controller.change(replaceStep(controller.definition, next))
                  }
                  onMove={(id, direction) =>
                    controller.change(
                      moveStep(controller.definition, id, direction),
                    )
                  }
                  onDelete={(id) => {
                    controller.change({
                      ...controller.definition,
                      steps: controller.definition.steps.filter(
                        (item) => item.id !== id,
                      ),
                    });
                    selectStep(undefined);
                  }}
                  markInput={controller.markInput}
                  inputs={controller.inputs}
                />
              ) : (
                <section className="osdl:my-1 osdl:space-y-2 osdl:rounded-sm osdl:bg-muted/50 osdl:px-3 osdl:py-3">
                  <h4 className="osdl:text-sm osdl:font-semibold">
                    {step.label || t(`workflow.kind.${step.kind}`)}
                  </h4>
                  <dl className="osdl:space-y-1 osdl:text-xs">
                    {stepFacts(step).map(([key, value]) => (
                      <div
                        className="osdl:flex osdl:justify-between osdl:gap-2"
                        key={key}
                      >
                        <dt className="osdl:text-muted-foreground">
                          {t(`workflow.studio.${key}`, {
                            defaultValue: key,
                          })}
                        </dt>
                        <dd className="osdl:break-all osdl:text-right">
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {outcome?.sent && (
                    <p className="osdl:text-xs">{t("workflow.sent")}</p>
                  )}
                  {outcome?.status && !outcome.sent && (
                    <p className="osdl:text-xs">
                      {t(`workflow.studio.commandStatus.${outcome.status}`)}
                    </p>
                  )}
                  {outcome?.error && (
                    <p className="osdl:text-xs osdl:text-destructive">
                      {outcome.error}
                    </p>
                  )}
                  {outcome?.measurements.map(([key, value]) => (
                    <p
                      className="osdl:flex osdl:justify-between osdl:gap-2 osdl:text-xs"
                      key={key}
                    >
                      <span className="osdl:text-muted-foreground">
                        {t(`workflow.studio.${key}`, { defaultValue: key })}
                      </span>
                      <span className="osdl:break-all osdl:text-right">
                        {value}
                      </span>
                    </p>
                  ))}
                  {state?.error_code && (
                    <p
                      role="alert"
                      className="osdl:text-xs osdl:text-destructive"
                    >
                      {t(`workflow.studio.issue.${state.error_code}`, {
                        defaultValue: t("workflow.stepError"),
                      })}
                    </p>
                  )}
                </section>
              ))
            }
          />
        </>
      )}
      {showRun && <WorkflowResults steps={states} />}
      {access.canManage && edit && !showRun && (
        <StatefulButton
          size="sm"
          variant="outline"
          state={controller.saveState}
          loadingText={t("workflow.saving")}
          successText={t("workflow.saved")}
          errorText={t("workflow.failed")}
          disabled={controller.busy}
          onClick={() => void controller.save()}
        >
          {t("workflow.save")}
        </StatefulButton>
      )}
    </>
  );

  if (embedded) {
    return (
      <div
        data-testid="workflow-tab"
        data-embedded="true"
        className="osdl:mx-auto osdl:flex osdl:w-full osdl:max-w-7xl osdl:flex-col osdl:gap-4 osdl:px-4 osdl:py-5 osdl:@[760px]/laboratory:px-6"
      >
        <section className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-3 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:px-4 osdl:py-3">
          {headerTitle}
          {headerActions}
        </section>
        {closeGuardBanner}
        {runStatusBar}
        <div className="osdl:space-y-4 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:p-4">
          {workflowBody}
        </div>
      </div>
    );
  }

  if (sharedViewState && sharedViewState !== "running") {
    return (
      <div
        data-testid="workflow-tab"
        className="osdl:flex osdl:h-full osdl:min-h-0 osdl:flex-col osdl:overflow-hidden osdl:bg-background osdl:text-foreground"
      >
        {sharedViewState === "offline" || sharedViewState === "disconnected" ? (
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
          <div className="osdl:flex osdl:min-h-[320px] osdl:w-full osdl:flex-1 osdl:items-center osdl:justify-center osdl:p-6">
            <div
              role="status"
              className="osdl:flex osdl:items-center osdl:gap-2 osdl:text-sm osdl:text-muted-foreground"
            >
              <LoaderCircle
                aria-hidden="true"
                className="osdl:size-4 osdl:motion-safe:animate-spin"
              />
              {t("laboratories.shared.connecting")}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="workflow-tab"
      className="osdl:flex osdl:h-full osdl:min-h-0 osdl:flex-col osdl:overflow-hidden osdl:bg-background osdl:text-foreground"
    >
      <header className="osdl:flex osdl:shrink-0 osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-3 osdl:border-b osdl:border-border osdl:px-4 osdl:py-3">
        {headerTitle}
        {headerActions}
      </header>
      {closeGuardBanner}
      {runStatusBar}
      <main className="custom-scrollbar osdl:min-h-0 osdl:flex-1 osdl:overflow-y-auto">
        <div className="osdl:mx-auto osdl:w-full osdl:max-w-3xl osdl:space-y-4 osdl:px-4 osdl:py-4">
          {workflowBody}
        </div>
      </main>
    </div>
  );
}
