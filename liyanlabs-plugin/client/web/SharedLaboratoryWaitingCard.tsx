import { Button } from "@liyanlabs/plugin-ui";
import { Laptop, RefreshCw, Users, WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { resolveSharedLaboratoryWaitingViewModel } from "../shared/core/sharedLaboratoryState";

export interface SharedLaboratoryWaitingCardProps {
  readonly reason: "offline" | "disconnected";
  readonly ownerName?: string;
  readonly deviceName?: string;
  readonly teamName?: string;
  readonly shareName?: string;
  readonly busy?: boolean;
  readonly onRefresh?: () => void;
}

export function SharedLaboratoryWaitingCard({
  reason,
  ownerName,
  deviceName,
  teamName,
  shareName,
  busy = false,
  onRefresh,
}: SharedLaboratoryWaitingCardProps) {
  const { t: translate } = useTranslation();
  const viewModel = resolveSharedLaboratoryWaitingViewModel(
    { reason, ownerName, deviceName, teamName, shareName },
    translate,
  );

  return (
    <div
      data-slot="shared-laboratory-waiting"
      data-reason={reason}
      className="osdl:flex osdl:h-full osdl:min-h-0 osdl:w-full osdl:flex-1 osdl:items-center osdl:justify-center osdl:p-6"
    >
      <section className="osdl:w-full osdl:max-w-md osdl:space-y-4 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:p-6 osdl:shadow-xs">
        <div className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-2">
          <span className="osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-muted/60 osdl:px-2 osdl:py-0.5 osdl:text-xs osdl:font-medium osdl:text-muted-foreground">
            <WifiOff aria-hidden="true" className="osdl:size-3.5" />
            {viewModel.statusLabel}
          </span>
          {viewModel.shareName && (
            <span className="osdl:truncate osdl:text-xs osdl:text-muted-foreground">
              {viewModel.shareName}
            </span>
          )}
        </div>
        <div className="osdl:space-y-1.5">
          <h2 className="osdl:text-base osdl:font-semibold">
            {viewModel.title}
          </h2>
          <p className="osdl:text-sm osdl:leading-relaxed osdl:text-muted-foreground">
            {viewModel.description}
          </p>
        </div>
        {viewModel.hasMetadata && (
          <dl className="osdl:divide-y osdl:divide-border osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-muted/25 osdl:px-3 osdl:text-xs">
            {viewModel.ownerName && (
              <div className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-3 osdl:py-2">
                <dt className="osdl:text-muted-foreground">
                  {viewModel.ownerLabel}
                </dt>
                <dd className="osdl:truncate osdl:font-medium">
                  {viewModel.ownerName}
                </dd>
              </div>
            )}
            {viewModel.deviceName && (
              <div className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-3 osdl:py-2">
                <dt className="osdl:inline-flex osdl:items-center osdl:gap-1 osdl:text-muted-foreground">
                  <Laptop aria-hidden="true" className="osdl:size-3.5" />
                  {viewModel.deviceLabel}
                </dt>
                <dd className="osdl:truncate osdl:font-medium">
                  {viewModel.deviceName}
                </dd>
              </div>
            )}
            {viewModel.teamName && (
              <div className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-3 osdl:py-2">
                <dt className="osdl:inline-flex osdl:items-center osdl:gap-1 osdl:text-muted-foreground">
                  <Users aria-hidden="true" className="osdl:size-3.5" />
                  {viewModel.teamLabel}
                </dt>
                <dd className="osdl:truncate osdl:font-medium">
                  {viewModel.teamName}
                </dd>
              </div>
            )}
          </dl>
        )}
        {reason !== "offline" && onRefresh && (
          <div className="osdl:flex osdl:justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onRefresh}
            >
              <RefreshCw aria-hidden="true" className="osdl:size-3.5" />
              {viewModel.refreshLabel}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
