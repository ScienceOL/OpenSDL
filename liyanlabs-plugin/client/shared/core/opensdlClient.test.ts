import { describe, expect, it, vi } from "vitest";
import { fromByteArray } from "base64-js";
import {
  CLIENT_MODULE_IMAGE_LIMIT,
  PluginFailureError,
  type ClientModuleToolCall,
  type ClientModuleToolResult,
} from "@liyanlabs/plugin-sdk";
import {
  OPENSDL_ACTION_TOOLS,
  OPENSDL_CAPABILITY_KEY,
  callOpenSDLAction,
  callOpenSDLMediaOffer,
  callOpenSDLOperation,
  callOpenSDLTool,
  decodeOpenSDLToolResult,
  encodeOpenSDLToolResult,
  isOpenSDLActionTool,
} from "./opensdlClient";

describe("opensdlClient", () => {
  it("classifies mutating OpenSDL tools as actions and read-only tools as queries", () => {
    expect(OPENSDL_ACTION_TOOLS.size).toBe(22);
    expect(isOpenSDLActionTool("device.command")).toBe(true);
    expect(isOpenSDLActionTool("runtime.connect")).toBe(true);
    expect(isOpenSDLActionTool("workflow.start")).toBe(true);
    expect(isOpenSDLActionTool("simulation.scenes.delete")).toBe(true);
    expect(isOpenSDLActionTool("devices.list")).toBe(false);
    expect(isOpenSDLActionTool("runtime.inspect")).toBe(false);
    expect(isOpenSDLActionTool("camera.snapshot")).toBe(false);
    expect(isOpenSDLActionTool("workflow.get")).toBe(false);
  });

  it("routes read tools through context.tools.call with capabilityKey opensdl and no connectionId", async () => {
    const call = vi.fn<
      (
        input: ClientModuleToolCall,
        options?: { signal?: AbortSignal },
      ) => Promise<ClientModuleToolResult>
    >(
      async (): Promise<ClientModuleToolResult> => ({
        content: [{ type: "json", json: { devices: ["pump-1"] } }],
        isError: false,
      }),
    );
    const controller = new AbortController();
    const result = await callOpenSDLTool<{ devices: string[] }>(
      { tools: { call } },
      "devices.list",
      { include_offline: true },
      { signal: controller.signal },
    );
    expect(result).toEqual({ devices: ["pump-1"] });
    expect(call).toHaveBeenCalledWith(
      {
        capabilityKey: OPENSDL_CAPABILITY_KEY,
        toolName: "devices.list",
        arguments: { include_offline: true },
      },
      { signal: controller.signal },
    );
    const firstRequest = call.mock.calls[0]?.[0];
    expect(firstRequest).toBeDefined();
    expect("connectionId" in (firstRequest ?? {})).toBe(false);
  });

  it("routes mutating tools through context.tools.callAction and fails closed when unavailable", async () => {
    const call = vi.fn(
      async (): Promise<ClientModuleToolResult> => ({
        content: [{ type: "json", json: { ok: true } }],
        isError: false,
      }),
    );
    const callAction = vi.fn(
      async (): Promise<ClientModuleToolResult> => ({
        content: [{ type: "json", json: { started: true } }],
        isError: false,
      }),
    );
    const actionResult = await callOpenSDLOperation<{ started: boolean }>(
      { tools: { call, callAction } },
      "workflow.start",
      { id: "wf-1" },
    );
    expect(actionResult).toEqual({ started: true });
    expect(callAction).toHaveBeenCalledTimes(1);
    expect(call).not.toHaveBeenCalled();

    await expect(
      callOpenSDLAction({ tools: { call } }, "device.command", {
        device_id: "pump-1",
      }),
    ).rejects.toMatchObject({
      failure: {
        reason: "plugin_method_unsupported",
        phase: "execution",
        details: null,
      },
    });
  });

  it("calls context.media.offer with capabilityKey opensdl, sourceId, and sdp", async () => {
    const offer = vi.fn(async () => ({ sdp: "v=0\r\nanswer" }));
    const controller = new AbortController();
    const answer = await callOpenSDLMediaOffer(
      { media: { offer } },
      "cam-1",
      "v=0\r\noffer",
      { signal: controller.signal },
    );
    expect(answer).toEqual({ sdp: "v=0\r\nanswer" });
    expect(offer).toHaveBeenCalledWith(
      {
        capabilityKey: OPENSDL_CAPABILITY_KEY,
        sourceId: "cam-1",
        sdp: "v=0\r\noffer",
      },
      { signal: controller.signal },
    );
  });

  it("unwraps non-object structured JSON values and encodes/decodes round-trips", () => {
    expect(
      decodeOpenSDLToolResult("runtime.status", encodeOpenSDLToolResult(["a", "b"])),
    ).toEqual(["a", "b"]);
    expect(
      decodeOpenSDLToolResult("runtime.status", encodeOpenSDLToolResult(null)),
    ).toBeNull();
    expect(
      decodeOpenSDLToolResult("runtime.status", encodeOpenSDLToolResult(42)),
    ).toBe(42);
    expect(
      decodeOpenSDLToolResult("runtime.status", {
        content: [{ type: "text", text: '{"state":"running"}' }],
        isError: false,
      }),
    ).toEqual({ state: "running" });
  });

  it("decodes camera.snapshot image blocks, merges metadata, and enforces CLIENT_MODULE_IMAGE_LIMIT", () => {
    const sampleBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const encodedImage = fromByteArray(sampleBytes);
    const decoded = decodeOpenSDLToolResult<{
      data_url: string;
      mime_type: string;
      source_id: string;
      captured_at: number;
    }>("camera.snapshot", {
      content: [
        { type: "image", mimeType: "image/png", data: encodedImage },
        {
          type: "json",
          json: { source_id: "cam-1", captured_at: 1700000000 },
        },
      ],
      isError: false,
    });
    expect(decoded).toEqual({
      source_id: "cam-1",
      captured_at: 1700000000,
      mime_type: "image/png",
      data_url: `data:image/png;base64,${encodedImage}`,
    });

    const oversizedBytes = new Uint8Array(CLIENT_MODULE_IMAGE_LIMIT + 1);
    oversizedBytes[0] = 1;
    expect(() =>
      decodeOpenSDLToolResult("camera.snapshot", {
        content: [
          {
            type: "image",
            mimeType: "image/png",
            data: fromByteArray(oversizedBytes),
          },
        ],
        isError: false,
      }),
    ).toThrowError(PluginFailureError);

    expect(() =>
      decodeOpenSDLToolResult("camera.snapshot", {
        content: [
          {
            type: "image",
            mimeType: "application/octet-stream" as "image/png",
            data: encodedImage,
          },
        ],
        isError: false,
      }),
    ).toThrowError(PluginFailureError);
  });

  it("decodes isError results into PluginFailureError or domain Error with detail", () => {
    expect(() =>
      decodeOpenSDLToolResult("devices.list", {
        content: [
          {
            type: "json",
            json: {
              failure: {
                reason: "permission_denied",
                phase: "authorization",
                details: null,
              },
              detail: "permission_denied",
            },
          },
        ],
        isError: true,
      }),
    ).toThrowError(PluginFailureError);

    let caughtKnown: unknown;
    try {
      decodeOpenSDLToolResult("workflow.start", {
        content: [
          {
            type: "json",
            json: {
              error: { code: "workflow_busy", message: "Workflow already running" },
            },
          },
        ],
        isError: true,
      });
    } catch (error) {
      caughtKnown = error;
    }
    expect(caughtKnown).toBeInstanceOf(PluginFailureError);
    expect((caughtKnown as PluginFailureError).failure.reason).toBe(
      "workflow_busy",
    );

    let caughtDomain: unknown;
    try {
      decodeOpenSDLToolResult("device.command", {
        content: [
          {
            type: "json",
            json: {
              error: { code: "temperature_out_of_range", message: "Too hot" },
            },
          },
        ],
        isError: true,
      });
    } catch (error) {
      caughtDomain = error;
    }
    expect(caughtDomain).toBeInstanceOf(Error);
    expect((caughtDomain as Error & { detail?: string }).message).toBe(
      "Too hot",
    );
    expect((caughtDomain as Error & { detail?: string }).detail).toBe(
      "temperature_out_of_range",
    );
  });
});
