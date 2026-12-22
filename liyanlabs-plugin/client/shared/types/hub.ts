export type HubAssetType =
  | "instrument"
  | "robot"
  | "sensor"
  | "prop"
  | "model"
  | "scene";

export type HubSourceFormat = "gltf" | "openusd";

export type HubCapability =
  | "visual"
  | "scene"
  | "simulation"
  | "opensdl-device";

export type HubSort = "featured" | "recent" | "name";

export interface HubPublicFile {
  media_type: string;
  digest: string;
  size: number;
  url: string;
}

export interface HubAssetBindings {
  device_types?: string[];
}

export interface HubAssetVersion {
  namespace: string;
  name: string;
  display_name: string;
  description: string;
  tags: string[];
  version: string;
  manifest_digest: string;
  pull_reference: string;
  type: HubAssetType;
  source_format: HubSourceFormat;
  capabilities: HubCapability[];
  bindings?: HubAssetBindings;
  license_spdx: string;
  preview: HubPublicFile;
  thumbnail: HubPublicFile;
  published_at?: string;
}

export interface HubAssetPage {
  items: HubAssetVersion[];
  next_cursor?: string;
}

export interface HubCatalogFilters {
  tag?: string;
  query?: string;
  type?: HubAssetType;
  format?: HubSourceFormat;
  capability?: HubCapability;
  sort?: HubSort;
  limit?: number;
  cursor?: string;
}
