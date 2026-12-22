import type { PluginFailure } from "@liyanlabs/plugin-sdk";
export interface OsdlDeviceAction {
  name: string;
  description: string;
  params_schema?: unknown;
}

export interface OsdlDeviceStatus {
  device_id: string;
  timestamp: number;
  properties?: Record<string, unknown> | null;
}

export interface OsdlDevice {
  device_id: string;
  device_type: string;
  description: string;
  /** Optional semantic tag from the bus manifest (e.g. "stirrer", "drain_valve"). */
  role?: string | null;
  online: boolean;
  actions: OsdlDeviceAction[];
  last_status: OsdlDeviceStatus | null;
}

export interface OsdlDevicesResponse {
  profile_id?: string;
  devices: OsdlDevice[];
  cameras?: OsdlCamera[];
  workers?: OsdlWorkerStatus[];
}

export type OsdlWorkerOs = "linux" | "ubuntu" | "windows" | "macos";

export interface OsdlWorkerStatus {
  id: string;
  available: boolean;
  os?: OsdlWorkerOs;
  control_plane?: boolean;
  sampled_at_ms?: number;
  cpu_percent?: number;
  memory_used_bytes?: number;
  memory_total_bytes?: number;
}

export interface OsdlCamera {
  id: string;
  description: string;
}

export interface OsdlSendCommandRequest {
  device_id: string;
  action: string;
  params?: Record<string, unknown>;
  /** Seconds allowed for dispatch acknowledgement. Default 15. */
  timeout_s?: number;
}

export interface OsdlSendCommandResult {
  command_id: string;
  device_id: string;
  status: "accepted" | "succeeded" | "failed" | "cancelled" | "unknown";
  /** Declared device state returned by the completed action. */
  final_status?: {
    device_id: string;
    timestamp: number;
    properties: Record<string, unknown>;
  };
  error?: { kind: string; message: string };
}
export {
  MAX_CUSTOM_LABORATORY_ICON_BYTES,
  MAX_CUSTOM_LABORATORY_ICON_DATA_URL_BYTES,
  isCustomLaboratoryIcon,
  laboratoryIcons,
  normalizeLaboratoryIcon,
  normalizeLaboratoryIconValue,
  type CustomLaboratoryIconDataUrl,
  type LaboratoryIcon,
} from "./core/openSDLLaboratoryIcon";
export const MAX_LABORATORY_DESCRIPTION_LENGTH = 500;
export type LaboratoryMemberRole = "owner" | "admin" | "operator" | "viewer";

export interface LaboratoryMember {
  subject: string;
  role: LaboratoryMemberRole;
  online: boolean;
  username?: string;
  avatar_url?: string;
}

export interface LaboratoryProfile {
  name: string;
  description: string;
  icon?: string;
  revision: string;
  writable: boolean;
  members?: LaboratoryMember[];
}

export interface LabCapabilities {
  has_physical: boolean;
  has_simulation: boolean;
}

export type SimulationState =
  | "stopped"
  | "starting"
  | "running"
  | "error"
  | "unavailable";

export interface SimulationStatus {
  state: SimulationState;
  active_scene_id: string;
  running_scene_id: string | null;
  scene_revision: number;
  device_count: number;
  error_message: string;
  last_error: PluginFailure | null;
}

export interface RuntimeStatus {
  state: string;
  instance?: string | null;
  profile_id?: string;
  last_error: PluginFailure | null;
  capabilities?: LabCapabilities;
  laboratory?: LaboratoryProfile;
  simulation?: SimulationStatus;
  authorization?: {
    lab_id: string;
    auth: "account" | "public_key";
    access: "read" | "operate" | null;
    expires_at: number;
  };
}

export type RuntimeConnection =
  | { mode: "local"; simulation_only?: boolean }
  | { mode: "remote"; auth: "account" | "public_key"; endpoint: string };

export interface SavedLaboratoryConnection {
  id: string;
  adopted: boolean;
  connection: RuntimeConnection;
  name?: string | null;
  description?: string | null;
  icon?: string | null;
  has_physical: boolean;
}

export interface CreateLaboratoryProfileInput {
  name: string;
  description?: string | null;
  icon?: string | null;
  simulation_only: boolean;
  room?: string | null;
}

export interface HubConfigSnapshot {
  origin: string;
  default_origin: string;
  customized: boolean;
  writable: boolean;
}

export interface HubAssetSummary {
  namespace: string;
  name: string;
  display_name: string;
  description: string;
  asset_type: string;
  category: string;
  version: string;
  reference: string;
  manifest_digest: string;
  preview_digest: string;
  preview_url: string;
  thumbnail_url: string;
  tags: string[];
}

export interface SimulationCatalogResponse {
  assets: HubAssetSummary[];
  next_cursor: string | null;
}

export interface SceneArchiveSummary {
  id: string;
  name: string;
  description: string;
  room: string;
  instrument_count: number;
  revision: number;
  created_at_unix: number;
  updated_at_unix: number;
}

export interface SceneArchiveListSnapshot {
  active_scene_id: string;
  running_scene_id: string | null;
  simulation_state: SimulationState;
  scenes: SceneArchiveSummary[];
}

export interface SceneArchiveMutationResult extends SceneArchiveListSnapshot {
  scene: SceneArchiveSummary;
}

export interface CreateSceneArchiveInput {
  name: string;
  description?: string | null;
  room?: string | null;
  clone_from_scene_id?: string | null;
}

export interface UpdateSceneArchiveInput {
  scene_id: string;
  expected_revision: number;
  name?: string;
  description?: string | null;
}
