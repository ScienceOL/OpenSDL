import type {
  ClientModuleAccessContext,
  ClientModuleAccessSnapshot,
} from "@liyanlabs/plugin-sdk";

export const LOWERCASE_UUID_SOURCE =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const NIL_UUID = "00000000-0000-0000-0000-000000000000";

const STRICT_LOWERCASE_UUID_PATTERN = new RegExp(
  `^${LOWERCASE_UUID_SOURCE}$`,
);

export type OpenSDLScope =
  | { readonly mode: "personal"; readonly installationId: string }
  | { readonly mode: "shared"; readonly shareId: string };

export const FAIL_CLOSED_ACCESS_SNAPSHOT: ClientModuleAccessSnapshot =
  Object.freeze({
    mode: "shared",
    role: "viewer",
    isOwner: false,
    canOperate: false,
    canManage: false,
  });

export function isValidLowercaseUuid(value: string): boolean {
  return STRICT_LOWERCASE_UUID_PATTERN.test(value) && value !== NIL_UUID;
}

export function readOpenSDLAccessSnapshot(
  access?: ClientModuleAccessContext | ClientModuleAccessSnapshot | null,
): ClientModuleAccessSnapshot {
  if (!access) return FAIL_CLOSED_ACCESS_SNAPSHOT;
  if ("getSnapshot" in access && typeof access.getSnapshot === "function") {
    return access.getSnapshot();
  }
  return access;
}

export function createOpenSDLScope(params: {
  readonly mode: ClientModuleAccessSnapshot["mode"];
  readonly shareId?: string;
  readonly installationId?: string;
  readonly scopeId?: string;
}): OpenSDLScope {
  if (params.mode === "shared") {
    const scopedShareId =
      params.shareId !== undefined
        ? params.shareId
        : params.scopeId?.startsWith("share:")
          ? params.scopeId.slice("share:".length)
          : "";
    return { mode: "shared", shareId: scopedShareId };
  }
  return { mode: "personal", installationId: params.installationId ?? "" };
}

export function resolveOpenSDLScope(context: {
  readonly installationId?: string;
  readonly scopeId?: string;
  readonly access?:
    | ClientModuleAccessContext
    | ClientModuleAccessSnapshot
    | null;
}): OpenSDLScope {
  const snapshot = readOpenSDLAccessSnapshot(context.access);
  return createOpenSDLScope({
    mode: snapshot.mode,
    shareId: snapshot.shareId,
    installationId: context.installationId,
    scopeId: context.scopeId,
  });
}

export function preferenceScopeKey(scope: OpenSDLScope): string {
  if (scope.mode === "shared") {
    return isValidLowercaseUuid(scope.shareId)
      ? `share:${scope.shareId}`
      : "share:invalid";
  }
  return scope.installationId || "default";
}

export function laboratoryResourceAddress(scope: OpenSDLScope): string | null {
  if (scope.mode === "shared") {
    if (!isValidLowercaseUuid(scope.shareId)) {
      return null;
    }
    return `liyanlabs-resource://opensdl/share:${scope.shareId}/laboratory`;
  }
  return "liyanlabs-resource://opensdl/laboratory";
}
