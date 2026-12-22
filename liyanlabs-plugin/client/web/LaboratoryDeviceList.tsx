import { Button, Input } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import {
  AnimatedTabs,
  AnimatedTabsList,
  AnimatedTabsTrigger,
} from "./AnimatedTabs";
import {
  laboratoryEntryLabel,
  laboratoryMeasurements,
  laboratoryShortId,
  type LaboratoryEntry,
  type LaboratoryFilter,
} from "../shared/core/laboratoryDevices";
import { LaboratoryDeviceMark } from "./LaboratoryDeviceMark";

export function LaboratoryDeviceList({
  entries,
  filter,
  search,
  counts,
  selectedId,
  onFilter,
  onSearch,
  onSelect,
}: {
  entries: readonly LaboratoryEntry[];
  filter: LaboratoryFilter;
  search: string;
  counts: Record<LaboratoryFilter, number>;
  selectedId: string | null;
  onFilter: (value: LaboratoryFilter) => void;
  onSearch: (value: string) => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <section
      aria-label={t("app.devicesPanel.viewList")}
      className="osdl:flex osdl:min-h-0 osdl:min-w-0 osdl:flex-1 osdl:flex-col"
    >
      <div className="osdl:space-y-3 osdl:border-b osdl:border-border osdl:p-3">
        <Input
          aria-label={t("app.devicesPanel.searchDevices")}
          placeholder={t("app.devicesPanel.searchDevices")}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          className="osdl:h-9 osdl:text-sm"
        />
        <AnimatedTabs value={filter} onValueChange={onFilter}>
          <AnimatedTabsList
            fullWidth
            size="sm"
            aria-label={t("app.devicesPanel.filterDevices")}
          >
            {(["all", "instruments", "cameras"] as const).map((value) => (
              <AnimatedTabsTrigger key={value} value={value}>
                <span>{t(`app.devicesPanel.filters.${value}`)}</span>{" "}
                <span className="osdl:tabular-nums osdl:text-muted-foreground">
                  {counts[value]}
                </span>
              </AnimatedTabsTrigger>
            ))}
          </AnimatedTabsList>
        </AnimatedTabs>
      </div>
      <div className="custom-scrollbar osdl:min-h-0 osdl:flex-1 osdl:overflow-y-auto osdl:p-2">
        {entries.length ? (
          <ul className="osdl:space-y-1">
            {entries.map((entry) => {
              const { id, device, camera } = entry;
              const label = laboratoryEntryLabel(entry, t);
              const measurement = device
                ? laboratoryMeasurements(device, t, 1)[0]
                : undefined;
              const selected = selectedId === id;
              return (
                <li key={id}>
                  <Button
                    variant={selected ? "secondary" : "ghost"}
                    aria-pressed={selected}
                    aria-label={`${label} ${id}`}
                    title={`${device?.description ?? camera?.description}\n${id}`}
                    onClick={() => onSelect(id)}
                    className="osdl:h-auto osdl:min-h-16 osdl:w-full osdl:justify-start osdl:gap-3 osdl:whitespace-normal osdl:px-3 osdl:py-3 osdl:text-left"
                  >
                    <LaboratoryDeviceMark entry={entry} />
                    <span className="osdl:min-w-0 osdl:flex-1">
                      <span className="osdl:flex osdl:min-w-0 osdl:items-baseline osdl:gap-2">
                        <span className="osdl:truncate osdl:text-sm osdl:font-medium">
                          {label}
                        </span>
                        <span className="osdl:truncate osdl:font-mono osdl:text-2xs osdl:text-muted-foreground">
                          {laboratoryShortId(id)}
                        </span>
                      </span>
                      {measurement && (
                        <span className="osdl:mt-1 osdl:block osdl:truncate osdl:text-xs osdl:font-normal osdl:text-muted-foreground">
                          {measurement.label} · {measurement.value}
                        </span>
                      )}
                    </span>
                    {device && (
                      <span
                        className={`osdl:shrink-0 osdl:text-2xs osdl:font-normal ${device.online ? "osdl:text-emerald-700 osdl:dark:text-emerald-400" : "osdl:text-muted-foreground"}`}
                      >
                        {t(
                          `app.devicesPanel.${device.online ? "onlineBadge" : "offlineBadge"}`,
                        )}
                      </span>
                    )}
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="osdl:space-y-3 osdl:px-3 osdl:py-8 osdl:text-center osdl:text-sm osdl:text-muted-foreground">
            <p>
              {t(
                counts.all
                  ? "app.devicesPanel.noMatches"
                  : "app.devicesPanel.empty",
              )}
            </p>
            {(search || filter !== "all") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onSearch("");
                  onFilter("all");
                }}
              >
                {t("app.devicesPanel.clearFilters")}
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
