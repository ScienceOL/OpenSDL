import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Button } from "@liyanlabs/plugin-ui";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  laboratoryEntryLabel,
  laboratoryMeasurements,
  laboratoryShortId,
  type LaboratoryEntry,
} from "../shared/core/laboratoryDevices";
import {
  DashboardPanelFrame,
  type DashboardPanelEditor,
} from "./dashboard/DashboardPanelFrame";
import { LaboratoryDeviceMark } from "./LaboratoryDeviceMark";

const labels = "app.devicesPanel.dashboard";

export interface LaboratoryDevicePanelFrameProps {
  readonly panelId: string;
  readonly wide: boolean;
  readonly canResizeWidth: boolean;
  readonly entry?: LaboratoryEntry;
  readonly editing: boolean;
  readonly onSelect: (id: string) => void;
  readonly onDragHandlePointerDown: (
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  readonly onKeyboardStep: (
    deltaX: number,
    deltaY: number,
    resize: boolean,
  ) => void;
  readonly editor?: DashboardPanelEditor;
}

export function LaboratoryDevicePanelFrame({
  panelId,
  wide,
  canResizeWidth,
  entry,
  editing,
  onSelect,
  onDragHandlePointerDown,
  onKeyboardStep,
  editor,
  headerActions,
  children,
}: LaboratoryDevicePanelFrameProps & {
  headerActions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const shortId = laboratoryShortId(panelId);
  const deviceName = entry ? laboratoryEntryLabel(entry, t) : shortId;

  return (
    <DashboardPanelFrame
      panelId={panelId}
      wide={wide}
      canResizeWidth={canResizeWidth}
      title={deviceName}
      subtitle={shortId}
      icon={<LaboratoryDeviceMark entry={entry} />}
      headerExtra={
        !editing && entry ? (
          <>
            {headerActions}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onSelect(panelId)}
            >
              {t(`${labels}.openDetails`)}
              <ArrowRight aria-hidden="true" />
            </Button>
          </>
        ) : undefined
      }
      onDragHandlePointerDown={onDragHandlePointerDown}
      onKeyboardStep={onKeyboardStep}
      editor={editor}
    >
      {children}
    </DashboardPanelFrame>
  );
}

export function LaboratoryDevicePanelCard(
  props: LaboratoryDevicePanelFrameProps,
) {
  const { t } = useTranslation();
  const device = props.entry?.device;
  const measurements = device ? laboratoryMeasurements(device, t, 3) : [];

  return (
    <LaboratoryDevicePanelFrame {...props}>
      <div className="custom-scrollbar osdl:min-h-0 osdl:flex-1 osdl:space-y-3 osdl:overflow-y-auto osdl:px-3 osdl:py-3">
        <p className="osdl:text-xs osdl:text-muted-foreground">
          {props.entry
            ? t(
                `app.devicesPanel.${device?.online ? "onlineBadge" : "offlineBadge"}`,
              )
            : t(`${labels}.unavailable`)}
        </p>
        {measurements.length > 0 && (
          <dl className="osdl:grid osdl:grid-cols-2 osdl:gap-3 osdl:@[360px]/panel:grid-cols-3">
            {measurements.map(({ key, label, value }) => (
              <div key={key} className="osdl:min-w-0">
                <dt
                  className="osdl:truncate osdl:text-2xs osdl:text-muted-foreground"
                  title={label}
                >
                  {label}
                </dt>
                <dd className="osdl:wrap-anywhere osdl:text-sm osdl:font-medium osdl:tabular-nums">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </LaboratoryDevicePanelFrame>
  );
}
