export type ClientModulePlatform = "web" | "native";
export type ClientModuleRole = "viewer" | "operator" | "manager";
export type PluginDisposer = () => void | Promise<void>;

export interface ClientModuleAccessSnapshot {
  readonly mode: "personal" | "shared";
  readonly role: ClientModuleRole;
  readonly isOwner: boolean;
  readonly canOperate: boolean;
  readonly canManage: boolean;
  readonly teamId?: string;
  readonly teamName?: string;
  readonly shareId?: string;
  readonly shareName?: string;
  readonly ownerUserId?: string;
  readonly ownerName?: string;
  readonly deviceName?: string;
  readonly deviceOnline?: boolean;
}

export interface ClientModuleAccessContext extends ClientModuleAccessSnapshot {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ClientModuleAccessSnapshot;
}

export interface ClientModuleToolCall {
  capabilityKey: string;
  connectionId?: string;
  toolName: string;
  arguments: Record<string, unknown>;
}

export type ConfirmationPreviewFieldFormat =
  | "text"
  | "number"
  | "duration_s"
  | "json"
  | "code";

export type ConfirmationPreviewRiskLevel = "standard" | "high";

export interface ConfirmationPreviewField {
  readonly label_key: string;
  readonly value: string;
  readonly format?: ConfirmationPreviewFieldFormat;
}

export interface ConfirmationPreviewIdentityCard {
  readonly title: string;
  readonly subtitle?: string;
  readonly badge_key?: string;
}

export interface ConfirmationPreview {
  readonly title_key: string;
  readonly summary_key: string;
  readonly warning_key?: string;
  readonly risk_level?: ConfirmationPreviewRiskLevel;
  readonly fields?: readonly ConfirmationPreviewField[];
  readonly identity_card?: ConfirmationPreviewIdentityCard;
}

export interface ClientModuleMediaOfferRequest {
  capabilityKey: string;
  connectionId?: string;
  sourceId: string;
  sdp: string;
}

export interface ClientModuleMediaOfferResult {
  sdp: string;
}

export interface ClientModuleUserProfile {
  displayName: string;
  avatarUrl: string;
}

export interface ClientModulePreferences {
  get<T = unknown>(key: string): T | undefined;
  set(key: string, value: unknown): void;
  subscribe(key: string, listener: () => void): () => void;
}

export const clientModuleImageMIMETypes: readonly [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
];
export const CLIENT_MODULE_IMAGE_LIMIT: 524288;

export interface ClientModuleToolImage {
  type: "image";
  data: string;
  mimeType: (typeof clientModuleImageMIMETypes)[number];
}

export interface ClientModuleToolResult {
  content: Array<
    | { type: "text"; text: string }
    | { type: "json"; json: Record<string, unknown> }
    | ClientModuleToolImage
  >;
  isError: boolean;
}

export interface ClientModuleConnection {
  id: string;
  label: string;
  state:
    | "active"
    | "pending"
    | "authorizing"
    | "reauthentication_required"
    | "revoked"
    | "failed"
    | "unavailable_device"
    | "deleting";
}

export interface ResourceSnapshot<Value> {
  readonly status: "none" | "loading" | "live" | "failed";
  readonly value: Value | undefined;
  readonly failure: unknown;
}

export interface ResourceSource<Value> {
  getSnapshot(): ResourceSnapshot<Value>;
  subscribe(listener: () => void): () => void;
}

export type ResourceFrame<Value> =
  | { ok: true; value: Value }
  | { ok: false; error: unknown };

export interface ResourceProvider<Value = unknown> {
  readonly protocol: string;
  open(
    address: string,
    context: { signal: AbortSignal },
  ): AsyncIterable<ResourceFrame<Value>>;
}

export interface PluginResources {
  register<Value>(provider: ResourceProvider<Value>): () => Promise<void>;
  source<Value = unknown>(address: string): ResourceSource<Value>;
  pin(address: string, signal: AbortSignal): () => void;
}

export interface CapsuleExtensionProps {
  readonly registerCloseGuard?: (guard: () => Promise<boolean>) => () => void;
  readonly onAddressChange?: (address: string) => void;
  readonly address: string;
  readonly resourceVersion?: number;
  readonly active: boolean;
  readonly visible: boolean;
  readonly sessionId: string | null;
  readonly projectId: string | null;
}

