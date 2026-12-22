import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AnimatedTabs,
  AnimatedTabsList,
  AnimatedTabsTrigger,
} from "../AnimatedTabs";
import {
  ArrowLeft,
  Box,
  FlaskConical,
  Globe,
  Layers,
  Plus,
  Search,
} from "lucide-react";
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatefulButton,
} from "@liyanlabs/plugin-ui";
import { useHubOriginMutation } from "../../shared/hooks/useHubConfig";
import {
  useEnvironmentChoices,
  usePlacementCatalog,
  type PlacementCatalogAssetType,
} from "../../shared/hooks/usePlacementCatalog";
import type { SimulationEnvironment } from "../../shared/hooks/useSimulationEnvironment";
import {
  getDefaultHubOrigin,
  HUB_PRESETS,
  hubOriginHost,
  useHubOrigin,
} from "../../shared/service/hubService";
import type { HubAssetVersion } from "../../shared/types/hub";

const CATEGORY_CHIP_ORDER = [
  "balance",
  "pipette",
  "heater",
  "stirrer",
  "centrifuge",
  "sensor",
  "valve",
  "filtration",
] as const;

const ASSET_TYPE_TABS: readonly PlacementCatalogAssetType[] = [
  "all",
  "instrument",
  "model",
];

const DEFAULT_HUB_VALUE = "__default__";

function isSimulatableAsset(asset: HubAssetVersion): boolean {
  const capabilities = asset.capabilities ?? [];
  return (
    capabilities.includes("simulation") ||
    capabilities.includes("opensdl-device")
  );
}

function AssetThumbnail({
  asset,
  label,
  failed,
  onError,
}: {
  asset: HubAssetVersion;
  label: string;
  failed: boolean;
  onError: () => void;
}) {
  const thumbnailUrl = asset.thumbnail?.url;
  const simulatable = isSimulatableAsset(asset);
  const FallbackIcon = simulatable ? FlaskConical : Box;
  return (
    <span className="osdl:grid osdl:size-12 osdl:shrink-0 osdl:place-items-center osdl:overflow-hidden osdl:rounded-sm osdl:border osdl:border-border/70 osdl:bg-muted/40">
      {thumbnailUrl && !failed ? (
        <img
          src={thumbnailUrl}
          alt={label}
          loading="lazy"
          draggable={false}
          onError={onError}
          className="osdl:size-full osdl:object-cover"
        />
      ) : (
        <FallbackIcon
          aria-hidden="true"
          className="osdl:size-5 osdl:text-muted-foreground"
        />
      )}
    </span>
  );
}

export interface SimulationEnvironmentBuilderProps {
  initial: SimulationEnvironment | null;
  onAdd: (asset: HubAssetVersion) => void;
  onPick: (asset: HubAssetVersion, pointer: number) => void;
  busy: boolean;
  error: string;
  hubWritable?: boolean;
  onChangeRoom?: (roomRef: string, name?: string) => void;
  onRename?: (name: string) => void;
}

