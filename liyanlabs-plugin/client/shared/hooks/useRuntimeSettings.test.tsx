import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  PluginFailureError,
  type ClientModuleAccessContext,
  type ClientModuleContext,
  type ClientModulePreferences,
} from "@liyanlabs/plugin-sdk";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import { useLaboratoryProfile } from "./useLaboratoryProfile";
import { useRuntimeSettings } from "./useRuntimeSettings";
import {
  baseConfig,
  mountHookProbe,
  mountRuntimeSettingsProbe,
  type HookProbeHandle,
  type RuntimeSettingsProbeHandle,
} from "./useRuntimeSettings.testHarness";

const fixture = vi.hoisted(() => ({
  identity: "inst-runtime-test",
  scopeId: "personal:inst-runtime-test",
  access: undefined as ClientModuleAccessContext | undefined,
  call: vi.fn(),
  tools: undefined as ClientModuleContext<unknown>["tools"] | undefined,
  media: undefined as ClientModuleContext<unknown>["media"] | undefined,
  preferences: undefined as ClientModulePreferences | undefined,
  users: { lookup: async () => ({}) },
}));

vi.mock("../runtime", () => ({
  useOpenSDL: () => fixture,
  refreshDevices: vi.fn(),
}));

const personalAccess = createPersonalClientModuleAccess();
const toolAdapter = createTestToolAdapter((operation, args, options) =>
  fixture.call(operation, args, options),
);
fixture.access = personalAccess;
fixture.scopeId = personalScopeId(fixture.identity);
fixture.tools = toolAdapter.tools;
fixture.media = toolAdapter.media;
fixture.preferences = createTestPreferences();

let probe: RuntimeSettingsProbeHandle | undefined;
let profileProbe:
  | HookProbeHandle<ReturnType<typeof useLaboratoryProfile>>
  | undefined;

afterEach(async () => {
  await probe?.unmount();
  await profileProbe?.unmount();
  probe = undefined;
  profileProbe = undefined;
  fixture.call.mockReset();
});

function bindFixture() {
  fixture.access = personalAccess;
  fixture.scopeId = personalScopeId(fixture.identity);
}

it("blocks laboratory writes for a connected read-only profile", async () => {
  bindFixture();
  const revision = "1bf85325-fe43-4efd-8e80-7631a98a2008";
  fixture.call.mockImplementation(async (method: string) => {
    if (method !== "runtime.inspect") throw new Error("unexpected split read");
    return {
      config: baseConfig,
      status: {
        state: "running",
        last_error: null,
        laboratory: {
          name: "Paired Lab",
          description: "",
          revision,
          writable: false,
        },
      },
    };
  });
  probe = await mountRuntimeSettingsProbe();
  expect(probe.model.laboratory?.name).toBe("Paired Lab");
  await act(() =>
    probe!.model.act("laboratory.profile.update", {
      name: "Other Lab",
      description: "",
      revision,
    }),
  );
  expect(fixture.call.mock.calls.map(([method]) => method)).toEqual([
    "runtime.inspect",
  ]);
});

it("keeps the profile draft after a revision conflict until the current server version is loaded", async () => {
  bindFixture();
  const initial = {
    name: "Research Lab",
    description: "",
    revision: "95fdfd20-12f8-4edc-82f5-66dda522c8c7",
    writable: true,
  };
  const latest = {
    ...initial,
    name: "New server name",
    revision: "278bbf2b-32b6-4075-bb53-489d2f24787b",
  };
  fixture.call.mockImplementation(async (method: string) => {
    if (method === "runtime.inspect")
      return {
        config: baseConfig,
        status: { state: "running", last_error: null, laboratory: initial },
      };
    if (method === "laboratory.profile.read") return latest;
    if (method === "laboratory.profile.update")
      throw new PluginFailureError({
        reason: "lab_profile_conflict",
        phase: "execution",
        details: null,
      });
    return { state: "running", last_error: null, laboratory: initial };
  });
  profileProbe = await mountHookProbe(() =>
    useLaboratoryProfile(useRuntimeSettings()),
  );
  expect(fixture.call.mock.calls.map(([method]) => method)).toEqual([
    "runtime.inspect",
  ]);
  await act(() =>
    profileProbe!.current.edit("description", "  first line\n  second line  "),
  );
  await act(() => profileProbe!.current.save());
  expect(profileProbe.current.description).toBe(
    "  first line\n  second line  ",
  );
  expect(fixture.call).toHaveBeenCalledWith(
    "laboratory.profile.update",
    {
      name: "Research Lab",
      description: "  first line\n  second line  ",
      revision: initial.revision,
    },
    { signal: expect.any(AbortSignal) },
  );
  expect(profileProbe.current.profileError).toBe("conflict");
  expect(profileProbe.current.canSave).toBe(false);
  await act(() => profileProbe!.current.reload?.());
  expect(profileProbe.current.name).toBe("New server name");
  expect(profileProbe.current.profileError).toBeUndefined();
  expect(profileProbe.current.reload).toBeUndefined();
});