export interface CapsuleExtensionDefinition {
  readonly id: string;
  readonly kind: string;
  readonly multiple?: boolean;
  readonly keepMounted?: boolean;
  readonly patterns?: readonly string[];
  readonly priority?: "extension" | "builtin" | "fallback";
  readonly canOpen?: (address: string) => boolean;
  readonly title: (address: string) => string;
  readonly icon?: string;
  readonly initialAddress?: string;
  readonly workspaceAddress?: string;
  readonly autoOpenOnTools?: readonly string[];
}

export interface ClientModuleContext<Body, SettingsBody = unknown> {
  readonly signal: AbortSignal;
  readonly effect: (setup: () => PluginDisposer) => () => Promise<void>;
  readonly sidebarRightTabs: {
    register(
      definition: CapsuleExtensionDefinition,
      Body: Body,
    ): () => Promise<void>;
  };
  readonly settings: {
    register(Body: SettingsBody): () => Promise<void>;
  };
  readonly resources: PluginResources;
  readonly identity: string;
  readonly scopeId: string;
  readonly access: ClientModuleAccessContext;
  readonly installationId: string;
  readonly environment: Readonly<{
    backendUrl: string;
    hubOrigin?: string;
  }>;
  readonly files: {
    read(
      path: string,
      options?: { signal?: AbortSignal },
    ): Promise<{ bytes: Uint8Array; mediaType: string }>;
  };
  readonly tools: {
    call(
      input: ClientModuleToolCall,
      options?: { signal?: AbortSignal },
    ): Promise<ClientModuleToolResult>;
    callAction?(
      input: ClientModuleToolCall,
      options?: { signal?: AbortSignal },
    ): Promise<ClientModuleToolResult>;
  };
  readonly connections: {
    list(
      capabilityKey: string,
      options?: { signal?: AbortSignal },
    ): Promise<ClientModuleConnection[]>;
  };
  readonly media: {
    offer(
      input: ClientModuleMediaOfferRequest,
      options?: { signal?: AbortSignal },
    ): Promise<ClientModuleMediaOfferResult>;
  };
  readonly preferences: ClientModulePreferences;
  readonly users: {
    lookup(
      userIds: string[],
      options?: { signal?: AbortSignal },
    ): Promise<Record<string, ClientModuleUserProfile>>;
  };
}

export interface ClientModuleExports<Body, SettingsBody = unknown> {
  apply(
    context: ClientModuleContext<Body, SettingsBody>,
    config: Record<string, unknown>,
  ): void | Promise<void>;
}

export const pluginFailureReasons: readonly [
  "target_unsupported",
  "package_too_large",
  "size_mismatch",
  "integrity_failed",
  "archive_invalid",
  "receipt_invalid",
  "acquisition_failed",
  "spawn_failed",
  "readiness_timeout",
  "target_incompatible",
  "executable_invalid",
  "manifest_invalid",
  "digest_mismatch",
  "runtime_missing",
  "local_persistence_failed",
  "plugin_method_unsupported",
  "permission_denied",
  "cancelled",
  "plugin_enabled",
  "local_package_missing",
  "device_offline",
  "plugin_busy",
  "runtime_busy",
  "connection_cancelled",
  "runtime_exited",
  "service_unreachable",
  "configuration_unavailable",
  "invalid_connection",
  "invalid_endpoint",
  "invalid_assertion",
  "account_login_required",
  "account_auth_denied",
  "account_mismatch",
  "authorization_expired",
  "grant_inactive",
  "grant_expired",
  "grant_revoked",
  "pairing_required",
  "identity_changed",
  "invalid_invitation",
  "environment_mismatch",
  "snapshot_unavailable",
  "source_lost",
  "device_unavailable",
  "lab_profile_conflict",
  "workflow_invalid",
  "workflow_conflict",
  "workflow_not_found",
  "workflow_incomplete",
  "workflow_check_stale",
  "workflow_busy",
  "workflow_interrupted",
  "workflow_stopped",
  "state_timeout",
  "action_contract_changed",
  "state_timestamp_invalid",
  "command_unknown",
  "command_failed",
  "plugin_inbound_unavailable",
  "plugin_provider_unavailable",
  "runtime_unavailable",
  "local_upload_failed",
  "server_signing_unavailable",
  "transport_unavailable",
  "authority_rejected",
  "protocol_rejected",
  "preparation_unavailable",
  "plugin_diagnostics_unavailable",
  "bootstrap_rejected",
  "output_unavailable",
  "output_invalid_request",
  "binding_missing",
  "binding_invalid",
  "binding_unavailable",
  "binding_refresh_failed",
  "connection_replaced",
  "enrollment_unavailable",
  "enrollment_revoked",
  "enrollment_fenced",
  "enrollment_inactive",
  "generation_changed",
  "owner_changed",
  "device_identity_changed",
  "channel_changed",
  "app_version_changed",
  "catalog_changed",
  "lease_expired",
  "ticket_rejected",
  "acknowledgement_unknown",
  "operation_expired",
  "operation_failed",
  "requirements_unmet",
];

