import { useMemo } from "react";
import { Button } from "@liyanlabs/plugin-ui";
import {
  ArrowUpRight,
  CircleDot,
  Cpu,
  FlaskConical,
  Video,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OsdlWorkerStatus } from "../shared/contract";
import {
  laboratoryDashboardSummary,
  laboratoryEntryLabel,
  laboratoryLoadLevel,
  laboratoryWorkerLoadFormatter,
  workerOsLabel,
  type LaboratoryLoadLevel,
  type LaboratoryEntry,
} from "../shared/core/laboratoryDevices";
import { WorkerOsIcon, workerOsFlatTone } from "./WorkerOsIcon";

const copy = "app.devicesPanel.dashboard";
const head =
  "osdl:border-b osdl:border-border osdl:bg-card osdl:text-xs osdl:text-muted-foreground";
const cell = "osdl:px-3 osdl:py-2";

const stats = [
  { key: "registeredDevices", Icon: FlaskConical },
  { key: "onlineDevices", Icon: CircleDot },
  { key: "cameraSources", Icon: Video },
  { key: "reachableNodes", Icon: Cpu },
] as const;

export function LaboratorySummaryWidget({
  entries,
  workers,
}: {
  entries: readonly LaboratoryEntry[];
  workers?: readonly OsdlWorkerStatus[];
}) {
  const { t } = useTranslation();
  const summary = laboratoryDashboardSummary(entries, workers);
  return (
    <dl className="custom-scrollbar osdl:grid osdl:min-h-0 osdl:flex-1 osdl:grid-cols-1 osdl:gap-2.5 osdl:overflow-y-auto osdl:p-3 osdl:@[340px]/panel:grid-cols-2 osdl:@[640px]/panel:grid-cols-4">
      {stats.map(({ key, Icon }) => (
        <div
          key={key}
          className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-2.5 osdl:rounded-sm osdl:border osdl:border-border/70 osdl:bg-muted/25 osdl:px-3 osdl:py-2"
        >
          <Icon
            aria-hidden="true"
            className="osdl:size-4 osdl:shrink-0 osdl:text-muted-foreground"
          />
          <div className="osdl:min-w-0">
            <dt className="osdl:truncate osdl:text-xs osdl:text-muted-foreground">
              {t(`${copy}.${key}`)}
            </dt>
            <dd className="osdl:text-lg osdl:leading-tight osdl:font-semibold osdl:tabular-nums">
              {summary[key]}
            </dd>
          </div>
        </div>
      ))}
    </dl>
  );
}