it("reports the unconfirmed action and preserves the configuration draft", async () => {
  bindFixture();
  fixture.call.mockImplementation(async (operation: string) =>
    operation === "runtime.inspect"
      ? { config: baseConfig, status: { state: "stopped" } }
      : { state: "stopped" },
  );
  probe = await mountRuntimeSettingsProbe();
  await act(() =>
    probe!.model.setConfig({ ...baseConfig, registry_path: "unsaved" }),
  );
  fixture.call.mockRejectedValueOnce(
    new PluginFailureError(
      { reason: "generation_changed", phase: "authorization", details: null },
      {
        failureResult: "unconfirmed",
        traceId: "trace-1",
        requestId: "request-1",
      },
    ),
  );
  await act(() => probe!.model.act("runtime.connect"));
  expect(probe.model.failure).toMatchObject({
    failureResult: "unconfirmed",
    message: "generation_changed",
  });
  expect(probe.model.config?.registry_path).toBe("unsaved");
});

it("shows feedback only on the active action, blocks duplicate submits, and permits retry after failure", async () => {
  bindFixture();
  vi.mocked(fixture.call).mockImplementation(async (operation: string) =>
    operation === "runtime.inspect"
      ? { config: baseConfig, status: { state: "stopped" } }
      : { state: "stopped" },
  );
  probe = await mountRuntimeSettingsProbe();
  let reject!: (error: Error) => void;
  fixture.call.mockImplementation(async (operation: string) =>
    operation === "runtime.connect"
      ? new Promise((_resolve, fail) => {
          reject = fail;
        })
      : { state: "running" },
  );
  let pending!: Promise<boolean>;
  await act(async () => {
    pending = probe!.model.act("runtime.connect");
    await probe!.model.act("runtime.connect");
  });
  expect(
    fixture.call.mock.calls.filter((call) => call[0] === "runtime.connect"),
  ).toHaveLength(1);
  expect(probe.model.actionState("runtime.connect")).toBe("loading");
  expect(probe.model.actionState("runtime.stop")).toBe("idle");
  await act(async () => {
    reject(new Error("Device unavailable"));
    await pending;
  });
  expect(probe.model.actionState("runtime.connect")).toBe("error");
  expect(probe.model.error).toBe("plugin_client_unavailable");
  fixture.call.mockResolvedValue({
    config: baseConfig,
    status: { state: "running" },
  });
  await act(() => probe!.model.act("runtime.connect"));
  expect(probe.model.actionState("runtime.connect")).toBe("success");
  expect(probe.model.actionState("runtime.stop")).toBe("idle");
  fixture.call.mockRejectedValueOnce(
    Object.assign(new Error("Cancelled"), { name: "AbortError" }),
  );
  await act(() => probe!.model.act("runtime.stop"));
  expect(probe.model.actionState("runtime.stop")).toBe("idle");
  expect(probe.model.error).toBe("");
  expect(probe.model.busy).toBe(false);
  fixture.call.mockResolvedValue({ state: "stopped" });
  await act(() => probe!.model.act("runtime.stop"));
  expect(probe.model.actionState("runtime.stop")).toBe("success");
});