export function SimulationEnvironmentBuilder({
  initial,
  busy,
  error,
  hubWritable = false,
  onChangeRoom,
  onRename,
  onPick,
  onAdd,
}: SimulationEnvironmentBuilderProps) {
  const { t: translate } = useTranslation();
  const hubOriginMutation = useHubOriginMutation();
  const hubOrigin = useHubOrigin();
  const defaultHubOrigin = getDefaultHubOrigin();
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState("");
  const [assetType, setAssetType] = useState<PlacementCatalogAssetType>("all");
  const baseName =
    initial?.name ?? translate("capsule.simulation.builder.defaultName");
  const [nameDraft, setNameDraft] = useState<{
    base: string;
    value: string;
  } | null>(null);
  const name =
    nameDraft && nameDraft.base === baseName ? nameDraft.value : baseName;
  const [choosingRoom, setChoosingRoom] = useState(false);
  const [failedThumbnails, setFailedThumbnails] = useState<
    Record<string, true>
  >({});
  const choosing = !initial || choosingRoom;
  const { rooms, query: roomChoices } = useEnvironmentChoices(choosing);
  const catalog = usePlacementCatalog(search, tag, !choosing, assetType);

  const rawAssets = useMemo(
    () => catalog.data?.pages.flatMap((page) => page.items) ?? [],
    [catalog.data],
  );
  const assets = useMemo(
    () =>
      rawAssets.filter((asset) => {
        if (asset.type === "scene") return false;
        if (assetType === "model") return !isSimulatableAsset(asset);
        return true;
      }),
    [assetType, rawAssets],
  );

  const activeHost = hubOriginHost(hubOrigin) || hubOrigin;
  const matchedPreset = HUB_PRESETS.find(
    (preset) => preset.origin === hubOrigin,
  );
  const hubSelectValue = matchedPreset
    ? matchedPreset.origin
    : defaultHubOrigin && (!hubOrigin || hubOrigin === defaultHubOrigin)
      ? DEFAULT_HUB_VALUE
      : hubOrigin || DEFAULT_HUB_VALUE;
  const hasCustomOrigin =
    Boolean(hubOrigin) &&
    !matchedPreset &&
    (!defaultHubOrigin || hubOrigin !== defaultHubOrigin);

  const switchingHub = hubOriginMutation.isPending;
  const hubSwitchError = hubOriginMutation.isError
    ? translate("capsule.simulation.builder.hubSwitchFailed")
    : "";

  function handleHubChange(selectedValue: string) {
    if (!hubWritable) return;
    const nextOrigin =
      selectedValue === DEFAULT_HUB_VALUE ? null : selectedValue;
    hubOriginMutation.mutate(nextOrigin);
  }

  function commitName() {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameDraft(null);
      return;
    }
    if (trimmed !== baseName) {
      onRename?.(trimmed);
    }
  }

  function selectRoom(roomRef: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    onChangeRoom?.(roomRef, trimmed);
    setChoosingRoom(false);
  }

  return (
    <section
      aria-label={translate("capsule.simulation.builder.title")}
      className="osdl:flex osdl:h-full osdl:min-h-0 osdl:w-full osdl:flex-col osdl:overflow-hidden"
    >
      <header className="osdl:shrink-0 osdl:space-y-2.5 osdl:border-b osdl:border-border osdl:p-3">
        <div className="osdl:flex osdl:items-start osdl:justify-between osdl:gap-2">
          <div className="osdl:min-w-0">
            <h2 className="osdl:text-sm osdl:font-semibold">
              {translate("capsule.simulation.builder.title")}
            </h2>
            <p className="osdl:mt-0.5 osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
              {translate(
                !choosing
                  ? "capsule.simulation.builder.description"
                  : "capsule.simulation.builder.chooseRoom",
              )}
            </p>
          </div>
          {initial && !choosing && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              className="osdl:shrink-0 osdl:gap-1 osdl:text-xs"
              onClick={() => setChoosingRoom(true)}
            >
              <Layers className="osdl:size-3.5" aria-hidden="true" />
              {translate("capsule.simulation.builder.newRoom")}
            </Button>
          )}
          {initial && choosing && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              className="osdl:shrink-0 osdl:gap-1 osdl:text-xs"
              onClick={() => setChoosingRoom(false)}
            >
              <ArrowLeft className="osdl:size-3.5" aria-hidden="true" />
              {translate("capsule.simulation.builder.backToCatalog")}
            </Button>
          )}
        </div>

        <div
          data-testid="hub-origin-banner"
          className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-2 osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-muted/35 osdl:px-2.5 osdl:py-1.5"
        >
          <div className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-1.5">
            <Globe
              aria-hidden="true"
              className="osdl:size-3.5 osdl:shrink-0 osdl:text-muted-foreground"
            />
            <span
              title={hubOrigin}
              className="osdl:truncate osdl:font-mono osdl:text-2xs osdl:text-foreground"
            >
              {activeHost ||
                translate("capsule.simulation.builder.hubOriginLabel")}
            </span>
          </div>
          <Select
            disabled={!hubWritable || switchingHub || busy}
            value={hubSelectValue}
            onValueChange={handleHubChange}
          >
            <SelectTrigger
              size="sm"
              aria-label={translate(
                "capsule.simulation.builder.hubSwitcherLabel",
              )}
              className="osdl:max-w-[8.5rem] osdl:cursor-pointer osdl:gap-1 osdl:bg-background osdl:px-2 osdl:py-0 osdl:text-2xs osdl:text-foreground osdl:shadow-none osdl:dark:bg-background"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {defaultHubOrigin && (
                <SelectItem value={DEFAULT_HUB_VALUE}>
                  {translate("capsule.simulation.builder.hubPresets.default")}
                </SelectItem>
              )}
              {HUB_PRESETS.map((preset) => (
                <SelectItem key={preset.id} value={preset.origin}>
                  {translate(
                    `capsule.simulation.builder.hubPresets.${preset.id}`,
                  )}
                </SelectItem>
              ))}
              {hasCustomOrigin && (
                <SelectItem value={hubOrigin}>{activeHost}</SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>
        {hubSwitchError && (
          <p role="alert" className="osdl:text-2xs osdl:text-destructive">
            {hubSwitchError}
          </p>
        )}
        {!hubWritable && (
          <p
            role="status"
            className="osdl:text-2xs osdl:text-muted-foreground"
          >
            {translate("capsule.simulation.builder.hubReadOnlyHint")}
          </p>
        )}

        {choosing && (
          <div className="osdl:space-y-2">
            {initial && (
              <p className="osdl:text-xs osdl:text-muted-foreground">
                {translate("capsule.simulation.builder.replaceRoom")}
              </p>
            )}
            <Input
              aria-label={translate("capsule.simulation.builder.name")}
              value={name}
              maxLength={128}
              onChange={(event) =>
                setNameDraft({ base: baseName, value: event.target.value })
              }
              onBlur={commitName}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitName();
                  event.currentTarget.blur();
                }
              }}
              className="osdl:text-xs"
            />
            <div className="osdl:grid osdl:grid-cols-1 osdl:gap-1.5">
              {rooms.map(({ ref: roomRef, label }) => {
                const isCurrent = initial?.room === roomRef;
                return (
                  <StatefulButton
                    key={roomRef}
                    variant={isCurrent ? "secondary" : "outline"}
                    size="sm"
                    state={busy ? "loading" : "idle"}
                    loadingText={translate(
                      "capsule.simulation.builder.creating",
                    )}
                    disabled={busy || !name.trim()}
                    className="osdl:h-auto osdl:w-full osdl:justify-between osdl:rounded-sm osdl:px-3 osdl:py-2 osdl:text-left"
                    onClick={() => selectRoom(roomRef)}
                  >
                    <span className="osdl:truncate osdl:text-xs osdl:font-medium">
                      {label}
                    </span>
                    {isCurrent && (
                      <span className="osdl:rounded-sm osdl:bg-background/80 osdl:px-1.5 osdl:py-0.5 osdl:text-2xs osdl:text-muted-foreground">
                        {translate("capsule.simulation.builder.currentRoom")}
                      </span>
                    )}
                  </StatefulButton>
                );
              })}
            </div>
          </div>
        )}

        {initial && !choosing && (
          <div className="osdl:space-y-2">
            <AnimatedTabs value={assetType} onValueChange={setAssetType}>
              <AnimatedTabsList
                fullWidth
                size="xs"
                aria-label={translate("capsule.simulation.builder.title")}
              >
                {ASSET_TYPE_TABS.map((tabType) => (
                  <AnimatedTabsTrigger key={tabType} value={tabType}>
                    {translate(
                      `capsule.simulation.builder.assetTypes.${tabType}`,
                    )}
                  </AnimatedTabsTrigger>
                ))}
              </AnimatedTabsList>
            </AnimatedTabs>
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={translate("capsule.simulation.builder.search")}
              aria-label={translate("capsule.simulation.builder.search")}
              leading={
                <Search className="osdl:size-3.5 osdl:text-muted-foreground" />
              }
              className="osdl:text-xs"
            />
            <div
              role="group"
              aria-label={translate(
                "capsule.simulation.builder.categories.all",
              )}
              className="osdl:flex osdl:flex-wrap osdl:gap-1"
            >
              <button
                type="button"
                aria-pressed={tag === ""}
                onClick={() => setTag("")}
                className={`osdl:rounded-sm osdl:border osdl:px-2 osdl:py-0.5 osdl:text-2xs osdl:transition-colors ${
                  tag === ""
                    ? "osdl:border-foreground/25 osdl:bg-secondary osdl:font-medium osdl:text-foreground"
                    : "osdl:border-border/70 osdl:bg-background/70 osdl:text-muted-foreground osdl:hover:text-foreground"
                }`}
              >
                {translate("capsule.simulation.builder.categories.all")}
              </button>
              {CATEGORY_CHIP_ORDER.map((categoryKey) => {
                const active = tag === categoryKey;
                return (
                  <button
                    key={categoryKey}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTag(active ? "" : categoryKey)}
                    className={`osdl:rounded-sm osdl:border osdl:px-2 osdl:py-0.5 osdl:text-2xs osdl:transition-colors ${
                      active
                        ? "osdl:border-foreground/25 osdl:bg-secondary osdl:font-medium osdl:text-foreground"
                        : "osdl:border-border/70 osdl:bg-background/70 osdl:text-muted-foreground osdl:hover:text-foreground"
                    }`}
                  >
                    {translate(
                      `capsule.simulation.builder.categories.${categoryKey}`,
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {initial && !choosing && (
        <div className="custom-scrollbar osdl:min-h-24 osdl:flex-1 osdl:overflow-y-auto osdl:p-3">
          <p className="osdl:mb-2.5 osdl:text-2xs osdl:text-muted-foreground">
            {switchingHub
              ? translate("capsule.simulation.builder.hubSwitching")
              : translate("capsule.simulation.builder.availableAssets", {
                  count: assets.length,
                })}
          </p>
          {catalog.isPending && (
            <p
              role="status"
              className="osdl:py-4 osdl:text-xs osdl:text-muted-foreground"
            >
              {translate("capsule.simulation.builder.loading")}
            </p>
          )}
          {catalog.isError && (
            <div
              role="alert"
              className="osdl:space-y-2 osdl:rounded-sm osdl:border osdl:border-destructive/30 osdl:bg-destructive/5 osdl:p-2.5 osdl:text-xs osdl:text-destructive"
            >
              <p>{translate("capsule.simulation.hubLoadFailed")}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void catalog.refetch()}
              >
                {translate("capsule.simulation.retryHub")}
              </Button>
            </div>
          )}
          <div className="osdl:flex osdl:flex-col osdl:gap-2">
            {assets.map((asset) => {
              const displayName = translate(
                `capsule.simulation.instruments.${asset.name}`,
                { defaultValue: asset.display_name },
              );
              const simulatable = isSimulatableAsset(asset);
              const disabled = busy || initial.instruments.length >= 64;
              return (
                <button
                  key={asset.manifest_digest}
                  type="button"
                  disabled={disabled}
                  className="osdl:group osdl:flex osdl:w-full osdl:items-center osdl:gap-2.5 osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-background/85 osdl:p-2 osdl:text-left osdl:transition-colors osdl:hover:border-foreground/25 osdl:hover:bg-accent/40 osdl:disabled:pointer-events-none osdl:disabled:opacity-50"
                  style={{ touchAction: "none" }}
                  onPointerDown={(event) => {
                    if (event.button === 0 && event.isPrimary) {
                      event.currentTarget.setPointerCapture(event.pointerId);
                      onPick(asset, event.pointerId);
                    }
                  }}
                  onClick={(event) => {
                    if (
                      event.detail &&
                      !event.currentTarget.contains(
                        document.elementFromPoint(event.clientX, event.clientY),
                      )
                    )
                      return;
                    onAdd(asset);
                  }}
                >
                  <AssetThumbnail
                    asset={asset}
                    label={displayName}
                    failed={Boolean(failedThumbnails[asset.manifest_digest])}
                    onError={() =>
                      setFailedThumbnails((previous) =>
                        previous[asset.manifest_digest]
                          ? previous
                          : { ...previous, [asset.manifest_digest]: true },
                      )
                    }
                  />
                  <span className="osdl:min-w-0 osdl:flex-1 osdl:space-y-1">
                    <span className="osdl:block osdl:truncate osdl:text-xs osdl:font-medium osdl:text-foreground">
                      {displayName}
                    </span>
                    <span className="osdl:block osdl:truncate osdl:font-mono osdl:text-2xs osdl:text-muted-foreground">
                      {asset.namespace}/{asset.name}
                    </span>
                    <span className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-1">
                      <span className="osdl:rounded-sm osdl:border osdl:border-border/70 osdl:bg-muted/50 osdl:px-1.5 osdl:py-0.25 osdl:font-mono osdl:text-2xs osdl:text-muted-foreground">
                        v{asset.version}
                      </span>
                      <span
                        className={`osdl:rounded-sm osdl:px-1.5 osdl:py-0.25 osdl:text-2xs ${
                          simulatable
                            ? "osdl:bg-emerald-500/12 osdl:text-emerald-700 osdl:dark:text-emerald-400"
                            : "osdl:bg-muted osdl:text-muted-foreground"
                        }`}
                      >
                        {translate(
                          simulatable
                            ? "capsule.simulation.builder.capabilities.simulatable"
                            : "capsule.simulation.builder.capabilities.visualModel",
                        )}
                      </span>
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    title={translate("capsule.simulation.builder.addAsset")}
                    className="osdl:grid osdl:size-7 osdl:shrink-0 osdl:place-items-center osdl:rounded-sm osdl:border osdl:border-border/70 osdl:bg-background osdl:text-muted-foreground osdl:transition-colors osdl:group-hover:border-foreground/25 osdl:group-hover:text-foreground"
                  >
                    <Plus className="osdl:size-3.5" />
                  </span>
                </button>
              );
            })}
          </div>
          {!catalog.isPending && !catalog.isError && assets.length === 0 && (
            <p className="osdl:py-4 osdl:text-xs osdl:text-muted-foreground">
              {translate("capsule.simulation.builder.empty")}
            </p>
          )}
          {catalog.hasNextPage && (
            <StatefulButton
              state={catalog.isFetchingNextPage ? "loading" : "idle"}
              loadingText={translate("capsule.simulation.builder.loading")}
              variant="outline"
              size="sm"
              className="osdl:mt-3 osdl:w-full"
              onClick={() => void catalog.fetchNextPage()}
            >
              {translate("capsule.simulation.builder.more")}
            </StatefulButton>
          )}
        </div>
      )}
      {(error || roomChoices.isError) && (
        <p role="alert" className="osdl:p-3 osdl:text-xs osdl:text-destructive">
          {error || translate("capsule.simulation.hubLoadFailed")}
        </p>
      )}
    </section>
  );
}
