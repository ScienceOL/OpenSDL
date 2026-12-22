import { useState, type KeyboardEvent, type ReactNode } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { instrumentName } from "../../shared/core/simulationSceneDisplay";
import {
  buildLiveTwinMetadataRows,
  buildLiveTwinTelemetryRows,
  formatMeters,
  formatTenths,
  formatYawDegrees,
} from "../../shared/core/liveLabPresentation";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import type {
  SelectedSimulationTarget,
  SimulationLifecycleState,
  SimulationTargetPose,
} from "../../shared/core/simulationSelection";
import { instrumentShortcuts } from "../../shared/core/instrumentShortcuts";
import { useTranslation } from "react-i18next";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@liyanlabs/plugin-ui";
import { simulationInspectorActions } from "../../shared/core/osdlSimulation";
import type { SceneVector } from "../../shared/hooks/useSimulationEnvironment";
import {
  SimulationActionForm,
  type SimulationActionFormProps,
} from "./SimulationActionForm";

const DEG_TO_RAD = Math.PI / 180;
const QUICK_ROTATE_DEGREES = [-90, -15, 15, 90] as const;

type TransformFieldKey = "positionX" | "positionZ" | "yaw";

interface TransformDraft {
  key: string;
  positionX: string;
  positionZ: string;
  yaw: string;
}

const TRANSFORM_FIELDS: readonly {
  field: TransformFieldKey;
  labelKey: string;
}[] = [
  { field: "positionX", labelKey: "capsule.simulation.transform.positionX" },
  { field: "positionZ", labelKey: "capsule.simulation.transform.positionZ" },
  { field: "yaw", labelKey: "capsule.simulation.transform.yawDeg" },
];

function buildTransformDraft(pose: SimulationTargetPose): TransformDraft {
  const positionX = formatMeters(pose.position[0]);
  const positionZ = formatMeters(pose.position[2]);
  const yaw = formatYawDegrees(pose.rotation[1]);
  return {
    key: `${positionX}|${positionZ}|${yaw}`,
    positionX,
    positionZ,
    yaw,
  };
}