export function LaboratoryDeviceStatusWidget({
  entries,
  onSelect,
}: {
  entries: readonly LaboratoryEntry[];
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="custom-scrollbar osdl:min-h-0 osdl:flex-1 osdl:overflow-y-auto">
      {entries.length ? (
        <table className="osdl:w-full osdl:text-left osdl:text-sm">
          <thead className={`${head} osdl:sticky osdl:top-0 osdl:z-10`}>
            <tr>
              <th scope="col" className={cell}>
                {t(`${copy}.device`)}
              </th>
              <th scope="col" className={cell}>
                {t(`${copy}.status`)}
              </th>
              <th scope="col" className="osdl:sr-only">
                {t(`${copy}.openDetails`)}
              </th>
            </tr>
          </thead>
          <tbody className="osdl:divide-y osdl:divide-border">
            {entries.map((entry) => {
              const name = laboratoryEntryLabel(entry, t);
              const online = entry.device?.online;
              const status =
                online === undefined
                  ? "cameraStatusUnknown"
                  : online
                    ? "onlineBadge"
                    : "offlineBadge";
              return (
                <tr key={entry.id}>
                  <th
                    scope="row"
                    className={`${cell} osdl:min-w-0 osdl:font-medium`}
                  >
                    <span className="osdl:block osdl:wrap-anywhere">
                      {name}
                    </span>
                    <span className="osdl:block osdl:font-mono osdl:text-2xs osdl:wrap-anywhere osdl:text-muted-foreground">
                      {entry.id}
                    </span>
                  </th>
                  <td className={cell}>
                    <Status
                      available={online}
                      label={t(`app.devicesPanel.${status}`)}
                    />
                  </td>
                  <td className="osdl:py-1 osdl:pr-3 osdl:text-right">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="outline"
                      aria-label={`${name} ${entry.id}`}
                      onClick={() => onSelect(entry.id)}
                    >
                      <ArrowUpRight aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="osdl:px-3 osdl:py-3 osdl:text-xs osdl:text-muted-foreground">
          {t("app.devicesPanel.empty")}
        </p>
      )}
    </div>
  );
}

export function LaboratoryNodeResourcesWidget({
  workers,
}: {
  workers?: readonly OsdlWorkerStatus[];
}) {
  const { t, i18n } = useTranslation();
  const readLoad = useMemo(
    () => laboratoryWorkerLoadFormatter(i18n.resolvedLanguage),
    [i18n.resolvedLanguage],
  );
  const time = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.resolvedLanguage, {
        timeStyle: "medium",
      }),
    [i18n.resolvedLanguage],
  );

  return (
    <div className="custom-scrollbar osdl:min-h-0 osdl:flex-1 osdl:overflow-y-auto">
      {workers?.length ? (
        <div className="osdl:overflow-hidden">
          <div
            className={`osdl:-mr-px osdl:-mb-px osdl:grid osdl:grid-cols-1 ${
              workers.length > 1 ? "osdl:@[680px]/panel:grid-cols-2" : ""
            }`}
          >
            {workers.map((node) => {
              const { id, available, os, sampled_at_ms: sampledAt } = node;
              const {
                cpuRatio,
                cpuLabel,
                memoryRatio,
                memoryPercentLabel,
                memoryLabel,
              } = readLoad(node);
              const osName = workerOsLabel(os);
              return (
                <article
                  key={id}
                  data-worker-card={id}
                  data-worker-os={os ?? "unknown"}
                  className={`osdl:@container/worker osdl:flex osdl:min-w-0 osdl:flex-col osdl:gap-2 osdl:border-r osdl:border-b osdl:border-border/60 osdl:px-3.5 osdl:py-2.5 osdl:transition-colors osdl:hover:bg-muted/25 ${
                    available ? "" : "osdl:opacity-65"
                  }`}
                >
                  <div
                    data-slot="worker-card-header"
                    className="osdl:flex osdl:min-w-0 osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-x-2 osdl:gap-y-1"
                  >
                    <div
                      data-slot="worker-card-identity"
                      className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-2.5"
                    >
                      <span
                        title={osName ?? id}
                        data-slot="worker-os-icon"
                        className={`osdl:inline-flex osdl:shrink-0 osdl:items-center osdl:justify-center ${workerOsFlatTone(os)}`}
                      >
                        <WorkerOsIcon os={os} className="osdl:size-6" />
                      </span>
                      <div className="osdl:flex osdl:min-w-0 osdl:flex-wrap osdl:items-center osdl:gap-x-1.5 osdl:gap-y-0.5">
                        <span
                          title={id}
                          className="osdl:truncate osdl:text-sm osdl:leading-none osdl:font-semibold osdl:tracking-tight"
                        >
                          {id}
                        </span>
                        {node.control_plane && (
                          <span
                            data-slot="worker-control-plane-badge"
                            className="osdl:inline-flex osdl:shrink-0 osdl:items-center osdl:rounded-xs osdl:border osdl:border-sky-500/35 osdl:bg-sky-500/10 osdl:px-1.5 osdl:py-0.5 osdl:text-2xs osdl:leading-none osdl:font-medium osdl:text-sky-700 osdl:dark:border-sky-400/35 osdl:dark:bg-sky-400/15 osdl:dark:text-sky-300"
                          >
                            {t(`${copy}.controlPlaneBadge`, {
                              defaultValue: "Control Plane",
                            })}
                          </span>
                        )}
                        {osName && (
                          <span className="osdl:shrink-0 osdl:text-2xs osdl:leading-none osdl:text-muted-foreground">
                            {osName}
                          </span>
                        )}
                      </div>
                    </div>
                    <div
                      data-slot="worker-card-status"
                      className="osdl:ml-auto osdl:flex osdl:shrink-0 osdl:items-center osdl:gap-2"
                    >
                      <Status
                        available={available}
                        label={t(
                          `app.devicesPanel.${available ? "onlineBadge" : "offlineBadge"}`,
                        )}
                      />
                      {available &&
                        typeof sampledAt === "number" &&
                        Number.isFinite(sampledAt) &&
                        sampledAt >= 1 &&
                        sampledAt <= 8_640_000_000_000_000 && (
                          <time
                            className="osdl:font-mono osdl:text-2xs osdl:text-muted-foreground osdl:tabular-nums"
                            title={t(`${copy}.lastSample`)}
                            dateTime={new Date(sampledAt).toISOString()}
                          >
                            {time.format(sampledAt)}
                          </time>
                        )}
                    </div>
                  </div>
                  <div className="osdl:grid osdl:grid-cols-1 osdl:gap-x-4 osdl:gap-y-2 osdl:@[320px]/worker:grid-cols-2">
                    <ResourceBar
                      title={t(`${copy}.cpu`, { defaultValue: "CPU" })}
                      ratio={cpuRatio}
                      percentLabel={cpuLabel}
                    />
                    <ResourceBar
                      title={t(`${copy}.memory`)}
                      ratio={memoryRatio}
                      percentLabel={memoryPercentLabel}
                      detail={
                        memoryRatio !== undefined ? memoryLabel : undefined
                      }
                    />
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="osdl:px-3 osdl:py-3 osdl:text-xs osdl:text-muted-foreground">
          {t(`${copy}.nodeResourcesUnavailable`)}
        </p>
      )}
    </div>
  );
}

function Status({ available, label }: { available?: boolean; label: string }) {
  return (
    <span className="osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:text-xs osdl:text-muted-foreground">
      <span
        aria-hidden="true"
        className={`osdl:size-1.5 osdl:shrink-0 osdl:rounded-full ${available ? "osdl:bg-emerald-500" : available === false ? "osdl:bg-amber-500" : "osdl:bg-muted-foreground/40"}`}
      />
      {label}
    </span>
  );
}

function resourceLoadTone(ratio?: number): {
  readonly level: LaboratoryLoadLevel;
  readonly bar: string;
  readonly value: string;
} {
  const level = laboratoryLoadLevel(ratio);
  switch (level) {
    case "unavailable":
      return {
        level,
        bar: "osdl:bg-transparent",
        value: "osdl:text-muted-foreground",
      };
    case "critical":
      return {
        level,
        bar: "osdl:bg-destructive",
        value: "osdl:text-destructive",
      };
    case "warning":
      return {
        level,
        bar: "osdl:bg-amber-500",
        value: "osdl:text-amber-600 osdl:dark:text-amber-400",
      };
    default:
      return {
        level,
        bar: "osdl:bg-primary",
        value: "osdl:text-foreground",
      };
  }
}

function ResourceBar({
  title,
  ratio,
  percentLabel,
  detail,
}: {
  title: string;
  ratio?: number;
  percentLabel: string;
  detail?: string;
}) {
  const widthPercent =
    ratio !== undefined && ratio > 0 ? Math.max(ratio * 100, 2) : 0;
  const tone = resourceLoadTone(ratio);
  return (
    <div
      data-slot="worker-resource-bar"
      data-load-level={tone.level}
      className="osdl:flex osdl:min-w-0 osdl:flex-col osdl:gap-1"
    >
      <div className="osdl:flex osdl:min-w-0 osdl:items-baseline osdl:justify-between osdl:gap-2">
        <span className="osdl:shrink-0 osdl:text-2xs osdl:font-medium osdl:text-muted-foreground">
          {title}
        </span>
        <div className="osdl:flex osdl:min-w-0 osdl:items-baseline osdl:gap-1.5">
          {detail && (
            <span
              title={detail}
              className="osdl:truncate osdl:text-2xs osdl:text-muted-foreground osdl:tabular-nums"
            >
              {detail}
            </span>
          )}
          <span
            className={`osdl:shrink-0 osdl:text-xs osdl:font-semibold osdl:tabular-nums ${tone.value}`}
          >
            {percentLabel}
          </span>
        </div>
      </div>
      <div
        aria-hidden="true"
        className="osdl:h-1.5 osdl:w-full osdl:overflow-hidden osdl:rounded-full osdl:bg-primary/15"
      >
        <div
          data-slot="worker-resource-fill"
          className={`osdl:h-full osdl:rounded-full osdl:transition-[width] osdl:duration-300 osdl:motion-reduce:transition-none ${tone.bar}`}
          style={{ width: `${widthPercent}%` }}
        />
      </div>
    </div>
  );
}
