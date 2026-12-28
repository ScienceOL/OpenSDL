import {
  abortError,
  isRecord,
  pluginClientFailure,
  type ClientModuleContext,
  type ClientModuleMediaOfferRequest,
  type ClientModuleToolCall,
  type ClientModuleToolResult,
} from "@liyanlabs/plugin-sdk";
import {
  OPENSDL_CAPABILITY_KEY,
  decodeOpenSDLToolResult,
} from "./opensdlClient";
import { readOpenSDLAccessSnapshot } from "./openSDLScope";

export function laboratoryHttpStatus(error: unknown): number | undefined {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : undefined;
}

export function laboratoryInstallationDenied(error: unknown) {
  const status = laboratoryHttpStatus(error);
  return status === 401 || status === 403 || status === 404 || status === 410;
}

function mediaOfferInstallationDenied(error: unknown) {
  const status = laboratoryHttpStatus(error);
  if (status === 401 || status === 404 || status === 410) return true;
  const { failure } = pluginClientFailure("laboratory", error);
  return failure?.phase === "installation";
}

export function laboratoryAccessDenied(
  error: unknown,
  target: "laboratory" | "simulation" = "laboratory",
) {
  if (laboratoryInstallationDenied(error)) return true;
  const { failure } = pluginClientFailure("laboratory", error);
  if (
    target === "simulation" &&
    failure?.phase === "execution" &&
    failure.reason === "runtime_missing"
  )
    return false;
  return (
    failure?.phase === "installation" ||
    failure?.phase === "authorization" ||
    failure?.reason === "runtime_missing" ||
    failure?.reason === "permission_denied"
  );
}

function runtimeTarget(operation: string, args: object) {
  return operation.startsWith("simulation.") ||
    (operation.startsWith("workflow.") &&
      "target" in args &&
      args.target === "simulation")
    ? "simulation"
    : "laboratory";
}

type Context = ClientModuleContext<unknown>;
interface Authority {
  context: Context;
  subscribe(listener: () => void): () => void;
  getSnapshot(): boolean;
  beginInventoryRecovery(): ((profileId?: string) => void) | undefined;
}

const authorities = new WeakMap<Context, Authority>();

const AUTHORITY_MUTATING_OPERATIONS = new Set([
  "runtime.connect",
  "runtime.pair",
  "runtime.stop",
  "runtime.profile.create",
  "runtime.profile.delete",
]);

function confirmsRunningConfiguration(result: unknown, sharedMode = false) {
  if (!isRecord(result)) return false;
  const { config, status } = result;
  if (
    !isRecord(status) ||
    status.state !== "running" ||
    (typeof result.selected_profile_id === "string" &&
      status.profile_id !== result.selected_profile_id)
  )
    return false;
  if (sharedMode) {
    return status.last_error === null || status.last_error === undefined;
  }
  if (status.last_error !== null || !isRecord(config)) return false;
  if (
    typeof config.instance !== "string" ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(config.instance) ||
    typeof config.registry_path !== "string" ||
    (typeof config.config_path !== "string" && config.config_path !== null) ||
    !Array.isArray(config.espnow_gateway_ports) ||
    !config.espnow_gateway_ports.every(
      (port: unknown) => typeof port === "string",
    ) ||
    ("asset_reference" in config &&
      typeof config.asset_reference !== "string" &&
      config.asset_reference !== null)
  )
    return false;
  const { connection } = config;
  return (
    isRecord(connection) &&
    ((connection.mode === "local" &&
      (connection.simulation_only === undefined ||
        typeof connection.simulation_only === "boolean")) ||
      (connection.mode === "remote" &&
        (connection.auth === "account" || connection.auth === "public_key") &&
        typeof connection.endpoint === "string" &&
        !!connection.endpoint.trim()))
  );
}

