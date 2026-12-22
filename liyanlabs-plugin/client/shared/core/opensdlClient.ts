import { toByteArray } from "base64-js";
import {
  CLIENT_MODULE_IMAGE_LIMIT,
  PluginFailureError,
  clientModuleImageMIMETypes,
  decodePluginFailure,
  isRecord,
  pluginFailureReasons,
  protocolFailure,
  type ClientModuleContext,
  type ClientModuleMediaOfferResult,
  type ClientModuleToolImage,
  type ClientModuleToolResult,
  type PluginFailureReason,
} from "@liyanlabs/plugin-sdk";

export const OPENSDL_CAPABILITY_KEY = "opensdl";

export const OPENSDL_ACTION_TOOLS: ReadonlySet<string> = new Set([
  "device.command",
  "runtime.connect",
  "runtime.stop",
  "runtime.pair",
  "runtime.profile.create",
  "runtime.profile.delete",
  "hub.config.update",
  "laboratory.profile.update",
  "camera.nudge",
  "simulation.save",
  "simulation.start",
  "simulation.stop",
  "simulation.reset",
  "simulation.command",
  "simulation.scenes.select",
  "simulation.scenes.create",
  "simulation.scenes.update",
  "simulation.scenes.delete",
  "workflow.save",
  "workflow.start",
  "workflow.confirm",
  "workflow.stop",
]);

const SIMPLE_FAILURE_REASONS = new Set<string>(
  pluginFailureReasons.filter(
    (reason) => reason !== "target_incompatible" && reason !== "runtime_exited",
  ),
);

const VALID_IMAGE_MIME_TYPES = new Set<string>(clientModuleImageMIMETypes);

const DATA_URL_IMAGE_PATTERN =
  /^data:(image\/(?:png|jpeg|webp|gif|svg\+xml));base64,([A-Za-z0-9+/=]+)$/;

export type OpenSDLToolCaller = Pick<ClientModuleContext<unknown>, "tools">;
export type OpenSDLMediaCaller = Pick<ClientModuleContext<unknown>, "media">;

export function isOpenSDLActionTool(toolName: string): boolean {
  return OPENSDL_ACTION_TOOLS.has(toolName);
}

function toToolArguments(args: object | undefined): Record<string, unknown> {
  if (!isRecord(args)) {
    return {};
  }
  return args;
}

function findJsonBlock(
  result: ClientModuleToolResult,
): Record<string, unknown> | undefined {
  for (const block of result.content) {
    if (block.type === "json" && isRecord(block.json)) {
      return block.json;
    }
  }
  return undefined;
}

function findTextBlock(result: ClientModuleToolResult): string | undefined {
  for (const block of result.content) {
    if (block.type === "text" && typeof block.text === "string") {
      return block.text;
    }
  }
  return undefined;
}

function findImageBlock(
  result: ClientModuleToolResult,
): ClientModuleToolImage | undefined {
  for (const block of result.content) {
    if (block.type === "image") {
      return block;
    }
  }
  return undefined;
}

function unwrapStructuredJson(json: Record<string, unknown>): unknown {
  const keys = Object.keys(json);
  if (
    keys.length === 1 &&
    Object.prototype.hasOwnProperty.call(json, "value")
  ) {
    const inner = json.value;
    if (inner === null || typeof inner !== "object" || Array.isArray(inner)) {
      return inner;
    }
  }
  return json;
}

function decodeToolError(result: ClientModuleToolResult): Error {
  const jsonBlock = findJsonBlock(result);
  const textBlock = findTextBlock(result);
  if (jsonBlock && "failure" in jsonBlock && isRecord(jsonBlock.failure)) {
    try {
      const decodedFailure = decodePluginFailure(jsonBlock.failure);
      const detail =
        typeof jsonBlock.detail === "string"
          ? jsonBlock.detail
          : decodedFailure.reason;
      return new PluginFailureError(decodedFailure, { detail });
    } catch {
      return new PluginFailureError(protocolFailure());
    }
  }
  let errorCode: string | undefined;
  let errorMessage: string | undefined;
  if (jsonBlock && isRecord(jsonBlock.error)) {
    if (typeof jsonBlock.error.code === "string") {
      errorCode = jsonBlock.error.code;
    }
    if (typeof jsonBlock.error.message === "string") {
      errorMessage = jsonBlock.error.message;
    }
  } else if (jsonBlock && typeof jsonBlock.detail === "string") {
    errorCode = jsonBlock.detail;
    if (typeof jsonBlock.message === "string") {
      errorMessage = jsonBlock.message;
    }
  }
  if (errorCode && SIMPLE_FAILURE_REASONS.has(errorCode)) {
    return new PluginFailureError(
      {
        reason: errorCode as Exclude<
          PluginFailureReason,
          "target_incompatible" | "runtime_exited"
        >,
        phase: "execution",
        details: null,
      },
      { detail: errorCode },
    );
  }
  const message =
    errorMessage || textBlock || errorCode || "OpenSDL tool execution failed";
  const error = new Error(message);
  if (errorCode) {
    return Object.assign(error, { detail: errorCode });
  }
  return error;
}

