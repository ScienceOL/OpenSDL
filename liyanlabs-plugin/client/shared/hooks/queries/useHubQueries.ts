import { useQuery } from "@tanstack/react-query";

import type {
  HubAssetSummary,
  SimulationCatalogResponse,
} from "../../contract";
import { callOpenSDLTool } from "../../core/opensdlClient";
import { useOpenSDL, type OpenSDLContext } from "../../runtime";
import { useHubOrigin } from "../../service/hubService";
import type {
  HubAssetPage,
  HubAssetType,
  HubAssetVersion,
  HubCapability,
  HubCatalogFilters,
} from "../../types/hub";

export type SimulationCatalogFilterType =
  | "scene"
  | "instrument"
  | "model"
  | "all";

export interface SimulationCatalogParams {
  readonly type: SimulationCatalogFilterType;
  readonly query?: string;
  readonly cursor?: string;
  readonly tag?: string;
  readonly limit?: number;
}

const VALID_HUB_ASSET_TYPES = new Set<HubAssetType>([
  "instrument",
  "robot",
  "sensor",
  "prop",
  "model",
  "scene",
]);

function resolveHubAssetType(rawType: string): HubAssetType {
  if (VALID_HUB_ASSET_TYPES.has(rawType as HubAssetType)) {
    return rawType as HubAssetType;
  }
  return "model";
}

function resolveHubAssetCapabilities(assetType: HubAssetType): HubCapability[] {
  if (assetType === "scene") return ["visual", "scene"];
  if (assetType === "instrument") return ["visual", "simulation"];
  return ["visual"];
}

export function hubAssetSummaryToVersion(
  summary: HubAssetSummary,
): HubAssetVersion {
  const resolvedType = resolveHubAssetType(summary.asset_type);
  return {
    namespace: summary.namespace,
    name: summary.name,
    display_name: summary.display_name || summary.name,
    description: summary.description ?? "",
    tags: summary.tags ?? [],
    version: summary.version,
    manifest_digest: summary.manifest_digest,
    pull_reference: summary.reference,
    type: resolvedType,
    source_format: "gltf",
    capabilities: resolveHubAssetCapabilities(resolvedType),
    license_spdx: "",
    preview: {
      media_type: "model/gltf-binary",
      digest: summary.preview_digest,
      size: 0,
      url: summary.preview_url,
    },
    thumbnail: {
      media_type: "image/png",
      digest: "",
      size: 0,
      url: summary.thumbnail_url,
    },
  };
}

export async function querySimulationCatalog(
  context: Pick<OpenSDLContext, "tools">,
  params: SimulationCatalogParams,
  signal?: AbortSignal,
): Promise<HubAssetPage> {
  const payload: Record<string, unknown> = {
    type: params.type,
  };
  if (params.query) payload.query = params.query;
  if (params.cursor) payload.cursor = params.cursor;
  if (params.tag) payload.tag = params.tag;
  if (params.limit !== undefined) payload.limit = params.limit;
  const response = await callOpenSDLTool<SimulationCatalogResponse>(
    context,
    "simulation.catalog",
    payload,
    { signal },
  );
  return {
    items: (response?.assets ?? []).map(hubAssetSummaryToVersion),
    next_cursor: response?.next_cursor ?? undefined,
  };
}

function toCatalogType(type?: HubAssetType): SimulationCatalogFilterType {
  if (type === "scene") return "scene";
  if (type === "instrument") return "instrument";
  if (
    type === "robot" ||
    type === "sensor" ||
    type === "prop" ||
    type === "model"
  ) {
    return "model";
  }
  return "all";
}

export const hubKeys = {
  all: ["hub"] as const,
  assets: (identity: string, origin: string, filters: HubCatalogFilters) =>
    ["hub", "assets", identity, origin, filters] as const,
  placement: (
    identity: string,
    origin: string,
    filterType: string,
    query: string,
    tag: string,
  ) => ["hub", "placement", identity, origin, filterType, query, tag] as const,
  environments: (identity: string, origin: string) =>
    ["hub", "environments", identity, origin] as const,
};

export function useHubAssets(filters: HubCatalogFilters = {}) {
  const context = useOpenSDL();
  const hubOrigin = useHubOrigin();
  return useQuery({
    queryKey: hubKeys.assets(context.identity, hubOrigin, filters),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      querySimulationCatalog(
        context,
        {
          type: toCatalogType(filters.type),
          query: filters.query,
          cursor: filters.cursor,
          tag: filters.tag,
          limit: filters.limit,
        },
        signal,
      ),
    staleTime: 60_000,
  });
}