export function laboratoryAuthority(context: Context): Authority {
  const existing = authorities.get(context);
  if (existing) return existing;
  const listeners = new Set<() => void>();
  let denied = false;
  let generation = 0;
  let inspection: { profileId?: string } | undefined;

  function setDenied(next: boolean) {
    if (next || denied) generation++;
    inspection = undefined;
    if (denied === next) return;
    denied = next;
    for (const listener of listeners) listener();
  }

  async function invokeGuardedTool(
    invoker: (
      input: ClientModuleToolCall,
      options?: { signal?: AbortSignal },
    ) => Promise<ClientModuleToolResult>,
    input: ClientModuleToolCall,
    options?: { signal?: AbortSignal },
  ): Promise<ClientModuleToolResult> {
    if (input.capabilityKey !== OPENSDL_CAPABILITY_KEY) {
      return invoker(input, options);
    }
    const operation = input.toolName;
    const args = input.arguments;
    if (denied && AUTHORITY_MUTATING_OPERATIONS.has(operation)) {
      setDenied(true);
    }
    const started = generation;
    let rawResult: ClientModuleToolResult;
    try {
      rawResult = await invoker(input, options);
    } catch (error) {
      if (
        !options?.signal?.aborted &&
        started === generation &&
        laboratoryAccessDenied(error, runtimeTarget(operation, args))
      ) {
        setDenied(true);
      }
      throw error;
    }
    if (options?.signal?.aborted || started !== generation) {
      throw abortError();
    }
    if (rawResult.isError) {
      try {
        decodeOpenSDLToolResult(operation, rawResult);
      } catch (decodedError) {
        if (
          !options?.signal?.aborted &&
          started === generation &&
          laboratoryAccessDenied(decodedError, runtimeTarget(operation, args))
        ) {
          setDenied(true);
        }
      }
      return rawResult;
    }
    if (denied && operation === "runtime.inspect") {
      const decoded = decodeOpenSDLToolResult<unknown>(operation, rawResult);
      const sharedMode =
        readOpenSDLAccessSnapshot(context.access).mode === "shared";
      if (
        confirmsRunningConfiguration(decoded, sharedMode) &&
        isRecord(decoded)
      ) {
        const selectedId = decoded.selected_profile_id;
        const profileId =
          typeof selectedId === "string" ? selectedId : undefined;
        if (!inspection || inspection.profileId !== profileId) {
          inspection = { profileId };
        }
      } else {
        inspection = undefined;
      }
    }
    return rawResult;
  }

  const baseCallAction = context.tools.callAction;
  const scoped: Context = {
    ...context,
    tools: {
      ...context.tools,
      call: (input, options) =>
        invokeGuardedTool(
          (toolInput, toolOptions) =>
            context.tools.call(toolInput, toolOptions),
          input,
          options,
        ),
      ...(baseCallAction
        ? {
            callAction: (input, options) =>
              invokeGuardedTool(
                (toolInput, toolOptions) =>
                  baseCallAction(toolInput, toolOptions),
                input,
                options,
              ),
          }
        : {}),
    },
    media: {
      ...context.media,
      async offer(
        input: ClientModuleMediaOfferRequest,
        options?: { signal?: AbortSignal },
      ) {
        if (input.capabilityKey !== OPENSDL_CAPABILITY_KEY) {
          return context.media.offer(input, options);
        }
        const started = generation;
        try {
          const answer = await context.media.offer(input, options);
          if (options?.signal?.aborted || started !== generation) {
            throw abortError();
          }
          return answer;
        } catch (error) {
          if (
            !options?.signal?.aborted &&
            started === generation &&
            mediaOfferInstallationDenied(error)
          ) {
            setDenied(true);
          }
          throw error;
        }
      },
    },
  };
  const authority: Authority = {
    context: scoped,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => denied,
    beginInventoryRecovery() {
      const proof = inspection;
      if (!proof) return;
      return (profileId) => {
        if (inspection === proof && profileId === proof.profileId)
          setDenied(false);
      };
    },
  };
  authorities.set(context, authority);
  authorities.set(scoped, authority);
  return authority;
}
