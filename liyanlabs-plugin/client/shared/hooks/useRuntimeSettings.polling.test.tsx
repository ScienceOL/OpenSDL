// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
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
import type { RuntimeStatus } from "../contract";
import { setDocumentVisibilityState } from "../core/documentVisibility.testHelper";
import { runtimeInspectQueryKey } from "./useRuntimeSettings";
import {
  baseConfig,
  mountRuntimeSettingsProbe,
  type RuntimeSettingsProbeHandle,
} from "./useRuntimeSettings.testHarness";

const fixture = vi.hoisted(() => ({
  identity: "inst-default",
  scopeId: "personal:inst-default",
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

afterEach(async () => {
  await probe?.unmount();
  probe = undefined;
  fixture.call.mockReset();
  fixture.identity = "inst-default";
  fixture.scopeId = personalScopeId("inst-default");
  fixture.access = personalAccess;
  setDocumentVisibilityState("visible");
  vi.useRealTimers();
});

function bindFixture(identity = "inst-default") {
  fixture.identity = identity;
  fixture.scopeId = personalScopeId(identity);
  fixture.access = personalAccess;
}

it("keeps a saved laboratory profile when an older status poll completes", async () => {
  vi.useFakeTimers();
  bindFixture();
  const initial = {
    name: "Old Lab",
    description: "",
    revision: "39cfc405-8688-4736-b731-ec7b0ebb7c3d",
    writable: true,
  };
  const updated = {
    name: "New Lab",
    description: "Chemistry",
    revision: "7eec40b4-44ac-4706-a877-db4c3fcf236e",
    writable: true,
  };
  const running = { state: "running", last_error: null, laboratory: initial };
  fixture.call.mockImplementation(async (method: string) =>
    method === "runtime.inspect"
      ? { config: baseConfig, status: running }
      : running,
  );
  probe = await mountRuntimeSettingsProbe();
  expect(probe.model.laboratory).toEqual(initial);
  let finishPoll!: (status: typeof running) => void;
  fixture.call.mockImplementation(async (method: string) => {
    if (method === "laboratory.profile.update") return updated;
    return new Promise<typeof running>((resolve) => {
      finishPoll = resolve;
    });
  });
  await act(() => vi.advanceTimersByTimeAsync(3000));
  const patch = {
    name: "New Lab",
    description: "Chemistry",
    revision: initial.revision,
  };
  await act(() => probe!.model.act("laboratory.profile.update", patch));
  expect(probe.model.laboratory).toEqual(updated);
  expect(fixture.call).toHaveBeenCalledWith(
    "laboratory.profile.update",
    patch,
    { signal: expect.any(AbortSignal) },
  );
  await act(() => finishPoll(running));
  expect(probe.model.laboratory).toEqual(updated);
});

it("preserves the attached view during a transient inspection failure", async () => {
  vi.useFakeTimers();
  bindFixture();
  const profile = {
    name: "Research",
    description: "",
    revision: "rev",
    writable: true,
  };
  fixture.call.mockResolvedValueOnce({
    config: baseConfig,
    status: { state: "running", last_error: null, laboratory: profile },
  });
  fixture.call.mockRejectedValueOnce(new Error("temporarily unavailable"));
  fixture.call.mockResolvedValueOnce({
    config: baseConfig,
    status: {
      state: "unavailable",
      last_error: {
        reason: "service_unreachable",
        phase: "transport",
        details: null,
      },
    },
  });
  fixture.call.mockResolvedValueOnce({
    config: baseConfig,
    status: { state: "running", last_error: null, laboratory: profile },
  });
  probe = await mountRuntimeSettingsProbe();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(probe.model.state).toBe("running");
  expect(probe.model.laboratory).toEqual(profile);
  expect(probe.model.inspectionStale).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(probe.model.state).toBe("running");
  expect(probe.model.laboratory).toEqual(profile);
  expect(probe.model.inspectionStale).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(probe.model.inspectionStale).toBe(false);
});

it("withdraws the attached view when the host rejects access during a competing profile read", async () => {
  vi.useFakeTimers();
  bindFixture();
  const profile = {
    name: "Research",
    description: "",
    revision: "rev",
    writable: true,
  };
  fixture.call.mockResolvedValueOnce({
    config: baseConfig,
    status: { state: "running", last_error: null, laboratory: profile },
  });
  let denyInspection!: (reason: Error) => void;
  fixture.call.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        denyInspection = reject;
      }),
  );
  let finishProfile!: () => void;
  fixture.call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishProfile = () => resolve(profile);
      }),
  );
  probe = await mountRuntimeSettingsProbe();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  let activeRead!: Promise<boolean>;
  await act(() => {
    activeRead = probe!.model.act("laboratory.profile.read");
  });
  await act(() =>
    denyInspection(Object.assign(new Error("forbidden"), { status: 403 })),
  );
  await act(async () => {
    finishProfile();
    expect(await activeRead).toBe(false);
  });
  expect(probe.model.state).toBe("unavailable");
  expect(probe.model.inspectionStale).toBe(false);
  expect(probe.model.laboratory).toBeUndefined();
});