it("clears previously configured optional model, config path, and blank gateway ports in the saved payload", async () => {
  bindFixture();
  fixture.call.mockImplementation(async (operation: string, args: unknown) =>
    operation === "runtime.connect"
      ? { config: args, status: { state: "running" } }
      : operation === "runtime.inspect"
        ? {
            config: {
              ...baseConfig,
              asset_reference: "hub/model@digest",
              config_path: "config.yaml",
              espnow_gateway_ports: ["COM3"],
            },
            status: { state: "stopped" },
          }
        : { state: "stopped" },
  );
  probe = await mountRuntimeSettingsProbe();
  await act(() =>
    probe!.model.setConfig({
      ...probe!.model.config!,
      asset_reference: "  ",
      config_path: "",
      espnow_gateway_ports: ["", "  ", " COM4 "],
    }),
  );
  expect(probe.model.dirty).toBe(true);
  await act(() => probe!.model.save());
  expect(probe.model.dirty).toBe(false);
  expect(
    fixture.call.mock.calls.filter((call) => call[0] === "runtime.status"),
  ).toHaveLength(0);
  expect(fixture.call).toHaveBeenCalledWith(
    "runtime.connect",
    {
      ...baseConfig,
      asset_reference: null,
      config_path: null,
      espnow_gateway_ports: ["COM4"],
    },
    { signal: expect.any(AbortSignal) },
  );
});

it("switching to a remote lab clears local device bindings and preserves remote drafts and submits one credential-free connection", async () => {
  bindFixture();
  fixture.call.mockImplementation(async (operation: string, args: unknown) =>
    operation === "runtime.connect"
      ? { config: args, status: { state: "running" } }
      : operation === "runtime.inspect"
        ? {
            config: {
              ...baseConfig,
              connection: { mode: "local", simulation_only: true },
              config_path: "/local/lab.yaml",
              registry_path: "/local/registry",
              espnow_gateway_ports: ["/local/serial"],
            },
            status: { state: "stopped" },
          }
        : { state: "stopped" },
  );
  probe = await mountRuntimeSettingsProbe();
  await act(() => probe!.model.setMode("account"));
  expect(probe.model.config).toMatchObject({
    connection: { mode: "remote", auth: "account", endpoint: "" },
    config_path: null,
    registry_path: "",
    espnow_gateway_ports: [],
  });
  await act(() =>
    probe!.model.setConfig({
      ...probe!.model.config!,
      instance: "thinkpad-lab",
      connection: {
        mode: "remote",
        endpoint: " http://100.64.0.9:50051 ",
        auth: "account",
      },
    }),
  );
  await act(() => probe!.model.setMode("local"));
  await act(() => probe!.model.setMode("account"));
  expect(probe.model.config?.connection).toMatchObject({
    auth: "account",
    endpoint: " http://100.64.0.9:50051 ",
  });
  expect(probe.model.dirty).toBe(true);
  await act(() => probe!.model.save());
  expect(probe.model.dirty).toBe(false);
  expect(
    fixture.call.mock.calls.filter((call) => call[0] === "runtime.connect"),
  ).toHaveLength(1);
  expect(fixture.call).toHaveBeenCalledWith(
    "runtime.connect",
    expect.objectContaining({
      instance: "thinkpad-lab",
      connection: {
        mode: "remote",
        endpoint: "http://100.64.0.9:50051",
        auth: "account",
      },
    }),
    { signal: expect.any(AbortSignal) },
  );
});

it("keeps Runner normalization, exposes a configured retry, and recovers rejected obsolete config", async () => {
  bindFixture();
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "runtime.inspect") throw new Error("invalid_connection");
    return { state: "stopped" };
  });
  probe = await mountRuntimeSettingsProbe();
  expect(probe.model.config?.connection.mode).toBe("local");
  await act(() =>
    probe!.model.setConfig({
      ...baseConfig,
      connection: { mode: "remote", auth: "account", endpoint: "100.64.0.9" },
    }),
  );
  const canonical = {
    ...baseConfig,
    connection: {
      mode: "remote",
      auth: "account",
      endpoint: "http://100.64.0.9:50051",
    },
  };
  fixture.call.mockResolvedValue({
    config: canonical,
    status: { state: "running" },
  });
  await act(() => probe!.model.save());
  expect(probe.model.config).toEqual(canonical);
  expect(probe.model.dirty).toBe(false);
  fixture.call.mockResolvedValue({
    config: canonical,
    status: {
      state: "configured",
      last_error: {
        reason: "account_mismatch",
        phase: "authorization",
        details: null,
      },
    },
  });
  await act(() => probe!.model.save());
  expect(probe.model.attached).toBe(false);
  expect(probe.model.error).toBe("account_mismatch");
  expect(probe.model.failure?.failure).toEqual({
    reason: "account_mismatch",
    phase: "authorization",
    details: null,
  });
  expect(probe.model.actionState("runtime.connect")).toBe("error");
});

