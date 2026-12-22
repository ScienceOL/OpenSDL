import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useOpenSDL } from "../runtime";
import { useHubOrigin } from "../service/hubService";
import {
  environmentReference,
  starterRoom,
  studio516Room,
} from "../core/environmentAsset";
import { hubKeys, querySimulationCatalog } from "./queries/useHubQueries";
import { useDebounce } from "./useDebounce";

export type PlacementCatalogAssetType = "all" | "instrument" | "model";

export const instrumentCategories = [
  "balance",
  "sensor",
  "heater",
  "stirrer",
  "valve",
  "filtration",
  "centrifuge",
  "pipette",
];
export function usePlacementCatalog(
  search: string,
  tag: string,
  enabled: boolean,
  assetType: PlacementCatalogAssetType = "instrument",
) {
  const { t } = useTranslation();
  const context = useOpenSDL();
  const hubOrigin = useHubOrigin();
  const text = useDebounce(search.trim().toLocaleLowerCase(), 220);
  const names = t("capsule.simulation.instruments", {
    returnObjects: true,
  }) as Record<string, string>;
  const query =
    Object.entries(names).find(
      ([, label]) => label.toLocaleLowerCase() === text,
    )?.[0] ?? text;
  return useInfiniteQuery({
    enabled,
    queryKey: hubKeys.placement(
      context.identity,
      hubOrigin,
      assetType,
      query,
      tag,
    ),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      querySimulationCatalog(
        context,
        {
          type: assetType,
          query: query || undefined,
          tag: tag || undefined,
          limit: 32,
          cursor: pageParam,
        },
        signal,
      ),
    getNextPageParam: (last) => last.next_cursor || undefined,
    staleTime: 60_000,
  });
}
export function useEnvironmentChoices(enabled: boolean) {
  const { t } = useTranslation();
  const context = useOpenSDL();
  const hubOrigin = useHubOrigin();
  const query = useQuery({
    enabled,
    queryKey: hubKeys.environments(context.identity, hubOrigin),
    queryFn: async ({ signal }) => {
      const collected = [];
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 4; pageIndex += 1) {
        const page = await querySimulationCatalog(
          context,
          { type: "scene", tag: "laboratory", limit: 32, cursor },
          signal,
        );
        collected.push(...page.items);
        if (!page.next_cursor || seenCursors.has(page.next_cursor)) {
          break;
        }
        seenCursors.add(page.next_cursor);
        cursor = page.next_cursor;
      }
      return { items: collected };
    },
    staleTime: 60_000,
    retry: false,
  });
  const seenRefs = new Set<string>([studio516Room.ref, starterRoom.ref]);
  const catalogRooms = (query.data?.items ?? [])
    .filter((asset) => asset.tags.includes("laboratory"))
    .flatMap((asset) => {
      const roomRef = environmentReference(asset);
      if (seenRefs.has(roomRef)) {
        return [];
      }
      seenRefs.add(roomRef);
      const fallbackLabel = asset.display_name.trim() || asset.name;
      return [
        {
          ref: roomRef,
          label: t("capsule.simulation.builder.rooms." + asset.name, {
            defaultValue: fallbackLabel,
          }),
        },
      ];
    });
  const rooms = [
    {
      ref: studio516Room.ref,
      label: t("capsule.simulation.builder.rooms.studio-516"),
    },
    {
      ref: starterRoom.ref,
      label: t("capsule.simulation.builder.rooms.starter-bench"),
    },
    ...catalogRooms,
  ];
  return { rooms, query };
}