export const pluginFailurePhases: readonly [
  "acquisition",
  "integrity",
  "installation",
  "configuration",
  "spawn",
  "bootstrap",
  "readiness",
  "authorization",
  "transport",
  "execution",
  "shutdown",
];

export type PluginFailureReason = (typeof pluginFailureReasons)[number];
export type PluginFailurePhase = (typeof pluginFailurePhases)[number];
export type PluginFailureResult = "failed" | "unconfirmed";

export interface PluginFailureTarget {
  platform: "windows" | "darwin" | "linux";
  arch: "x64" | "arm64";
}

export interface PluginFailureExecutable {
  format: "pe" | "elf" | "mach_o" | "mach_o_universal";
  targets: PluginFailureTarget[];
}

export interface PluginFailureTargetDetails {
  expected: PluginFailureTarget[];
  actual: PluginFailureTarget;
  program?: string | null;
  detected?: PluginFailureExecutable | null;
}

export type PluginFailure =
  | {
      reason: "target_incompatible";
      phase: "integrity";
      details: PluginFailureTargetDetails;
    }
  | {
      reason: "runtime_exited";
      phase: PluginFailurePhase;
      details: { exit_code: number | null };
    }
  | {
      reason: Exclude<
        PluginFailureReason,
        "target_incompatible" | "runtime_exited"
      >;
      phase: PluginFailurePhase;
      details: null;
    };

export interface PluginFailureContext {
  readonly failureResult?: PluginFailureResult;
  readonly status?: number;
  readonly detail?: string;
  readonly traceId?: string;
  readonly errorRef?: string;
  readonly requestId?: string;
}

export interface PluginClientFailure extends PluginFailureContext {
  readonly id: string;
  readonly message: PluginFailureReason | "plugin_client_unavailable";
  readonly failure?: PluginFailure;
}

export interface PluginFailurePresentation {
  readonly failure: PluginFailure;
  readonly result: PluginFailureResult | null;
  readonly reasonKey: string;
  readonly phaseKey: string;
  readonly statusKey: string;
  readonly retryAllowed: boolean;
  readonly recovery: "verify" | "change_release" | "retry";
}

export class PluginFailureError extends Error {
  readonly failure: PluginFailure;
  readonly failureResult?: PluginFailureResult;
  readonly status?: number;
  readonly detail?: string;
  readonly traceId?: string;
  readonly errorRef?: string;
  readonly requestId?: string;
  constructor(failure: PluginFailure, context?: PluginFailureContext);
}

export class ClientModuleConfirmationCancelled extends Error {
  readonly code: "client_module_confirmation_cancelled";
  constructor();
}

export function isRecord(value: unknown): value is Record<string, unknown>;
export function abortError(): Error;
export function protocolFailure(): PluginFailure;
export function decodePluginFailure(value: unknown): PluginFailure;
export function pluginFailurePresentation(
  failure: PluginFailure,
  result?: PluginFailureResult | null,
): PluginFailurePresentation;
export function pluginClientFailure(
  id: string,
  error: unknown,
): PluginClientFailure;
export function pluginFailureMessage(
  error:
    | { failure?: PluginFailure; failureResult?: PluginFailureResult }
    | undefined,
  fallback: string,
): string;