it("keeps a paired address after disconnect and scopes recovery to that saved address", async () => {
  vi.useFakeTimers();
  bindFixture();
  const paired = {
    ...baseConfig,
    connection: {
      mode: "remote" as const,
      auth: "public_key" as const,
      endpoint: "https://100.64.0.9:50051",
    },
  };
  const running = { state: "running", last_error: null };
  const revoked = {
    state: "configured",
    last_error: {
      reason: "grant_revoked",
      phase: "authorization",
      details: null,
    },
  };
  let status: typeof running | typeof revoked = running;
  fixture.call.mockImplementation(async (method: string) => {
    if (method === "runtime.inspect") return { config: paired, status };
    if (method === "runtime.stop")
      return { state: "stopped", last_error: null };
    if (method === "runtime.connect") return { config: paired, status };
    if (method === "runtime.pair")
      return {
        config: paired,
        status: {
          state: "configured",
          last_error: {
            reason: "invalid_invitation",
            phase: "authorization",
            details: null,
          },
        },
      };
    return status;
  });
  probe = await mountRuntimeSettingsProbe();
  await act(() => probe!.model.act("runtime.stop"));
  expect(probe.model.config?.connection).toEqual(paired.connection);
  expect(probe.model.canRepair).toBe(false);
  await act(() => probe!.model.save());
  expect(probe.model.state).toBe("running");
  status = revoked;
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(probe.model.canRepair).toBe(true);
  await act(() =>
    probe!.model.setConfig({
      ...paired,
      connection: { ...paired.connection, endpoint: "100.64.0.13:50051" },
    }),
  );
  expect(probe.model.canRepair).toBe(false);
  await act(() => probe!.model.setConfig(paired));
  expect(probe.model.canRepair).toBe(true);
  await act(() => probe!.model.save("runtime.pair"));
  expect(probe.model.canRepair).toBe(true);
  expect(probe.model.error).toBe("invalid_invitation");
});

it("binds a revocation after an external connection change to the endpoint from the same snapshot", async () => {
  vi.useFakeTimers();
  bindFixture();
  const pairConfig = (endpoint: string) => ({
    ...baseConfig,
    connection: {
      mode: "remote" as const,
      auth: "public_key" as const,
      endpoint,
    },
  });
  let snapshot: {
    config: ReturnType<typeof pairConfig>;
    status: RuntimeStatus;
  } = {
    config: pairConfig("first.example:50051"),
    status: { state: "configured", last_error: null },
  };
  fixture.call.mockImplementation(async (method: string) =>
    method === "runtime.inspect" ? snapshot : snapshot.status,
  );
  probe = await mountRuntimeSettingsProbe();
  snapshot = {
    config: pairConfig("second.example:50051"),
    status: {
      state: "configured",
      last_error: {
        reason: "grant_revoked",
        phase: "authorization",
        details: null,
      },
    },
  };
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(probe.model.config?.connection).toEqual(snapshot.config.connection);
  expect(probe.model.canRepair).toBe(true);
});