function decodeCameraSnapshotResult(
  result: ClientModuleToolResult,
): Record<string, unknown> {
  const imageBlock = findImageBlock(result);
  const jsonBlock = findJsonBlock(result);
  if (imageBlock) {
    if (
      !VALID_IMAGE_MIME_TYPES.has(imageBlock.mimeType) ||
      typeof imageBlock.data !== "string" ||
      imageBlock.data.length === 0
    ) {
      throw new PluginFailureError(protocolFailure());
    }
    let decodedBytes: Uint8Array;
    try {
      decodedBytes = toByteArray(imageBlock.data);
    } catch {
      throw new PluginFailureError(protocolFailure());
    }
    if (
      decodedBytes.byteLength === 0 ||
      decodedBytes.byteLength > CLIENT_MODULE_IMAGE_LIMIT
    ) {
      throw new PluginFailureError(protocolFailure());
    }
    return {
      ...(jsonBlock ?? {}),
      mime_type: imageBlock.mimeType,
      data_url: `data:${imageBlock.mimeType};base64,${imageBlock.data}`,
    };
  }
  if (jsonBlock && typeof jsonBlock.data_url === "string") {
    return jsonBlock;
  }
  throw new PluginFailureError(protocolFailure());
}

export function decodeOpenSDLToolResult<Result>(
  toolName: string,
  result: ClientModuleToolResult,
): Result {
  if (result.isError) {
    throw decodeToolError(result);
  }
  if (toolName === "camera.snapshot") {
    return decodeCameraSnapshotResult(result) as Result;
  }
  const jsonBlock = findJsonBlock(result);
  if (jsonBlock !== undefined) {
    return unwrapStructuredJson(jsonBlock) as Result;
  }
  const textBlock = findTextBlock(result);
  if (textBlock !== undefined) {
    try {
      const parsed: unknown = JSON.parse(textBlock);
      return parsed as Result;
    } catch {
      return textBlock as Result;
    }
  }
  return undefined as Result;
}

export function encodeOpenSDLToolResult(
  value: unknown,
  toolName?: string,
): ClientModuleToolResult {
  if (
    toolName === "camera.snapshot" &&
    isRecord(value) &&
    typeof value.data_url === "string"
  ) {
    const match = DATA_URL_IMAGE_PATTERN.exec(value.data_url);
    if (match) {
      const mimeType = match[1] as ClientModuleToolImage["mimeType"];
      const data = match[2];
      const metadataEntries = Object.entries(value).filter(
        ([entryKey]) => entryKey !== "data_url",
      );
      const content: ClientModuleToolResult["content"] = [
        { type: "image", data, mimeType },
      ];
      if (metadataEntries.length > 0) {
        content.push({
          type: "json",
          json: Object.fromEntries(metadataEntries),
        });
      }
      return { content, isError: false };
    }
  }
  if (isRecord(value)) {
    return { content: [{ type: "json", json: value }], isError: false };
  }
  return { content: [{ type: "json", json: { value } }], isError: false };
}

export async function callOpenSDLTool<Result>(
  context: OpenSDLToolCaller,
  toolName: string,
  args: object = {},
  options?: { signal?: AbortSignal },
): Promise<Result> {
  const rawResult = await context.tools.call(
    {
      capabilityKey: OPENSDL_CAPABILITY_KEY,
      toolName,
      arguments: toToolArguments(args),
    },
    options,
  );
  return decodeOpenSDLToolResult<Result>(toolName, rawResult);
}

export async function callOpenSDLAction<Result>(
  context: OpenSDLToolCaller,
  toolName: string,
  args: object = {},
  options?: { signal?: AbortSignal },
): Promise<Result> {
  if (typeof context.tools.callAction !== "function") {
    throw new PluginFailureError({
      reason: "plugin_method_unsupported",
      phase: "execution",
      details: null,
    });
  }
  const rawResult = await context.tools.callAction(
    {
      capabilityKey: OPENSDL_CAPABILITY_KEY,
      toolName,
      arguments: toToolArguments(args),
    },
    options,
  );
  return decodeOpenSDLToolResult<Result>(toolName, rawResult);
}

export function callOpenSDLOperation<Result>(
  context: OpenSDLToolCaller,
  toolName: string,
  args: object = {},
  options?: { signal?: AbortSignal },
): Promise<Result> {
  return isOpenSDLActionTool(toolName)
    ? callOpenSDLAction<Result>(context, toolName, args, options)
    : callOpenSDLTool<Result>(context, toolName, args, options);
}

export function callOpenSDLMediaOffer(
  context: OpenSDLMediaCaller,
  sourceId: string,
  sdp: string,
  options?: { signal?: AbortSignal },
): Promise<ClientModuleMediaOfferResult> {
  return context.media.offer(
    {
      capabilityKey: OPENSDL_CAPABILITY_KEY,
      sourceId,
      sdp,
    },
    options,
  );
}
