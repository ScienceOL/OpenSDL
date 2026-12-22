import assert from "node:assert/strict";
import test from "node:test";
import {
  CLIENT_MODULE_IMAGE_LIMIT,
  ClientModuleConfirmationCancelled,
  PluginFailureError,
  abortError,
  decodePluginFailure,
  isRecord,
  pluginClientFailure,
  pluginFailureMessage,
  pluginFailurePresentation,
  protocolFailure,
} from "./index.js";

test("pluginClientFailure extracts typed failure metadata and hides arbitrary prose", () => {
  const error = new PluginFailureError(
    protocolFailure(),
    {
      failureResult: "failed",
      status: 502,
      detail: "graph_capabilities",
      traceId: "trace-9",
    },
  );
  assert.deepEqual(pluginClientFailure("opensdl", error), {
    id: "opensdl",
    message: "protocol_rejected",
    failure: { reason: "protocol_rejected", phase: "transport", details: null },
    failureResult: "failed",
    status: 502,
    detail: "graph_capabilities",
    traceId: "trace-9",
    errorRef: undefined,
    requestId: undefined,
  });
  assert.deepEqual(pluginClientFailure("opensdl", new Error("secret path")), {
    id: "opensdl",
    message: "plugin_client_unavailable",
  });
});

test("decodePluginFailure and pluginClientFailure reject untrusted reasons, phases, and details", () => {
  assert.throws(() =>
    decodePluginFailure({
      reason: "C:\\Users\\secret\\token.json",
      phase: "transport",
      details: null,
    }),
  );
  assert.throws(() =>
    decodePluginFailure({
      reason: "protocol_rejected",
      phase: "arbitrary_phase",
      details: null,
    }),
  );
  assert.throws(() =>
    decodePluginFailure({
      reason: "protocol_rejected",
      phase: "transport",
      details: { leaked: "/etc/passwd" },
    }),
  );
  assert.deepEqual(
    pluginClientFailure("opensdl", {
      failure: {
        reason: "leaked secret message",
        phase: "transport",
        details: null,
      },
    }),
    {
      id: "opensdl",
      message: "plugin_client_unavailable",
    },
  );
  assert.equal(
    pluginFailureMessage(
      { failure: protocolFailure(), failureResult: "failed" },
      "fallback",
    ),
    "plugins.failure.reasons.protocol_rejected",
  );
  assert.equal(
    pluginFailurePresentation(protocolFailure(), "unconfirmed").recovery,
    "verify",
  );
});

test("exported helpers expose expected constants and guards", () => {
  assert.equal(CLIENT_MODULE_IMAGE_LIMIT, 512 * 1024);
  assert.equal(isRecord({ ok: true }), true);
  assert.equal(isRecord([]), false);
  assert.equal(abortError().name, "AbortError");
  const cancelled = new ClientModuleConfirmationCancelled();
  assert.equal(cancelled.name, "ClientModuleConfirmationCancelled");
  assert.equal(cancelled.code, "client_module_confirmation_cancelled");
});
