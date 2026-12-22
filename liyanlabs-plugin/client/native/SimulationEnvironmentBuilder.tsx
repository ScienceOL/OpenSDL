import { useState } from "react";
import { Pressable as NativePressable, Text, View } from "react-native";
import { Button, Input, Select, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { SIMULATION_SCENE_MAX_ENTITIES } from "../shared/core/simulationSceneDisplay";
import { useHubOriginMutation } from "../shared/hooks/useHubConfig";
import type { AddDraftAssetResult } from "../shared/hooks/useSimulationDraft";
import type {
  SceneVector,
  SimulationEnvironment,
} from "../shared/hooks/useSimulationEnvironment";
import {
  instrumentCategories,
  useEnvironmentChoices,
  usePlacementCatalog,
} from "../shared/hooks/usePlacementCatalog";
import {
  getDefaultHubOrigin,
  HUB_PRESETS,
  hubOriginHost,
  useHubOrigin,
} from "../shared/service/hubService";
import type { HubAssetVersion } from "../shared/types/hub";
import type { useCatalogDrag } from "./useCatalogDrag";

const prefix = "capsule.simulation.builder";
const DEFAULT_HUB_VALUE = "__default__";

export interface SimulationEnvironmentBuilderProps {
  readonly draftScene: SimulationEnvironment | null;
  readonly busy: boolean;
  readonly hasRoom: boolean;
  readonly error: string;
  readonly hubWritable?: boolean;
  readonly onAdd: (
    asset: HubAssetVersion,
    position?: SceneVector,
  ) => AddDraftAssetResult;
  readonly onChangeRoom: (roomRef: string, name?: string) => void;
  readonly onRename: (name: string) => void;
  readonly beginDrag: ReturnType<typeof useCatalogDrag>["begin"];
}

export function SimulationEnvironmentBuilder({
  draftScene,
  busy,
  hasRoom,
  error,
  hubWritable = false,
  onAdd,
  onChangeRoom,
  onRename,
  beginDrag,
}: SimulationEnvironmentBuilderProps) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();
  const hubOriginMutation = useHubOriginMutation();
  const hubOrigin = useHubOrigin();
  const defaultHubOrigin = getDefaultHubOrigin();
  const baseName = draftScene?.name ?? translate(prefix + ".defaultName");
  const [nameDraft, setNameDraft] = useState<{
    base: string;
    value: string;
  } | null>(null);
  const name =
    nameDraft && nameDraft.base === baseName ? nameDraft.value : baseName;
  const [tag, setTag] = useState("");
  const [placementError, setPlacementError] = useState<
    "overlap" | "benchFull" | null
  >(null);
  const [search, setSearch] = useState("");
  const [choosingRoom, setChoosingRoom] = useState(false);
  const choosing = !draftScene || choosingRoom;
  const catalog = usePlacementCatalog(search, tag, !choosing);
  const { rooms, query: roomChoices } = useEnvironmentChoices(choosing);
  const matchedPreset = HUB_PRESETS.find(
    (preset) => preset.origin === hubOrigin,
  );
  const hubSelectValue =
    !hubOrigin || hubOrigin === defaultHubOrigin
      ? DEFAULT_HUB_VALUE
      : matchedPreset
        ? matchedPreset.origin
        : hubOrigin;
  const hubOptions = [
    {
      value: DEFAULT_HUB_VALUE,
      label: translate(prefix + ".hubPresets.default"),
    },
    ...HUB_PRESETS.map((preset) => ({
      value: preset.origin,
      label: translate(`${prefix}.hubPresets.${preset.id}`),
    })),
    ...(!matchedPreset && hubOrigin && hubOrigin !== defaultHubOrigin
      ? [{ value: hubOrigin, label: hubOriginHost(hubOrigin) || hubOrigin }]
      : []),
  ];
  const handleHubChange = (nextValue: string) => {
    if (!hubWritable || hubOriginMutation.isPending) return;
    const nextOrigin = nextValue === DEFAULT_HUB_VALUE ? null : nextValue;
    void hubOriginMutation.mutateAsync(nextOrigin).catch(() => {});
  };

  function commitName() {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameDraft(null);
      return;
    }
    if (trimmed !== baseName) {
      onRename(trimmed);
    }
  }

  if (choosing) {
    return (
      <View style={{ gap: 8 }}>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Text style={{ color: colors.text }}>
            {translate(prefix + (draftScene ? ".replaceRoom" : ".chooseRoom"))}
          </Text>
          {draftScene && (
            <Button
              size="sm"
              fullWidth={false}
              variant="ghost"
              disabled={busy}
              onPress={() => setChoosingRoom(false)}
            >
              {translate(prefix + ".backToCatalog")}
            </Button>
          )}
        </View>
        <Input
          label={translate(prefix + ".name")}
          value={name}
          onChangeText={(value) => setNameDraft({ base: baseName, value })}
          onBlur={commitName}
          onSubmitEditing={commitName}
          maxLength={128}
        />
        {rooms.map(({ ref: roomRef, label }) => (
          <Button
            key={roomRef}
            loading={busy}
            disabled={busy || !name.trim()}
            onPress={() => {
              onChangeRoom(roomRef, name.trim());
              setChoosingRoom(false);
            }}
          >
            {label}
          </Button>
        ))}
        {(Boolean(error) || roomChoices.isError) && (
          <Text accessibilityRole="alert" style={{ color: colors.error }}>
            {error || translate(prefix + ".unavailable")}
          </Text>
        )}
      </View>
    );
  }

  return (
    <View style={{ gap: 8, paddingVertical: 8 }}>
      <Text style={{ color: colors.text, fontWeight: "600" }}>
        {translate(prefix + ".title")}
      </Text>
      <Text style={{ color: colors.textSecondary }}>
        {translate(prefix + ".touchPlacementHint")}
      </Text>
      <View style={{ gap: 4 }}>
        <Select
          label={translate(prefix + ".hubSwitcherLabel")}
          value={hubSelectValue}
          disabled={!hubWritable || hubOriginMutation.isPending}
          options={hubOptions}
          onChange={handleHubChange}
        />
        {!hubWritable && (
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {translate(prefix + ".hubReadOnlyHint")}
          </Text>
        )}
        {hubOriginMutation.isError && (
          <Text accessibilityRole="alert" style={{ color: colors.error }}>
            {translate(prefix + ".hubSwitchFailed")}
          </Text>
        )}
      </View>
      <Button
        size="sm"
        variant="secondary"
        disabled={busy}
        onPress={() => setChoosingRoom(true)}
      >
        {translate(prefix + ".newRoom")}
      </Button>
      <Input
        label={translate(prefix + ".search")}
        value={search}
        onChangeText={setSearch}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        {["", ...instrumentCategories].map((key) => (
          <Button
            key={key}
            size="sm"
            variant={tag === key ? "secondary" : "ghost"}
            onPress={() => setTag(key)}
          >
            {translate(prefix + ".categories." + (key || "all"))}
          </Button>
        ))}
      </View>
      {catalog.isPending && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: colors.textSecondary }}
        >
          {translate(prefix + ".loading")}
        </Text>
      )}
      {catalog.isError && (
        <Button
          size="sm"
          variant="secondary"
          onPress={() => void catalog.refetch()}
        >
          {translate("capsule.simulation.retryHub")}
        </Button>
      )}
      {catalog.data?.pages
        .flatMap((page) => page.items)
        .map((asset) => {
          const label = translate(
            `capsule.simulation.instruments.${asset.name}`,
            {
              defaultValue: asset.display_name,
            },
          );
          const matchedCategory = asset.tags.find((key) =>
            instrumentCategories.includes(key),
          );
          const categoryLabel = matchedCategory
            ? translate(prefix + ".categories." + matchedCategory, {
                defaultValue: translate(
                  "capsule.simulation.instrument.generic",
                ),
              })
            : translate("capsule.simulation.instrument.generic");
          const disabled =
            busy ||
            !hasRoom ||
            draftScene.instruments.length >= SIMULATION_SCENE_MAX_ENTITIES;
          const place = (position?: SceneVector) => {
            if (!hasRoom) return;
            const result = onAdd(asset, position);
            if (result.ok) {
              setPlacementError(null);
            } else if (result.reason !== "notEditing") {
              setPlacementError(result.reason);
            }
          };
          return (
            <NativePressable
              key={asset.manifest_digest}
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingVertical: 8,
                paddingHorizontal: 14,
                justifyContent: "center",
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.separatorStrong,
                backgroundColor: colors.surface,
                opacity: disabled || pressed ? 0.6 : 1,
              })}
              disabled={disabled}
              onPress={() => place()}
              onLongPress={(event) => beginDrag(asset, event, place)}
            >
              <Text style={{ color: colors.text, textAlign: "center" }}>
                {label +
                  " · " +
                  translate(prefix + ".versionLabel") +
                  " " +
                  asset.version +
                  " · " +
                  categoryLabel}
              </Text>
            </NativePressable>
          );
        })}
      {placementError && (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {translate("capsule.simulation." + placementError)}
        </Text>
      )}
      {catalog.hasNextPage && (
        <Button
          size="sm"
          variant="ghost"
          loading={catalog.isFetchingNextPage}
          onPress={() => void catalog.fetchNextPage()}
        >
          {translate(prefix + ".more")}
        </Button>
      )}
      {Boolean(error) && (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {error}
        </Text>
      )}
    </View>
  );
}
