import { useState } from "react";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import type { useSimulationWorld } from "../shared/hooks/useSimulationWorld";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import { laboratoryActionLayout } from "../shared/core/pipettingControls";
import {
  laboratoryEntryLabel,
  laboratoryMeasurements,
  laboratoryShortId,
  type LaboratoryEntry,
} from "../shared/core/laboratoryDevices";
import { formatStatusTime, prettyJson } from "./devicePanelUtils";
import { SimulationActionForm } from "./simulation/SimulationActionForm";
import { CameraTile } from "./CameraTile";
import { LaboratoryDeviceMark } from "./LaboratoryDeviceMark";
import { PipettingControls } from "./PipettingControls";

type World = ReturnType<typeof useSimulationWorld>;
export function LaboratoryDeviceDetails({
  world,
  entry,
}: {
  world: World;
  entry: LaboratoryEntry;
}) {
  const { t } = useTranslation();
  const access = useOpenSDLAccess();
  const [expanded, setExpanded] = useState<string[]>([]);
  const technical = expanded.includes("technical");
  const { camera, device } = entry;
  if (!device) {
    return (
      <article className="osdl:min-w-0 osdl:space-y-4 osdl:p-4">
        <h2 className="osdl:flex osdl:items-center osdl:gap-2 osdl:break-words osdl:text-base osdl:font-semibold">
          <LaboratoryDeviceMark entry={entry} />
          <span>
            {laboratoryEntryLabel(entry, t)} · {laboratoryShortId(entry.id)}
          </span>
        </h2>
        {world.available && <CameraTile camera={camera} />}
      </article>
    );
  }
  const { primary, additional: actions } = laboratoryActionLayout(device);
  const action =
    actions.find((candidate) => candidate.name === world.selectedActionName) ??
    actions[0];
  const measurements = laboratoryMeasurements(device, t);
  const available = world.available && device.online;
  const disabled = !available || world.command.isPending;
  const grouped = primary.length > 0;
  const time =
    measurements.length && device.last_status
      ? formatStatusTime(device.last_status.timestamp)
      : "";
  const actionPanel = (
    <section className="osdl:space-y-3 osdl:border-t osdl:border-border osdl:pt-4">
      <h3 className="osdl:text-sm osdl:font-medium">
        {t("app.devicesPanel.actionsLabel")}
      </h3>
      {action ? (
        <>
          <Select
            value={action.name}
            onValueChange={world.selectAction}
            disabled={disabled}
          >
            <SelectTrigger aria-label={t("capsule.simulation.selectAction")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {actions.map((candidate) => (
                <SelectItem key={candidate.name} value={candidate.name}>
                  {t(`capsule.simulation.actions.${candidate.name}`, {
                    defaultValue: candidate.name.replaceAll("_", " "),
                  })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <SimulationActionForm
            key={action.name}
            action={action}
            disabled={disabled}
            feedback={world.feedback}
            onSubmit={world.dispatchAction}
          />
        </>
      ) : (
        <p className="osdl:text-sm osdl:text-muted-foreground">
          {t("app.devicesPanel.noActions")}
        </p>
      )}
    </section>
  );
  return (
    <article className="osdl:min-w-0 osdl:space-y-6 osdl:p-4 osdl:@[900px]/laboratory:p-6">
      <header className="osdl:space-y-2">
        <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-3">
          <h2 className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-2 osdl:break-words osdl:text-base osdl:font-semibold">
            <LaboratoryDeviceMark entry={entry} />
            <span className="osdl:min-w-0">
              {laboratoryEntryLabel(entry, t)}{" "}
              <span className="osdl:ml-1 osdl:text-sm osdl:font-normal osdl:text-muted-foreground">
                {laboratoryShortId(device.device_id)}
              </span>
            </span>
          </h2>
          <span
            className={`osdl:inline-flex osdl:shrink-0 osdl:items-center osdl:gap-1.5 osdl:text-xs ${available ? "osdl:text-emerald-700 osdl:dark:text-emerald-400" : "osdl:text-muted-foreground"}`}
          >
            <span
              className={`osdl:size-1.5 osdl:rounded-full ${available ? "osdl:bg-emerald-500" : "osdl:bg-neutral-400"}`}
            />
            {t(
              `app.devicesPanel.${available ? "onlineBadge" : "offlineBadge"}`,
            )}
          </span>
        </div>
        <p className="osdl:select-text osdl:break-all osdl:font-mono osdl:text-2xs osdl:text-muted-foreground">
          {device.device_id}
        </p>
        {time && (
          <p className="osdl:text-xs osdl:text-muted-foreground">
            {t("app.devicesPanel.statusTimestamp", { time })}
          </p>
        )}
      </header>
      {camera && available && (
        <CameraTile
          key={camera.id}
          camera={camera}
          device={device}
          actions={
            access.canOperate ? device.actions.map((item) => item.name) : []
          }
        />
      )}
      {!camera && device.role === "camera" && (
        <p className="osdl:text-sm osdl:text-muted-foreground">
          {t("app.devicesPanel.cameraSourceUnavailable")}
        </p>
      )}
      {access.canOperate && grouped && (
        <PipettingControls groups={primary} world={world} disabled={disabled} />
      )}
      {!!measurements.length && (
        <section
          className="osdl:space-y-3"
          aria-label={t("app.devicesPanel.lastStatusLabel")}
        >
          <h3 className="osdl:text-xs osdl:font-medium osdl:text-muted-foreground">
            {t("app.devicesPanel.lastStatusLabel")}
          </h3>
          <dl className="osdl:grid osdl:grid-cols-2 osdl:gap-x-6 osdl:gap-y-4">
            {measurements.map((measurement) => (
              <div key={measurement.key} className="osdl:min-w-0">
                <dt className="osdl:truncate osdl:text-xs osdl:text-muted-foreground">
                  {measurement.label}
                </dt>
                <dd className="osdl:mt-1 osdl:break-words osdl:text-sm osdl:font-medium osdl:tabular-nums">
                  {measurement.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {access.canOperate && !grouped && !camera && actionPanel}
      <Accordion type="multiple" value={expanded} onValueChange={setExpanded}>
        {access.canOperate && (camera || (grouped && actions.length > 0)) && (
          <AccordionItem
            value="actions"
            className="osdl:border-0 osdl:border-t osdl:border-border"
          >
            <AccordionTrigger className="osdl:rounded-sm osdl:py-3 osdl:text-xs osdl:text-muted-foreground osdl:hover:no-underline">
              {t("app.devicesPanel.moreActions")}
            </AccordionTrigger>
            <AccordionContent>
              {expanded.includes("actions") && actionPanel}
            </AccordionContent>
          </AccordionItem>
        )}
        <AccordionItem
          value="technical"
          className="osdl:border-0 osdl:border-t osdl:border-border"
        >
          <AccordionTrigger className="osdl:rounded-sm osdl:py-3 osdl:text-xs osdl:text-muted-foreground osdl:hover:no-underline">
            {t("app.devicesPanel.technicalDetails")}
          </AccordionTrigger>
          <AccordionContent>
            {technical && (
              <div className="osdl:space-y-4">
                <dl className="osdl:space-y-3 osdl:text-xs">
                  <div>
                    <dt className="osdl:text-muted-foreground">
                      {t("app.devicesPanel.typeLabel")}
                    </dt>
                    <dd className="osdl:mt-1 osdl:break-all osdl:font-mono">
                      {device.device_type}
                    </dd>
                  </div>
                </dl>
                <p className="osdl:break-words osdl:text-xs osdl:text-muted-foreground">
                  {device.description}
                </p>
                <pre className="custom-scrollbar osdl:max-h-64 osdl:overflow-auto osdl:bg-muted/40 osdl:p-3 osdl:text-2xs osdl:leading-relaxed">
                  {prettyJson(device.last_status?.properties)}
                </pre>
              </div>
            )}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </article>
  );
}
