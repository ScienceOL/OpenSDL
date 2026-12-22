import { Button } from "@liyanlabs/plugin-ui";
import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { useLaboratoryInventory } from "../shared/hooks/useLaboratoryInventory";
import { LaboratoryDeviceDetails } from "./LaboratoryDeviceDetails";
import { LaboratoryDeviceList } from "./LaboratoryDeviceList";

export function LaboratoryDeviceWorkspace({
  inventory,
}: {
  inventory: ReturnType<typeof useLaboratoryInventory>;
}) {
  const { t } = useTranslation();
  const {
    counts,
    filtered,
    selected,
    filter,
    setFilter,
    search,
    setSearch,
    world,
  } = inventory;
  return (
    <div
      data-slot="laboratory-device-workspace"
      className="osdl:mx-auto osdl:w-full osdl:max-w-7xl osdl:px-4 osdl:py-5 osdl:@[760px]/laboratory:px-6"
    >
      <div className="osdl:grid osdl:grid-cols-1 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:@[760px]/laboratory:grid-cols-[minmax(240px,320px)_minmax(0,1fr)]">
        <div
          className={`${selected ? "osdl:hidden osdl:@[760px]/laboratory:flex" : "osdl:flex"} osdl:min-h-0 osdl:min-w-0 osdl:flex-col osdl:@[760px]/laboratory:sticky osdl:@[760px]/laboratory:top-20 osdl:@[760px]/laboratory:max-h-[calc(100vh-140px)] osdl:@[760px]/laboratory:self-start`}
        >
          <LaboratoryDeviceList
            entries={filtered}
            counts={counts}
            filter={filter}
            search={search}
            selectedId={selected?.id ?? null}
            onFilter={setFilter}
            onSearch={setSearch}
            onSelect={world.selectDevice}
          />
        </div>
        <div
          className={`${selected ? "osdl:flex" : "osdl:hidden osdl:@[760px]/laboratory:flex"} osdl:min-h-[540px] osdl:min-w-0 osdl:flex-col osdl:@[760px]/laboratory:border-l osdl:@[760px]/laboratory:border-border`}
        >
          {selected ? (
            <>
              <div className="osdl:shrink-0 osdl:border-b osdl:border-border osdl:p-3 osdl:@[760px]/laboratory:hidden">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => world.selectDevice(null)}
                >
                  <ArrowLeft aria-hidden="true" />
                  {t("app.devicesPanel.backToList")}
                </Button>
              </div>
              <LaboratoryDeviceDetails
                key={selected.id}
                world={world}
                entry={selected}
              />
            </>
          ) : (
            <div className="osdl:flex osdl:flex-1 osdl:flex-col osdl:items-center osdl:justify-center osdl:gap-2 osdl:p-8 osdl:text-center">
              <h2 className="osdl:text-sm osdl:font-medium">
                {t("app.devicesPanel.chooseDevice")}
              </h2>
              <p className="osdl:max-w-xs osdl:text-sm osdl:leading-relaxed osdl:text-muted-foreground">
                {t("app.devicesPanel.chooseDeviceHint")}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