function PoseSummary({ pose }: { pose: SimulationTargetPose }) {
  const { t: translate } = useTranslation();
  const values: Record<TransformFieldKey, string> = {
    positionX: formatMeters(pose.position[0]),
    positionZ: formatMeters(pose.position[2]),
    yaw: formatYawDegrees(pose.rotation[1]),
  };
  return (
    <section
      aria-label={translate("capsule.simulation.transform.title")}
      className="osdl:space-y-2 osdl:border-t osdl:border-border osdl:pt-3"
    >
      <h3 className="osdl:text-xs osdl:font-medium">
        {translate("capsule.simulation.transform.title")}
      </h3>
      <dl className="osdl:grid osdl:grid-cols-3 osdl:gap-1.5">
        {TRANSFORM_FIELDS.map(({ field, labelKey }) => (
          <div
            key={field}
            className="osdl:rounded-sm osdl:border osdl:border-border/70 osdl:bg-muted/25 osdl:px-2 osdl:py-1.5"
          >
            <dt className="osdl:text-2xs osdl:text-muted-foreground">
              {translate(labelKey)}
            </dt>
            <dd className="osdl:mt-0.5 osdl:font-mono osdl:text-xs osdl:tabular-nums">
              {values[field]}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ReadOnlyHint({ running }: { running: boolean }) {
  const { t: translate } = useTranslation();
  return (
    <p className="osdl:rounded-sm osdl:border osdl:border-border/70 osdl:bg-muted/25 osdl:px-2.5 osdl:py-2 osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
      {translate(
        running
          ? "capsule.simulation.lifecycle.runningReadOnlyHint"
          : "capsule.simulation.lifecycle.stoppedReadOnlyHint",
      )}
    </p>
  );
}

function TransformControls({
  pose,
  disabled,
  onRotate,
  onChangePose,
  onRemove,
  onResetLayout,
}: {
  pose: SimulationTargetPose;
  disabled?: boolean;
  onRotate?: (deltaRad: number) => void;
  onChangePose?: (position: SceneVector, rotation: SceneVector) => void;
  onRemove?: () => void;
  onResetLayout?: () => void;
}) {
  const { t: translate } = useTranslation();
  const baseDraft = buildTransformDraft(pose);
  const [draftState, setDraftState] = useState<TransformDraft | null>(null);
  const activeDraft =
    draftState && draftState.key === baseDraft.key ? draftState : baseDraft;

  function commitPose() {
    if (!onChangePose || disabled) return;
    const parsedX = Number(activeDraft.positionX);
    const parsedZ = Number(activeDraft.positionZ);
    const parsedYaw = Number(activeDraft.yaw);
    if (
      !Number.isFinite(parsedX) ||
      !Number.isFinite(parsedZ) ||
      !Number.isFinite(parsedYaw)
    ) {
      setDraftState(null);
      return;
    }
    const nextPosition: SceneVector = [parsedX, pose.position[1], parsedZ];
    const nextRotation: SceneVector = [
      pose.rotation[0],
      parsedYaw * DEG_TO_RAD,
      pose.rotation[2],
    ];
    onChangePose(nextPosition, nextRotation);
    if (
      buildTransformDraft({ position: nextPosition, rotation: nextRotation })
        .key === baseDraft.key
    ) {
      setDraftState(null);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commitPose();
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDraftState(null);
      event.currentTarget.blur();
    }
  }

  return (
    <section
      aria-label={translate("capsule.simulation.transform.title")}
      className="osdl:space-y-2.5 osdl:border-t osdl:border-border osdl:pt-3"
    >
      <div className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-2">
        <h3 className="osdl:text-xs osdl:font-medium">
          {translate("capsule.simulation.transform.title")}
        </h3>
        {onRemove && (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={onRemove}
            className="osdl:h-7 osdl:gap-1 osdl:px-2 osdl:text-2xs osdl:text-destructive osdl:hover:text-destructive"
          >
            <Trash2 className="osdl:size-3" aria-hidden="true" />
            {translate("capsule.simulation.remove")}
          </Button>
        )}
        {onResetLayout && (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={onResetLayout}
            className="osdl:h-7 osdl:gap-1 osdl:px-2 osdl:text-2xs"
          >
            <RotateCcw className="osdl:size-3" aria-hidden="true" />
            {translate("capsule.simulation.liveTwins.resetLayout")}
          </Button>
        )}
      </div>
      {onRotate && (
        <div
          role="group"
          aria-label={translate("capsule.simulation.transform.quickRotate")}
          className="osdl:grid osdl:grid-cols-4 osdl:gap-1"
        >
          {QUICK_ROTATE_DEGREES.map((degrees) => (
            <Button
              key={degrees}
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => onRotate(degrees * DEG_TO_RAD)}
              className="osdl:h-7 osdl:px-1.5 osdl:font-mono osdl:text-2xs"
            >
              {degrees > 0 ? `+${degrees}°` : `${degrees}°`}
            </Button>
          ))}
        </div>
      )}
      {onChangePose && (
        <div className="osdl:grid osdl:grid-cols-3 osdl:gap-1.5">
          {TRANSFORM_FIELDS.map(({ field, labelKey }) => {
            const fieldLabel = translate(labelKey);
            return (
              <label key={field} className="osdl:space-y-1">
                <span className="osdl:block osdl:text-2xs osdl:text-muted-foreground">
                  {fieldLabel}
                </span>
                <Input
                  aria-label={fieldLabel}
                  inputMode="decimal"
                  disabled={disabled}
                  value={activeDraft[field]}
                  onChange={(event) =>
                    setDraftState({
                      ...activeDraft,
                      [field]: event.target.value,
                    })
                  }
                  onBlur={commitPose}
                  onKeyDown={handleKeyDown}
                  wrapperClassName="osdl:h-8"
                  className="osdl:font-mono osdl:text-xs osdl:tabular-nums"
                />
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}

function InspectorHeader({
  eyebrow,
  title,
  badge,
}: {
  eyebrow: string;
  title: string;
  badge: ReactNode;
}) {
  return (
    <div className="osdl:space-y-1.5">
      <p className="osdl:text-2xs osdl:text-muted-foreground">{eyebrow}</p>
      <div className="osdl:flex osdl:items-start osdl:justify-between osdl:gap-3">
        <h2 className="osdl:min-w-0 osdl:break-words osdl:text-sm osdl:font-semibold">
          {title}
        </h2>
        {badge}
      </div>
    </div>
  );
}

function StatusBadge({
  online,
  running = false,
  label,
}: {
  online: boolean;
  running?: boolean;
  label: string;
}) {
  const dotTone = running
    ? "osdl:bg-amber-500"
    : online
      ? "osdl:bg-emerald-500"
      : "osdl:bg-stone-400";
  return (
    <span
      className={`osdl:inline-flex osdl:shrink-0 osdl:items-center osdl:gap-1.5 osdl:text-2xs ${
        online
          ? "osdl:text-emerald-700 osdl:dark:text-emerald-400"
          : "osdl:text-muted-foreground"
      }`}
    >
      <span className={`osdl:size-1.5 osdl:rounded-full ${dotTone}`} />
      {label}
    </span>
  );
}

function LiveTwinInspector({
  liveTwin,
  lifecycleState,
  onRotate,
  onChangePose,
  onResetTwinLayout,
  transformDisabled = false,
}: {
  liveTwin: LiveTwinSceneEntity;
  lifecycleState: SimulationLifecycleState;
  onRotate?: (deltaRad: number) => void;
  onChangePose?: (position: SceneVector, rotation: SceneVector) => void;
  onResetTwinLayout?: () => void;
  transformDisabled?: boolean;
}) {
  const { t: translate } = useTranslation();
  const { telemetry } = liveTwin;
  const activePose: SimulationTargetPose = {
    position: liveTwin.position,
    rotation: liveTwin.rotation,
  };
  const telemetryRows = buildLiveTwinTelemetryRows(telemetry, translate);
  const metadataRows = buildLiveTwinMetadataRows(liveTwin, translate);

  return (
    <aside
      aria-label={translate("capsule.simulation.inspector")}
      className="osdl:min-w-0 osdl:space-y-3 osdl:p-3"
    >
      <InspectorHeader
        eyebrow={translate(
          `capsule.simulation.liveTwins.hardwareModels.${liveTwin.hardwareModelId}`,
          { defaultValue: liveTwin.deviceType },
        )}
        title={liveTwin.label}
        badge={
          <StatusBadge
            online={telemetry.online}
            running={telemetry.running}
            label={translate(
              `app.devicesPanel.${telemetry.online ? "onlineBadge" : "offlineBadge"}`,
            )}
          />
        }
      />

      <dl className="osdl:divide-y osdl:divide-border osdl:rounded-sm osdl:border osdl:border-border/70 osdl:bg-muted/20 osdl:px-2.5">
        {metadataRows.map((row) => (
          <div
            key={row.key}
            className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-2 osdl:py-2"
          >
            <dt className="osdl:text-2xs osdl:text-muted-foreground">
              {row.label}
            </dt>
            <dd className="osdl:truncate osdl:font-mono osdl:text-2xs">
              {row.value}
            </dd>
          </div>
        ))}
        <div className="osdl:space-y-1 osdl:py-2">
          <dt className="osdl:text-2xs osdl:text-muted-foreground">
            {translate("capsule.simulation.liveTwins.fusedDevices", {
              count: liveTwin.liveDeviceIds.length,
            })}
          </dt>
          <dd className="osdl:space-y-0.5">
            {liveTwin.liveDeviceIds.map((deviceId) => (
              <div
                key={deviceId}
                className="osdl:break-all osdl:font-mono osdl:text-2xs osdl:text-foreground/85"
              >
                {deviceId}
              </div>
            ))}
          </dd>
        </div>
      </dl>

      <section className="osdl:space-y-1.5 osdl:border-t osdl:border-border osdl:pt-3">
        <h3 className="osdl:text-xs osdl:font-medium">
          {translate("capsule.simulation.liveTwins.telemetry")}
        </h3>
        <dl className="osdl:divide-y osdl:divide-border">
          {telemetryRows.map((row) => (
            <div
              key={row.key}
              className="osdl:flex osdl:items-start osdl:justify-between osdl:gap-3 osdl:py-2"
            >
              <dt className="osdl:shrink-0 osdl:text-2xs osdl:text-muted-foreground">
                {row.label}
              </dt>
              <dd className="osdl:break-words osdl:text-right osdl:font-mono osdl:text-xs osdl:tabular-nums">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {lifecycleState === "editing" ? (
        <TransformControls
          pose={activePose}
          disabled={transformDisabled}
          onRotate={onRotate}
          onChangePose={onChangePose}
          onResetLayout={onResetTwinLayout}
        />
      ) : (
        <>
          <PoseSummary pose={activePose} />
          <ReadOnlyHint running={lifecycleState === "running"} />
        </>
      )}
    </aside>
  );
}

export function SimulationInspector({
  target,
  lifecycleState = "stopped",
  canOperate,
  onRotate,
  onChangePose,
  onRemove,
  onResetTwinLayout,
  transformDisabled = false,
  actionName,
  onSelectAction,
  available,
  disabled,
  feedback,
  onSubmit,
  children,
}: Omit<SimulationActionFormProps, "action"> & {
  target: SelectedSimulationTarget | null;
  lifecycleState?: SimulationLifecycleState;
  canOperate: boolean;
  onRotate?: (deltaRad: number) => void;
  onChangePose?: (position: SceneVector, rotation: SceneVector) => void;
  onRemove?: () => void;
  onResetTwinLayout?: () => void;
  transformDisabled?: boolean;
  actionName: string;
  onSelectAction: (name: string) => void;
  available: boolean;
  children?: ReactNode;
}) {
  const { t: translate } = useTranslation();
  const [settings, setSettings] = useState(false);
  const canEditLayout = lifecycleState === "editing";
  const showingSettings = settings && canEditLayout && Boolean(children);

  if (!target) return null;
  if (target.kind === "live-twin") {
    return (
      <LiveTwinInspector
        liveTwin={target.twin}
        lifecycleState={lifecycleState}
        onRotate={onRotate}
        onChangePose={onChangePose}
        onResetTwinLayout={onResetTwinLayout}
        transformDisabled={transformDisabled}
      />
    );
  }

  if (showingSettings && children) {
    return (
      <section className="osdl:space-y-3 osdl:p-3">
        <Button size="sm" variant="outline" onClick={() => setSettings(false)}>
          {translate("capsule.simulation.backToInstrument")}
        </Button>
        <h2 className="osdl:break-words osdl:text-sm osdl:font-semibold">
          {instrumentName(translate, target.entity)}
        </h2>
        {children}
      </section>
    );
  }

  if (target.kind === "saved") {
    const savedEntity = target.entity;
    const savedPose: SimulationTargetPose = {
      position: savedEntity.position,
      rotation: savedEntity.rotation,
    };
    return (
      <aside
        aria-label={translate("capsule.simulation.inspector")}
        className="osdl:min-w-0 osdl:space-y-3 osdl:p-3"
      >
        <InspectorHeader
          eyebrow={translate(
            `capsule.simulation.instrument.${savedEntity.kind}`,
          )}
          title={instrumentName(translate, savedEntity)}
          badge={
            <span className="osdl:shrink-0 osdl:rounded-sm osdl:bg-muted osdl:px-1.5 osdl:py-0.5 osdl:text-2xs osdl:text-muted-foreground">
              {translate(
                canEditLayout
                  ? "capsule.simulation.lifecycle.editing"
                  : "capsule.simulation.savedBadge",
              )}
            </span>
          }
        />

        {canEditLayout ? (
          <>
            <TransformControls
              pose={savedPose}
              disabled={transformDisabled}
              onRotate={onRotate}
              onChangePose={onChangePose}
              onRemove={onRemove}
            />
            {children && (
              <Button
                variant="outline"
                size="sm"
                className="osdl:w-full"
                onClick={() => setSettings(true)}
              >
                {translate("capsule.simulation.modelSettings")}
              </Button>
            )}
          </>
        ) : (
          <>
            <PoseSummary pose={savedPose} />
            <ReadOnlyHint running={false} />
          </>
        )}
      </aside>
    );
  }

  const runningEntity = target.entity;
  const actions = simulationInspectorActions(runningEntity.device.actions);
  const action =
    actions.find((candidate) => candidate.name === actionName) ?? actions[0];
  const states = runningEntity.modelState?.values ?? {};
  const channels = [
    ...new Set([...runningEntity.conditions, ...Object.keys(states)]),
  ];
  const measurements = [
    { key: "temperature", value: runningEntity.temperature, unit: "°C" },
    {
      key: "targetTemperature",
      value: runningEntity.targetTemperature,
      unit: "°C",
    },
    { key: "speed", value: runningEntity.speed, unit: "rpm" },
  ].filter((measurement) => measurement.value !== null);
  const activePose: SimulationTargetPose = {
    position: runningEntity.position,
    rotation: runningEntity.rotation,
  };

  return (
    <aside
      aria-label={translate("capsule.simulation.inspector")}
      className="osdl:min-w-0 osdl:space-y-3 osdl:p-3"
    >
      <InspectorHeader
        eyebrow={translate(
          `capsule.simulation.instrument.${runningEntity.kind}`,
        )}
        title={instrumentName(translate, runningEntity)}
        badge={
          <StatusBadge
            online={available}
            label={translate(
              `app.devicesPanel.${available ? "onlineBadge" : "offlineBadge"}`,
            )}
          />
        }
      />
      {measurements.length > 0 && (
        <dl className="osdl:divide-y osdl:divide-border">
          {measurements.map(({ key, value, unit }) => (
            <div
              key={key}
              className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-3 osdl:py-2.5"
            >
              <dt className="osdl:break-words osdl:text-2xs osdl:text-muted-foreground">
                {translate(`capsule.simulation.${key}`)}
              </dt>
              <dd className="osdl:font-mono osdl:text-sm osdl:tabular-nums">
                {value !== null ? formatTenths(value) : null}
                <span className="osdl:ml-1 osdl:text-2xs osdl:text-muted-foreground">
                  {unit}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {runningEntity.valveOpen !== null && (
        <p className="osdl:text-xs osdl:text-muted-foreground">
          {translate(
            `capsule.simulation.${runningEntity.valveOpen ? "valveOpen" : "valveClosed"}`,
          )}
        </p>
      )}
      <PoseSummary pose={activePose} />
      <ReadOnlyHint running />
      {canOperate && (
        <section className="osdl:space-y-3 osdl:border-t osdl:border-border osdl:pt-4">
          <h3 className="osdl:text-xs osdl:font-medium">
            {translate("capsule.simulation.action")}
          </h3>
          <div className="osdl:flex osdl:flex-wrap osdl:gap-1.5">
            {instrumentShortcuts(actions).map(
              ({ action: shortcutAction, label, params }) => (
                <Button
                  key={label + (params.door ?? "")}
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() => void onSubmit(shortcutAction, params)}
                >
                  {translate("capsule.simulation.actions." + label, {
                    defaultValue: label.replaceAll("_", " "),
                    door: translate("capsule.simulation.doors." + params.door, {
                      defaultValue: params.door,
                    }),
                  })}
                </Button>
              ),
            )}
          </div>
          {action ? (
            <>
              <Select
                value={action.name}
                onValueChange={onSelectAction}
                disabled={disabled}
              >
                <SelectTrigger
                  aria-label={translate("capsule.simulation.selectAction")}
                  className="osdl:h-9 osdl:text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {actions.map((candidate) => (
                    <SelectItem key={candidate.name} value={candidate.name}>
                      {translate(
                        `capsule.simulation.actions.${candidate.name}`,
                        {
                          defaultValue: candidate.name.replaceAll("_", " "),
                        },
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <SimulationActionForm
                key={action.name}
                action={action}
                disabled={disabled}
                feedback={feedback}
                onSubmit={onSubmit}
              />
            </>
          ) : (
            <p className="osdl:text-xs osdl:text-muted-foreground">
              {translate("capsule.simulation.noActions")}
            </p>
          )}
        </section>
      )}
      <Accordion type="single" collapsible>
        {channels.length > 0 && (
          <AccordionItem value="state">
            <AccordionTrigger>
              {translate("capsule.simulation.instrumentStatus")}
            </AccordionTrigger>
            <AccordionContent>
              <dl>
                {channels.map((key) => (
                  <div
                    key={key}
                    className="osdl:flex osdl:justify-between osdl:gap-3 osdl:py-1"
                  >
                    <dt>
                      {translate("capsule.simulation.conditions." + key, {
                        defaultValue: key.replaceAll("_", " "),
                      })}
                    </dt>
                    <dd>
                      {states[key] == null
                        ? translate("capsule.simulation.unknownChannels")
                        : translate(
                            "capsule.simulation.values." + states[key],
                            {
                              defaultValue: String(states[key]),
                            },
                          )}
                    </dd>
                  </div>
                ))}
              </dl>
            </AccordionContent>
          </AccordionItem>
        )}
      </Accordion>
    </aside>
  );
}