it("retains unconfirmed HTTP cause and safe correlation in the runtime failure state", async () => {
  bindFixture();
  fixture.call.mockImplementation(async (operation: string) =>
    operation === "runtime.inspect"
      ? { config: baseConfig, status: { state: "stopped" } }
      : { state: "stopped" },
  );
  probe = await mountRuntimeSettingsProbe();
  const failure = {
    reason: "generation_changed",
    phase: "authorization",
    details: null,
  } as const;
  fixture.call.mockRejectedValue(
    new PluginFailureError(failure, {
      failureResult: "unconfirmed",
      traceId: "trace-1",
      errorRef: "ERR-12345678",
    }),
  );
  await act(() => probe!.model.act("runtime.connect"));
  expect(probe.model.failure).toMatchObject({
    failure,
    failureResult: "unconfirmed",
    traceId: "trace-1",
    errorRef: "ERR-12345678",
  });
});

it("explicit re-pair shares the save/connect result and carries no persisted replacement flag", async () => {
  bindFixture();
  const paired = {
    ...baseConfig,
    connection: {
      mode: "remote",
      auth: "public_key",
      endpoint: "https://100.64.0.9:50051",
    },
  };
  fixture.call.mockImplementation(async (operation: string) =>
    operation === "runtime.inspect"
      ? { config: paired, status: { state: "configured" } }
      : { state: "configured" },
  );
  probe = await mountRuntimeSettingsProbe();
  fixture.call.mockResolvedValue({
    config: paired,
    status: { state: "running" },
  });
  await act(() => probe!.model.save("runtime.pair"));
  expect(fixture.call).toHaveBeenCalledWith(
    "runtime.pair",
    expect.objectContaining({ connection: paired.connection }),
    { signal: expect.any(AbortSignal) },
  );
  expect(probe.model.config).toEqual(paired);
  expect(probe.model.dirty).toBe(false);
  expect(probe.model.actionState("runtime.pair")).toBe("success");
});

it("loads the saved endpoint when the initial runtime snapshot reports unavailable", async () => {
  bindFixture();
  const connection = {
    mode: "remote" as const,
    auth: "public_key" as const,
    endpoint: "https://100.64.0.9:50051",
  };
  fixture.call.mockImplementation(async (method: string) => {
    if (method !== "runtime.inspect") throw new Error("unexpected split read");
    return {
      config: { ...baseConfig, connection },
      status: { state: "unavailable", last_error: null },
    };
  });
  probe = await mountRuntimeSettingsProbe();
  expect(probe.model.config?.connection).toEqual(connection);
  expect(probe.model.dirty).toBe(false);
  expect(probe.model.state).toBe("unavailable");
  expect(probe.model.canRepair).toBe(false);
});

it("keeps saved labs while opening a new draft and selects the exact saved profile", async () => {
  bindFixture();
  const firstProfile = {
    id: "156293de-2c82-4e58-a63f-0b324c701d89",
    adopted: true,
    has_physical: true,
    connection: {
      mode: "remote" as const,
      auth: "account" as const,
      endpoint: "http://100.64.0.1:50051",
    },
  };
  const secondProfile = {
    id: "ec609028-5e38-47d8-a186-b2561b33dd94",
    adopted: false,
    has_physical: true,
    connection: {
      mode: "remote" as const,
      auth: "public_key" as const,
      endpoint: "https://100.64.0.2:50051",
    },
  };
  const connections = [firstProfile, secondProfile];
  const inspection = (
    profile: typeof firstProfile | typeof secondProfile,
    state: string,
  ) => ({
    connections,
    selected_profile_id: profile.id,
    config: { ...baseConfig, connection: profile.connection },
    status: { state, profile_id: profile.id, last_error: null },
  });
  fixture.call.mockImplementation(async (method: string) =>
    method === "runtime.inspect"
      ? inspection(firstProfile, "running")
      : method === "runtime.stop"
        ? { state: "stopped", last_error: null }
        : inspection(secondProfile, "configured"),
  );
  probe = await mountRuntimeSettingsProbe();
  expect(probe.model.selectedProfileId).toBe(firstProfile.id);
  await act(() => probe!.model.beginAddConnection());
  expect(probe.model.addingConnection).toBe(true);
  expect(probe.model.connections).toEqual(connections);
  await act(() => probe!.model.selectConnection(secondProfile));
  expect(fixture.call).toHaveBeenCalledWith(
    "runtime.connect",
    {
      profile_id: secondProfile.id,
      connection: secondProfile.connection,
    },
    { signal: expect.any(AbortSignal) },
  );
  expect(probe.model.addingConnection).toBe(false);
  expect(probe.model.selectedProfileId).toBe(secondProfile.id);
  expect(probe.model.config?.connection).toEqual(secondProfile.connection);
  expect(probe.model.state).toBe("configured");
  expect(probe.model.connections).toEqual(connections);
  await act(() => probe!.model.act("runtime.stop"));
  expect(fixture.call).toHaveBeenCalledWith(
    "runtime.stop",
    { profile_id: secondProfile.id },
    { signal: expect.any(AbortSignal) },
  );

  fixture.call.mockResolvedValueOnce({
    config: baseConfig,
    status: { state: "running", last_error: null },
  });
  await act(() => probe!.model.act("runtime.connect", baseConfig));
  expect(probe.model.connections).toEqual([]);
  expect(probe.model.selectedProfileId).toBeNull();
  await act(() => probe!.model.act("runtime.stop"));
  expect(fixture.call).toHaveBeenLastCalledWith(
    "runtime.stop",
    {},
    { signal: expect.any(AbortSignal) },
  );
});

