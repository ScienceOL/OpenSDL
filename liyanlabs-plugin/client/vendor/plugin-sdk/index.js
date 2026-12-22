export const clientModuleImageMIMETypes = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
];

export const CLIENT_MODULE_IMAGE_LIMIT = 512 * 1024;

export const pluginFailureReasons = [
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

export const pluginFailurePhases = [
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

const PERMANENT_FAILURE_REASONS = new Set([
  "target_incompatible",
  "target_unsupported",
  "executable_invalid",
  "manifest_invalid",
  "archive_invalid",
  "digest_mismatch",
  "integrity_failed",
  "size_mismatch",
  "receipt_invalid",
]);

const VALID_REASONS = new Set(pluginFailureReasons);
const VALID_PHASES = new Set(pluginFailurePhases);
const CORRELATION_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const DETAIL_PATTERN = /^[a-z_]{1,96}$/;
const PROGRAM_PART_PATTERN = /^[A-Za-z0-9._+\-]+$/;
const RESERVED_WINDOWS_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function abortError() {
  try {
    return new DOMException("The operation was aborted.", "AbortError");
  } catch {
    const error = new Error("The operation was aborted.");
    error.name = "AbortError";
    return error;
  }
}

export function protocolFailure() {
  return { reason: "protocol_rejected", phase: "transport", details: null };
}

function invalidFailureResponse() {
  throw new Error("Invalid plugin failure response");
}

function strictRecord(value, allowed, required = allowed) {
  if (!isRecord(value)) invalidFailureResponse();
  const keys = Object.keys(value);
  if (
    keys.some((key) => !allowed.includes(key)) ||
    required.some((key) => !Object.prototype.hasOwnProperty.call(value, key))
  ) {
    invalidFailureResponse();
  }
  return value;
}

function decodeTarget(value) {
  const parsed = strictRecord(value, ["platform", "arch"]);
  if (
    (parsed.platform !== "windows" &&
      parsed.platform !== "darwin" &&
      parsed.platform !== "linux") ||
    (parsed.arch !== "x64" && parsed.arch !== "arm64")
  ) {
    invalidFailureResponse();
  }
  return { platform: parsed.platform, arch: parsed.arch };
}

function decodeTargets(value, maxCount) {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxCount) {
    invalidFailureResponse();
  }
  const decoded = value.map(decodeTarget);
  const unique = new Set(
    decoded.map((item) => `${item.platform}/${item.arch}`),
  );
  if (unique.size !== decoded.length) {
    invalidFailureResponse();
  }
  return decoded;
}

function decodeRelativeProgram(value) {
  if (typeof value !== "string" || !value.length || value.length > 512) {
    invalidFailureResponse();
  }
  const parts = value.split("/");
  if (
    parts.length > 32 ||
    parts.some(
      (part) =>
        !PROGRAM_PART_PATTERN.test(part) ||
        part.endsWith(".") ||
        RESERVED_WINDOWS_NAME.test(part.split(".")[0]),
    )
  ) {
    invalidFailureResponse();
  }
  return value;
}

function decodeExecutable(value) {
  const parsed = strictRecord(value, ["format", "targets"]);
  if (
    parsed.format !== "pe" &&
    parsed.format !== "elf" &&
    parsed.format !== "mach_o" &&
    parsed.format !== "mach_o_universal"
  ) {
    invalidFailureResponse();
  }
  const expectedPlatform =
    parsed.format === "pe"
      ? "windows"
      : parsed.format === "elf"
        ? "linux"
        : "darwin";
  const found = decodeTargets(
    parsed.targets,
    parsed.format === "mach_o_universal" ? 2 : 1,
  );
  if (found.some((item) => item.platform !== expectedPlatform)) {
    invalidFailureResponse();
  }
  return { format: parsed.format, targets: found };
}

export function decodePluginFailure(value) {
  const parsed = strictRecord(value, ["reason", "phase", "details"]);
  if (
    typeof parsed.reason !== "string" ||
    typeof parsed.phase !== "string" ||
    !VALID_REASONS.has(parsed.reason) ||
    !VALID_PHASES.has(parsed.phase)
  ) {
    invalidFailureResponse();
  }
  if (parsed.reason === "target_incompatible") {
    if (parsed.phase !== "integrity") invalidFailureResponse();
    const details = strictRecord(
      parsed.details,
      ["expected", "actual", "program", "detected"],
      ["expected", "actual"],
    );
    return {
      reason: "target_incompatible",
      phase: "integrity",
      details: {
        expected: decodeTargets(details.expected, 6),
        actual: decodeTarget(details.actual),
        ...(Object.prototype.hasOwnProperty.call(details, "program")
          ? {
              program:
                details.program === null
                  ? null
                  : decodeRelativeProgram(details.program),
            }
          : {}),
        ...(Object.prototype.hasOwnProperty.call(details, "detected")
          ? {
              detected:
                details.detected === null
                  ? null
                  : decodeExecutable(details.detected),
            }
          : {}),
      },
    };
  }
  if (parsed.reason === "runtime_exited") {
    const details = strictRecord(parsed.details, ["exit_code"]);
    if (
      details.exit_code !== null &&
      (typeof details.exit_code !== "number" ||
        !Number.isInteger(details.exit_code) ||
        details.exit_code < -2147483648 ||
        details.exit_code > 2147483647)
    ) {
      invalidFailureResponse();
    }
    return {
      reason: "runtime_exited",
      phase: parsed.phase,
      details: { exit_code: details.exit_code },
    };
  }
  if (parsed.details !== null) invalidFailureResponse();
  return {
    reason: parsed.reason,
    phase: parsed.phase,
    details: null,
  };
}

export class PluginFailureError extends Error {
  constructor(failure, context = {}) {
    const decoded = decodePluginFailure(failure);
    super(decoded.reason);
    this.name = "PluginFailureError";
    this.failure = decoded;
    this.failureResult = context.failureResult;
    this.status = context.status;
    this.detail = context.detail;
    this.traceId = context.traceId;
    this.errorRef = context.errorRef;
    this.requestId = context.requestId;
  }
}

export class ClientModuleConfirmationCancelled extends Error {
  code = "client_module_confirmation_cancelled";
  constructor() {
    super("Client module confirmation cancelled");
    this.name = "ClientModuleConfirmationCancelled";
  }
}

function correlationValue(input) {
  return typeof input === "string" && CORRELATION_PATTERN.test(input)
    ? input
    : undefined;
}

export function pluginFailurePresentation(failure, result) {
  const permanent = PERMANENT_FAILURE_REASONS.has(failure.reason);
  return {
    failure,
    result: result ?? null,
    reasonKey: `plugins.failure.reasons.${failure.reason}`,
    phaseKey: `plugins.failure.phases.${failure.phase}`,
    statusKey:
      result === "unconfirmed"
        ? "plugins.failure.unconfirmed"
        : "plugins.failure.failed",
    retryAllowed: !permanent && result !== "unconfirmed",
    recovery:
      result === "unconfirmed"
        ? "verify"
        : permanent
          ? "change_release"
          : "retry",
  };
}

export function pluginClientFailure(id, error) {
  let cause = error;
  if (cause instanceof AggregateError && cause.errors.length === 1) {
    cause = cause.errors[0];
  }
  if (!isRecord(cause) || !("failure" in cause)) {
    return { id, message: "plugin_client_unavailable" };
  }
  let failure;
  try {
    failure = decodePluginFailure(cause.failure);
  } catch {
    return { id, message: "plugin_client_unavailable" };
  }
  if (
    cause.failureResult !== undefined &&
    cause.failureResult !== "failed" &&
    cause.failureResult !== "unconfirmed"
  ) {
    return { id, message: "plugin_client_unavailable" };
  }
  return {
    id,
    message: failure.reason,
    failure,
    failureResult: cause.failureResult,
    status:
      typeof cause.status === "number" &&
      Number.isInteger(cause.status) &&
      cause.status >= 100 &&
      cause.status <= 599
        ? cause.status
        : undefined,
    detail:
      typeof cause.detail === "string" && DETAIL_PATTERN.test(cause.detail)
        ? cause.detail
        : undefined,
    traceId: correlationValue(cause.traceId),
    errorRef: correlationValue(cause.errorRef),
    requestId: correlationValue(cause.requestId),
  };
}

export function pluginFailureMessage(error, fallback) {
  if (error?.failureResult === "unconfirmed") {
    return "plugins.failure.unconfirmed";
  }
  return error?.failure
    ? pluginFailurePresentation(error.failure).reasonKey
    : fallback;
}