it.each(["runtime.connect", "runtime.pair", "runtime.stop"] as const)(
  "keeps %s action provenance when routine status returns the same native cause or no cause",
  async (operation) => {
    vi.useFakeTimers();
    bindFixture();
    const failure = {
      reason: "generation_changed",
      phase: "authorization",
      details: null,
    } as const;
    let lastError: typeof failure | null = null;
    fixture.call.mockImplementation(async (method: string) => {
      if (method === "runtime.inspect")
        return {
          config: baseConfig,
          status: { state: "stopped", last_error: lastError },
        };
      if (method === operation)
        throw new PluginFailureError(failure, {
          failureResult: "unconfirmed",
          traceId: "trace-1",
          errorRef: "ERR-12345678",
        });
      return { state: "stopped", last_error: lastError };
    });
    probe = await mountRuntimeSettingsProbe();
    await act(() => probe!.model.act(operation));
    for (const current of [failure, null]) {
      lastError = current;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(probe.model.failure).toMatchObject({
        failure,
        failureResult: "unconfirmed",
        traceId: "trace-1",
        errorRef: "ERR-12345678",
      });
      expect(probe.model.runtimeFailure?.failure).toEqual(current ?? undefined);
      expect(probe.model.runtimeFailure?.failureResult).toBeUndefined();
      expect(probe.model.actionFailure?.failureResult).toBe("unconfirmed");
      expect(probe.model.error).toBe("generation_changed");
      expect(probe.model.actionState(operation)).toBe("error");
    }
    expect(
      fixture.call.mock.calls.filter((call) => call[0] === "runtime.inspect"),
    ).toHaveLength(3);
    fixture.call.mockImplementation(async (method: string) =>
      method === "runtime.stop"
        ? { state: "stopped", last_error: null }
        : {
            config: baseConfig,
            status: { state: "running", last_error: null },
          },
    );
    await act(() => probe!.model.act(operation));
    expect(probe.model.failure).toBeUndefined();
    expect(probe.model.error).toBe("");
  },
);

it("reloads an external attachment once and preserves a draft across identical snapshots", async () => {
  vi.useFakeTimers();
  bindFixture();
  const remoteConfig = {
    ...baseConfig,
    connection: {
      mode: "remote",
      auth: "account",
      endpoint: "http://100.64.0.9:50051",
    },
  };
  const remote = {
    state: "running",
    instance: "remote",
    last_error: null,
    authorization: {
      lab_id: "remote-id",
      auth: "account",
      access: "operate",
      expires_at: 1234,
    },
  };
  const local = { state: "running", instance: "lab", last_error: null };
  let attachedRemotely = true;
  fixture.call.mockImplementation(async (method: string) =>
    method === "runtime.inspect"
      ? {
          config: attachedRemotely ? remoteConfig : baseConfig,
          status: attachedRemotely ? remote : local,
        }
      : attachedRemotely
        ? remote
        : local,
  );
  probe = await mountRuntimeSettingsProbe();
  expect(probe.model.remote).toBe(true);
  attachedRemotely = false;
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(probe.model.remote).toBe(false);
  expect(probe.model.config).toEqual(baseConfig);
  const draft = { ...baseConfig, instance: "draft" };
  await act(() => probe!.model.setConfig(draft));
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(probe.model.config).toEqual(draft);
  expect(probe.model.dirty).toBe(true);
  expect(
    fixture.call.mock.calls.filter(([method]) => method === "runtime.inspect"),
  ).toHaveLength(3);
});