it("canonicalizes icons in useLaboratoryProfile, rejects padded custom data URLs, and clears stale cached connection icon and description on reset", async () => {
  const customPng = "data:image/png;base64,iVBORw0KGgo=";
  const profileConnection = {
    id: "lab-optics-1",
    adopted: false,
    connection: { mode: "local" as const },
    name: "Optics Lab",
    description: "Bench",
    icon: customPng,
    has_physical: true,
  };
  const initial = {
    name: "Optics Lab",
    description: "Bench",
    icon: customPng,
    revision: "rev-icon-1",
    writable: true,
  };
  const resetProfile = {
    name: "Optics Lab",
    description: "",
    revision: "rev-icon-2",
    writable: true,
  };
  fixture.call.mockImplementation(async (method: string) => {
    if (method === "runtime.inspect") {
      return {
        connections: [profileConnection],
        selected_profile_id: profileConnection.id,
        config: baseConfig,
        status: { state: "running", last_error: null, laboratory: initial },
        hub: null,
      };
    }
    if (method === "laboratory.profile.update") {
      return resetProfile;
    }
    return { state: "running", last_error: null, laboratory: initial };
  });
  const combinedProbe = await mountHookProbe(() => {
    const runtime = useRuntimeSettings();
    const profile = useLaboratoryProfile(runtime);
    return { runtime, profile };
  });
  try {
    expect(combinedProbe.current.profile.icon).toBe(customPng);
    expect(combinedProbe.current.profile.canSave).toBe(false);
    expect(combinedProbe.current.runtime.selectedConnection?.icon).toBe(
      customPng,
    );
    expect(combinedProbe.current.runtime.selectedConnection?.description).toBe(
      "Bench",
    );

    await act(() =>
      combinedProbe.current.profile.edit("icon", `  ${customPng}  `),
    );
    expect(combinedProbe.current.profile.icon).toBe("flask");
    expect(combinedProbe.current.profile.canSave).toBe(true);

    await act(() => combinedProbe.current.profile.edit("icon", "flask"));
    await act(() => combinedProbe.current.profile.edit("description", ""));
    expect(combinedProbe.current.profile.icon).toBe("flask");
    expect(combinedProbe.current.profile.canSave).toBe(true);

    await act(() => combinedProbe.current.profile.save());
    expect(fixture.call).toHaveBeenLastCalledWith(
      "laboratory.profile.update",
      {
        name: "Optics Lab",
        description: "",
        revision: "rev-icon-1",
      },
      { signal: expect.any(AbortSignal) },
    );
    expect(combinedProbe.current.profile.icon).toBe("flask");
    expect(combinedProbe.current.profile.canSave).toBe(false);
    expect(combinedProbe.current.runtime.laboratory?.icon).toBeUndefined();
    expect(combinedProbe.current.runtime.selectedConnection?.icon).toBeNull();
    expect(
      combinedProbe.current.runtime.selectedConnection?.description,
    ).toBeNull();
    expect(combinedProbe.current.runtime.connections[0]?.icon).toBeNull();
    expect(
      combinedProbe.current.runtime.connections[0]?.description,
    ).toBeNull();

    await act(() => combinedProbe.current.profile.edit("icon", "flask"));
    expect(combinedProbe.current.profile.canSave).toBe(false);
  } finally {
    await combinedProbe.unmount();
  }
});