it("skips state and QueryClient updates on unchanged 3s runtime.inspect polls, keeps visible unfocused split panes polling, and pauses when hidden", async () => {
  vi.useFakeTimers();
  bindFixture("inst-perf");
  const queryClient = new QueryClient();
  const setQueryDataSpy = vi.spyOn(queryClient, "setQueryData");
  const payload = {
    config: baseConfig,
    connections: [],
    selected_profile_id: null,
    hub: {
      origin: "https://hub.liyanlabs.com",
      default_origin: "https://hub.liyanlabs.com",
      custom: false,
    },
    status: {
      state: "running",
      last_error: null,
      laboratory: {
        name: "Perf Lab",
        description: "Bench",
        revision: "rev-1",
        writable: true,
      },
    },
  };
  fixture.call.mockImplementation(async () => structuredClone(payload));
  try {
    probe = await mountRuntimeSettingsProbe({
      visible: true,
      active: true,
      queryClient,
    });
    expect(probe.model.state).toBe("running");
    expect(fixture.call).toHaveBeenCalledTimes(1);
    expect(setQueryDataSpy).toHaveBeenCalledTimes(1);
    expect(
      queryClient.getQueryData(runtimeInspectQueryKey("inst-perf")),
    ).toEqual(payload);
    const settledRenderCount = probe.renderCount;

    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(fixture.call).toHaveBeenCalledTimes(4);
    expect(probe.renderCount).toBe(settledRenderCount);
    expect(setQueryDataSpy).toHaveBeenCalledTimes(1);

    await probe.setSurfaceState({ visible: true, active: false });
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(fixture.call).toHaveBeenCalledTimes(5);

    await probe.setSurfaceState({ visible: false, active: false });
    expect(probe.model.state).toBe("running");
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(fixture.call).toHaveBeenCalledTimes(5);

    await probe.setSurfaceState({ visible: true, active: true });
    expect(fixture.call).toHaveBeenCalledTimes(6);

    await act(() => setDocumentVisibilityState("hidden"));
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(fixture.call).toHaveBeenCalledTimes(6);

    await act(() => setDocumentVisibilityState("visible"));
    expect(fixture.call).toHaveBeenCalledTimes(7);
  } finally {
    queryClient.clear();
  }
});

it("cleans up polling timers on unmount and avoids overlapping polls across rapid visibility toggles", async () => {
  vi.useFakeTimers();
  let resolveFirstInspect!: (value: unknown) => void;
  fixture.call
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstInspect = resolve;
        }),
    )
    .mockResolvedValue({
      config: structuredClone(baseConfig),
      status: { state: "running", last_error: null } satisfies RuntimeStatus,
    });
  const queryClient = new QueryClient();
  try {
    const probe = await mountRuntimeSettingsProbe({
      visible: true,
      active: true,
      queryClient,
    });
    expect(fixture.call).toHaveBeenCalledTimes(1);

    await probe.setSurfaceState({ visible: false, active: false });
    await probe.setSurfaceState({ visible: true, active: true });
    expect(fixture.call).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirstInspect({
        config: structuredClone(baseConfig),
        status: { state: "running", last_error: null } satisfies RuntimeStatus,
      });
      await Promise.resolve();
    });
    expect(fixture.call).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(fixture.call).toHaveBeenCalledTimes(2);

    await probe.unmount();
    await act(() => vi.advanceTimersByTimeAsync(12000));
    expect(fixture.call).toHaveBeenCalledTimes(2);
  } finally {
    queryClient.clear();
  }
});

it("resumes polling after a scheduled poll overlaps an in-flight runtime action", async () => {
  vi.useFakeTimers();
  bindFixture("inst-overlap");
  let currentStatus: RuntimeStatus = { state: "running", last_error: null };
  let resolveStop!: (status: RuntimeStatus) => void;
  fixture.call.mockImplementation(async (method: string) => {
    if (method === "runtime.inspect") {
      return {
        config: structuredClone(baseConfig),
        status: currentStatus,
      };
    }
    if (method === "runtime.stop") {
      return new Promise<RuntimeStatus>((resolve) => {
        resolveStop = resolve;
      });
    }
    return currentStatus;
  });
  const inspectCallCount = () =>
    fixture.call.mock.calls.filter(([method]) => method === "runtime.inspect")
      .length;

  probe = await mountRuntimeSettingsProbe();
  expect(probe.model.state).toBe("running");
  expect(inspectCallCount()).toBe(1);

  let stopAction!: Promise<boolean>;
  await act(() => {
    stopAction = probe!.model.act("runtime.stop");
  });
  expect(probe.model.busy).toBe(true);

  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(inspectCallCount()).toBe(1);

  currentStatus = { state: "stopped", last_error: null };
  await act(async () => {
    resolveStop(currentStatus);
    expect(await stopAction).toBe(true);
  });
  expect(probe.model.busy).toBe(false);
  expect(probe.model.state).toBe("stopped");

  currentStatus = { state: "running", last_error: null };
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(inspectCallCount()).toBe(2);
  expect(probe.model.state).toBe("running");

  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(inspectCallCount()).toBe(3);
});
