import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PluginFailureError } from "@liyanlabs/plugin-sdk";
import {
  PluginLifecycle,
  ResourceRegistry,
  createTestPreferences,
  createTestToolAdapter,
} from "./__fixtures__/clientModuleContextFixture";
import { laboratoryAuthority } from "./core/laboratoryAuthority";
import { callOpenSDLOperation } from "./core/opensdlClient";
import { setDocumentVisibilityState } from "./core/documentVisibility.testHelper";
import { ViewActiveProvider } from "./core/viewActive";
import type { OsdlDevicesResponse } from "./contract";
import { useOsdlDevices } from "./hooks/queries/useOsdlDevicesQuery";
import { workflowService } from "./workflow/service";
import {
  deviceAddress,
  OpenSDLProvider,
  simulationAddress,
  registerResources,
  observeCommand,
  refreshDevices,
  type OpenSDLContext,
} from "./runtime";
const model = (revision: number) => ({
  schema_version: 2,
  model_id: "balance",
  run_id: "one",
  revision,
  time_s: 0,
  motion: {},
  values: { mass_g: 18.4 },
});
const runningInspection = {
  devices: [],
  config: {
    connection: { mode: "local" },
    instance: "lab",
    registry_path: "",
    espnow_gateway_ports: [],
    config_path: null,
  },
  status: { state: "running", last_error: null },
};
afterEach(() => {
  setDocumentVisibilityState("visible");
  vi.useRealTimers();
});
function fixture() {
  const owner = new PluginLifecycle(),
    resources = new ResourceRegistry();
  const call = vi.fn(
    async (
      _operation: string,
      _args: object,
      _options: unknown,
    ): Promise<unknown> => ({
      devices: [
        {
          device_id: "balance",
          device_type: "balance",
          description: "",
          online: true,
          actions: [],
          last_status: {
            device_id: "balance",
            timestamp: 10,
            properties: { model_state: model(1) },
          },
        },
      ],
    }),
  );
  const context = {
    identity: "installation",
    signal: owner.signal,
    effect: owner.effect,
    resources: resources.scope(owner),
    ...createTestToolAdapter((operation, args, options) =>
      call(operation, args, options),
    ),
    preferences: createTestPreferences(),
    users: { lookup: async () => ({}) },
  } as unknown as OpenSDLContext;
  registerResources(context);
  return { owner, context, call };
}
it("does no business polling until requested, shares two holders, and stops when the final holder leaves", async () => {
  vi.useFakeTimers();
  const test = fixture(),
    source = test.context.resources.source(deviceAddress);
  await vi.advanceTimersByTimeAsync(10000);
  expect(test.call).not.toHaveBeenCalled();
  const first = source.subscribe(() => {}),
    second = source.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(test.call).toHaveBeenCalledTimes(1);
  expect(source.getSnapshot().status).toBe("live");
  first();
  await vi.advanceTimersByTimeAsync(5000);
  expect(test.call).toHaveBeenCalledTimes(2);
  second();
  await vi.advanceTimersByTimeAsync(10000);
  expect(test.call).toHaveBeenCalledTimes(2);
  await test.owner.dispose();
  expect(source.getSnapshot().status).toBe("none");
});
it("publishes a command observation immediately without another poll and retires all resources on authority disposal", async () => {
  vi.useFakeTimers();
  const test = fixture(),
    source = test.context.resources.source<{
      devices: Array<{
        last_status: { properties: { model_state: { revision: number } } };
      }>;
    }>(deviceAddress),
    off = source.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  observeCommand(test.context, {
    status: "succeeded",
    command_id: "chosen",
    device_id: "balance",
    final_status: {
      device_id: "balance",
      timestamp: 11,
      properties: { model_state: model(2) },
    },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(
    source.getSnapshot().value?.devices[0].last_status.properties.model_state
      .revision,
  ).toBe(2);
  expect(test.call).toHaveBeenCalledTimes(1);
  await test.owner.dispose();
  expect(source.getSnapshot().status).toBe("none");
  await vi.advanceTimersByTimeAsync(10000);
  expect(test.call).toHaveBeenCalledTimes(1);
  off();
});

it("routes simulation resources independently and cannot overwrite physical observations", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const inventory = await test.call.getMockImplementation()!(
    "devices.list",
    {},
    null,
  );
  test.call.mockImplementation(async (operation, args, options) => {
    if (operation !== "simulation.observe") return inventory;
    if (!(args as { after?: unknown }).after)
      return {
        cursor: { source: "one", revision: 1 },
        snapshot: inventory,
      } as unknown as typeof inventory;
    return new Promise((_, reject) =>
      (options as { signal: AbortSignal }).signal.addEventListener(
        "abort",
        () => reject(new Error("aborted")),
        { once: true },
      ),
    );
  });
  const lab = test.context.resources.source(deviceAddress);
  const simulation = test.context.resources.source(simulationAddress);
  const offLab = lab.subscribe(() => {}),
    offSimulation = simulation.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(test.call.mock.calls.map((args) => args[0])).toEqual([
    "devices.list",
    "simulation.observe",
    "simulation.observe",
  ]);
  const original = lab.getSnapshot();
  observeCommand(
    test.context,
    {
      status: "succeeded",
      command_id: "chosen",
      device_id: "balance",
      final_status: {
        device_id: "balance",
        timestamp: 11,
        properties: { model_state: model(2) },
      },
    },
    simulationAddress,
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(lab.getSnapshot()).toBe(original);
  expect(simulation.getSnapshot()).not.toBe(original);
  offLab();
  offSimulation();
  await test.owner.dispose();
});

it("keeps inventory denied after a subsequent transport failure until an authorized poll succeeds", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const source = test.context.resources.source(deviceAddress);
  const stop = source.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(source.getSnapshot().status).toBe("live");
    const denied = Object.assign(new Error("denied"), { status: 403 });
    test.call
      .mockRejectedValueOnce(denied)
      .mockRejectedValueOnce(new Error("network"));
    await vi.advanceTimersByTimeAsync(10000);
    expect(source.getSnapshot()).toMatchObject({
      status: "failed",
      failure: denied,
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(source.getSnapshot().status).toBe("live");
  } finally {
    stop();
    await test.owner.dispose();
  }
});

it("keeps laboratory authority when only the simulation runtime is stopped", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const authority = laboratoryAuthority(test.context);
  const lab = test.context.resources.source(deviceAddress);
  const simulation = test.context.resources.source(simulationAddress);
  const missing = new PluginFailureError(
    { reason: "runtime_missing", phase: "execution", details: null },
    { status: 503 },
  );
  const offLab = lab.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  test.call.mockRejectedValueOnce(missing);
  const offSimulation = simulation.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(simulation.getSnapshot()).toMatchObject({
    status: "failed",
    failure: missing,
  });
  expect(lab.getSnapshot().status).toBe("live");
  expect(authority.getSnapshot()).toBe(false);

  test.call.mockRejectedValueOnce(missing);
  await expect(
    callOpenSDLOperation(authority.context, "workflow.start", {
      target: "simulation",
    }),
  ).rejects.toBe(missing);
  expect(authority.getSnapshot()).toBe(false);

  const denied = Object.assign(new Error("installation revoked"), {
    status: 403,
  });
  test.call.mockRejectedValueOnce(denied);
  await expect(
    callOpenSDLOperation(authority.context, "simulation.devices", {}),
  ).rejects.toBe(denied);
  expect(authority.getSnapshot()).toBe(true);
  offLab();
  offSimulation();
  await test.owner.dispose();
});

it("withdraws authority on camera denial and restores it after the laboratory feed publishes fresh inventory", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const authority = laboratoryAuthority(test.context);
  const source =
    test.context.resources.source<OsdlDevicesResponse>(deviceAddress);
  const offSource = source.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  const oldInventory = source.getSnapshot();
  expect(oldInventory.status).toBe("live");
  const notify = vi.fn(() => source.getSnapshot());
  const stop = authority.subscribe(notify);
  let complete!: () => void;
  test.call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = () => resolve({ devices: [] });
      }),
  );
  const pending = callOpenSDLOperation(
    authority.context,
    "laboratory.profile.read",
    {},
  );
  const denial = new PluginFailureError(
    { reason: "runtime_missing", phase: "installation", details: null },
    { status: 503 },
  );
  test.call.mockRejectedValueOnce(denial);
  await expect(
    callOpenSDLOperation(authority.context, "camera.snapshot", {}),
  ).rejects.toBe(denial);
  expect(authority.getSnapshot()).toBe(true);
  complete();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await callOpenSDLOperation(authority.context, "devices.list", {});
  expect(authority.getSnapshot()).toBe(true);
  test.call.mockImplementationOnce(async () => ({
    devices: [],
    config: {},
    status: { state: "unavailable" },
  }));
  const nativeSignal = { aborted: false } as AbortSignal;
  await callOpenSDLOperation(
    authority.context,
    "runtime.inspect",
    {},
    { signal: nativeSignal },
  );
  expect(authority.getSnapshot()).toBe(true);
  test.call.mockImplementationOnce(async () => ({
    devices: [],
    config: {},
    status: { state: "running", last_error: null },
  }));
  await callOpenSDLOperation(
    authority.context,
    "runtime.inspect",
    {},
    { signal: nativeSignal },
  );
  await callOpenSDLOperation(authority.context, "devices.list", {});
  expect(authority.getSnapshot()).toBe(true);
  test.call.mockResolvedValueOnce(runningInspection);
  await callOpenSDLOperation(
    authority.context,
    "runtime.inspect",
    {},
    { signal: nativeSignal },
  );
  expect(authority.getSnapshot()).toBe(true);
  await workflowService(authority.context).devices("laboratory");
  expect(authority.getSnapshot()).toBe(true);
  expect(source.getSnapshot()).toBe(oldInventory);
  test.call.mockResolvedValueOnce({ devices: [] });
  await vi.advanceTimersByTimeAsync(5000);
  expect(authority.getSnapshot()).toBe(false);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.results[1].value).toMatchObject({
    status: "live",
    value: { devices: [] },
  });
  stop();
  offSource();
  await test.owner.dispose();
});

it("does not recover from an inventory poll that predates a replacement runtime inspection", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const authority = laboratoryAuthority(test.context);
  const source = test.context.resources.source(deviceAddress);
  const offSource = source.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  test.call.mockRejectedValueOnce(Object.assign(new Error(), { status: 403 }));
  await expect(
    callOpenSDLOperation(authority.context, "camera.snapshot", {}),
  ).rejects.toMatchObject({ status: 403 });
  test.call.mockResolvedValueOnce(runningInspection);
  await callOpenSDLOperation(authority.context, "runtime.inspect", {});

  let resolvePoll!: () => void;
  test.call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolvePoll = () => resolve({ devices: [] });
      }),
  );
  await vi.advanceTimersByTimeAsync(5000);
  const stoppedInspection = {
    ...runningInspection,
    status: { state: "stopped", last_error: null },
  };
  test.call.mockResolvedValueOnce(stoppedInspection);
  await callOpenSDLOperation(authority.context, "runtime.inspect", {});

  resolvePoll();
  test.call.mockResolvedValueOnce(runningInspection);
  await callOpenSDLOperation(authority.context, "runtime.inspect", {});
  await vi.advanceTimersByTimeAsync(0);
  expect(source.getSnapshot()).toMatchObject({
    status: "live",
    value: { devices: [] },
  });
  expect(authority.getSnapshot()).toBe(true);

  await vi.advanceTimersByTimeAsync(5000);
  expect(authority.getSnapshot()).toBe(false);
  offSource();
  await test.owner.dispose();
});

it("requires inventory from the inspected laboratory to recover access", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const authority = laboratoryAuthority(test.context);
  const source = test.context.resources.source(deviceAddress);
  const unsubscribe = source.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  test.call.mockRejectedValueOnce(Object.assign(new Error(), { status: 403 }));
  await expect(
    callOpenSDLOperation(authority.context, "camera.snapshot", {}),
  ).rejects.toMatchObject({ status: 403 });
  test.call.mockResolvedValueOnce({
    ...runningInspection,
    selected_profile_id: "profile-b",
    status: { ...runningInspection.status, profile_id: "profile-b" },
  });
  await callOpenSDLOperation(authority.context, "runtime.inspect", {});

  test.call.mockResolvedValueOnce({ devices: [], profile_id: "profile-a" });
  await vi.advanceTimersByTimeAsync(5000);
  expect(authority.getSnapshot()).toBe(true);

  test.call.mockResolvedValueOnce({ devices: [], profile_id: "profile-b" });
  await vi.advanceTimersByTimeAsync(5000);
  expect(authority.getSnapshot()).toBe(false);
  unsubscribe();
  await test.owner.dispose();
});

it("does not notify resource subscribers when a 5s devices.list poll returns structurally identical data", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const source =
    test.context.resources.source<OsdlDevicesResponse>(deviceAddress);
  const listener = vi.fn();
  const unsubscribe = source.subscribe(listener);
  try {
    await vi.advanceTimersByTimeAsync(0);
    const initialSnapshot = source.getSnapshot();
    const initialNotifications = listener.mock.calls.length;
    expect(initialSnapshot.status).toBe("live");
    expect(test.call).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10000);
    expect(test.call).toHaveBeenCalledTimes(3);
    expect(listener).toHaveBeenCalledTimes(initialNotifications);
    expect(source.getSnapshot()).toBe(initialSnapshot);

    test.call.mockResolvedValueOnce({
      devices: [
        {
          device_id: "balance",
          device_type: "balance",
          description: "Updated balance",
          online: true,
          actions: [],
          last_status: {
            device_id: "balance",
            timestamp: 12,
            properties: { model_state: model(2) },
          },
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(listener).toHaveBeenCalledTimes(initialNotifications + 1);
    expect(source.getSnapshot()).not.toBe(initialSnapshot);
  } finally {
    unsubscribe();
    await test.owner.dispose();
  }
});

it("skips 5s devices.list polling while document is hidden and resumes cleanly", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const source = test.context.resources.source(deviceAddress);
  const unsubscribe = source.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(test.call).toHaveBeenCalledTimes(1);

    setDocumentVisibilityState("hidden");
    await vi.advanceTimersByTimeAsync(15000);
    expect(test.call).toHaveBeenCalledTimes(1);

    setDocumentVisibilityState("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(test.call).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    await test.owner.dispose();
  }
});

it("pauses simulation.observe long-polling when document is hidden and resumes cleanly", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const initialInventory = { devices: [] };
  let observeAttempt = 0;
  let abortedLongPolls = 0;
  test.call.mockImplementation(async (operation, _args, options) => {
    if (operation !== "simulation.observe") return initialInventory;
    observeAttempt += 1;
    if (observeAttempt === 1) {
      return {
        cursor: { source: "sim-1", revision: 1 },
        snapshot: initialInventory,
      };
    }
    return new Promise((_resolve, reject) => {
      const signal = (options as { signal: AbortSignal }).signal;
      signal.addEventListener(
        "abort",
        () => {
          abortedLongPolls += 1;
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        },
        { once: true },
      );
    });
  });
  const source = test.context.resources.source(simulationAddress);
  const unsubscribe = source.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(source.getSnapshot().status).toBe("live");
    expect(observeAttempt).toBe(2);

    setDocumentVisibilityState("hidden");
    await vi.advanceTimersByTimeAsync(15000);
    expect(abortedLongPolls).toBe(1);
    expect(observeAttempt).toBe(2);
    expect(source.getSnapshot().status).toBe("live");

    setDocumentVisibilityState("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(observeAttempt).toBe(3);
  } finally {
    unsubscribe();
    await test.owner.dispose();
  }
});

it("unsubscribes useOsdlDevices while hidden without blank flash and keeps visible unfocused split panes polling", async () => {
  vi.useFakeTimers();
  const test = fixture();
  let devicePollCount = 0;
  let simulationAbortCount = 0;
  let resolveSecondDevicePoll: (() => void) | null = null;
  test.call.mockImplementation(async (operation, _args, options) => {
    if (operation === "simulation.observe") {
      return new Promise((_resolve, reject) => {
        (options as { signal: AbortSignal }).signal.addEventListener(
          "abort",
          () => {
            simulationAbortCount += 1;
            reject(new Error("aborted"));
          },
          { once: true },
        );
      });
    }
    devicePollCount += 1;
    const payload: OsdlDevicesResponse = {
      devices: [
        {
          device_id: `balance-${devicePollCount}`,
          device_type: "balance",
          description: "",
          online: true,
          actions: [],
          last_status: {
            device_id: `balance-${devicePollCount}`,
            timestamp: 10 + devicePollCount,
            properties: { model_state: model(devicePollCount) },
          },
        },
      ],
    };
    if (devicePollCount === 2) {
      return new Promise<OsdlDevicesResponse>((resolve) => {
        resolveSecondDevicePoll = () => resolve(payload);
      });
    }
    return payload;
  });
  let latestDeviceResult!: ReturnType<typeof useOsdlDevices>;
  function Probe({ simulation }: { simulation: boolean }) {
    const result = useOsdlDevices(simulation, false);
    if (!simulation) {
      latestDeviceResult = result;
    }
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const renderProbes = (visible: boolean, active = false) =>
    createElement(ViewActiveProvider, {
      visible,
      active,
      children: createElement(OpenSDLProvider, {
        context: test.context,
        children: [
          createElement(Probe, {
            key: "devices",
            simulation: false,
          }),
          createElement(Probe, {
            key: "simulation",
            simulation: true,
          }),
        ],
      }),
    });
  try {
    await act(() => {
      root.render(renderProbes(false, false));
    });
    await vi.advanceTimersByTimeAsync(15000);
    expect(test.call).not.toHaveBeenCalled();
    expect(latestDeviceResult.data).toBeUndefined();
    expect(latestDeviceResult.isFetching).toBe(false);

    await act(() => {
      root.render(renderProbes(true, false));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(test.call.mock.calls.map(([operation]) => operation)).toEqual([
      "devices.list",
      "simulation.observe",
    ]);
    expect(latestDeviceResult.data?.devices[0].device_id).toBe("balance-1");
    expect(latestDeviceResult.isSuccess).toBe(true);
    expect(latestDeviceResult.isFetching).toBe(false);

    await act(() => {
      root.render(renderProbes(false, false));
    });
    await vi.advanceTimersByTimeAsync(15000);
    expect(simulationAbortCount).toBe(1);
    expect(devicePollCount).toBe(1);
    expect(latestDeviceResult.data?.devices[0].device_id).toBe("balance-1");
    expect(latestDeviceResult.isSuccess).toBe(true);
    expect(latestDeviceResult.isLoading).toBe(false);
    expect(latestDeviceResult.isFetching).toBe(false);

    await act(() => {
      root.render(renderProbes(true, true));
    });
    expect(latestDeviceResult.data?.devices[0].device_id).toBe("balance-1");
    expect(latestDeviceResult.isLoading).toBe(false);
    expect(latestDeviceResult.isFetching).toBe(true);
    await act(async () => {
      resolveSecondDevicePoll?.();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(devicePollCount).toBe(2);
    expect(latestDeviceResult.data?.devices[0].device_id).toBe("balance-2");
    expect(latestDeviceResult.isFetching).toBe(false);
  } finally {
    await act(async () => {
      root.unmount();
    });
    await test.owner.dispose();
  }
});

it("skips yielding simulation updates when all delta changes are stale or identical", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const initialInventory: OsdlDevicesResponse = {
    devices: [
      {
        device_id: "sim:balance",
        device_type: "balance",
        description: "",
        online: true,
        actions: [],
        last_status: {
          device_id: "sim:balance",
          timestamp: 20,
          properties: { model_state: model(2) },
        },
      },
    ],
  };
  let observeStep = 0;
  test.call.mockImplementation(async (operation, _args, options) => {
    if (operation !== "simulation.observe") return initialInventory;
    observeStep += 1;
    if (observeStep === 1) {
      return {
        cursor: { source: "sim-1", revision: 1 },
        snapshot: initialInventory,
      };
    }
    if (observeStep === 2) {
      return {
        cursor: { source: "sim-1", revision: 2 },
        changes: [
          {
            device_id: "sim:balance",
            timestamp: 19,
            properties: { model_state: model(1) },
          },
          {
            device_id: "sim:balance",
            timestamp: 20,
            properties: { model_state: model(2) },
          },
          {
            device_id: "sim:unknown",
            timestamp: 25,
            properties: { model_state: model(3) },
          },
        ],
      };
    }
    if (observeStep === 3) {
      return {
        cursor: { source: "sim-1", revision: 3 },
        changes: [
          {
            device_id: "sim:balance",
            timestamp: 21,
            properties: { model_state: model(3) },
          },
        ],
      };
    }
    return new Promise((_resolve, reject) => {
      (options as { signal: AbortSignal }).signal.addEventListener(
        "abort",
        () => reject(new Error("aborted")),
        { once: true },
      );
    });
  });
  const source =
    test.context.resources.source<OsdlDevicesResponse>(simulationAddress);
  const listener = vi.fn();
  const unsubscribe = source.subscribe(listener);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(observeStep).toBe(4);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(source.getSnapshot().value?.devices[0].last_status?.timestamp).toBe(
      21,
    );
  } finally {
    unsubscribe();
    await test.owner.dispose();
  }
});

it("defers refreshDevices while document is hidden until visible again", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const source = test.context.resources.source(deviceAddress);
  setDocumentVisibilityState("hidden");
  const unsubscribe = source.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(test.call).not.toHaveBeenCalled();

    refreshDevices(test.context, deviceAddress);
    await vi.advanceTimersByTimeAsync(15000);
    expect(test.call).not.toHaveBeenCalled();

    setDocumentVisibilityState("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(test.call).toHaveBeenCalledTimes(1);

    setDocumentVisibilityState("hidden");
    refreshDevices(test.context, deviceAddress);
    await vi.advanceTimersByTimeAsync(15000);
    expect(test.call).toHaveBeenCalledTimes(1);

    setDocumentVisibilityState("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(test.call).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    await test.owner.dispose();
  }
});

it("isolates rapid close and reopen runs so an aborted run's finally cannot clobber the replacement run", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const deferredResolvers: Array<(value: OsdlDevicesResponse) => void> = [];
  test.call.mockImplementation(
    () =>
      new Promise<OsdlDevicesResponse>((resolve) => {
        deferredResolvers.push(resolve);
      }),
  );
  const source =
    test.context.resources.source<OsdlDevicesResponse>(deviceAddress);
  const firstUnsubscribe = source.subscribe(() => {});
  firstUnsubscribe();
  const secondUnsubscribe = source.subscribe(() => {});
  try {
    expect(deferredResolvers).toHaveLength(2);
    deferredResolvers[0]({ devices: [] });
    await vi.advanceTimersByTimeAsync(0);

    deferredResolvers[1]({
      devices: [
        {
          device_id: "balance",
          device_type: "balance",
          description: "",
          online: true,
          actions: [],
          last_status: {
            device_id: "balance",
            timestamp: 10,
            properties: { model_state: model(1) },
          },
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(source.getSnapshot().status).toBe("live");
    expect(source.getSnapshot().value?.devices[0].device_id).toBe("balance");

    observeCommand(test.context, {
      status: "succeeded",
      command_id: "after-reopen",
      device_id: "balance",
      final_status: {
        device_id: "balance",
        timestamp: 11,
        properties: { model_state: model(2) },
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(source.getSnapshot().value?.devices[0].last_status?.timestamp).toBe(
      11,
    );

    refreshDevices(test.context, deviceAddress);
    await vi.advanceTimersByTimeAsync(0);
    expect(deferredResolvers).toHaveLength(3);
  } finally {
    secondUnsubscribe();
    await test.owner.dispose();
  }
});

it("publishes observeCommand mutations that arrive while a devices.list poll is in flight", async () => {
  vi.useFakeTimers();
  const test = fixture();
  const stalePayload: OsdlDevicesResponse = {
    devices: [
      {
        device_id: "balance",
        device_type: "balance",
        description: "",
        online: true,
        actions: [],
        last_status: {
          device_id: "balance",
          timestamp: 10,
          properties: { model_state: model(1) },
        },
      },
    ],
  };
  let resolveSecondPoll!: (value: OsdlDevicesResponse) => void;
  test.call.mockResolvedValueOnce(stalePayload).mockImplementationOnce(
    () =>
      new Promise<OsdlDevicesResponse>((resolve) => {
        resolveSecondPoll = resolve;
      }),
  );
  const source =
    test.context.resources.source<OsdlDevicesResponse>(deviceAddress);
  const listener = vi.fn();
  const unsubscribe = source.subscribe(listener);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(source.getSnapshot().value?.devices[0].last_status?.timestamp).toBe(
      10,
    );
    const notificationsBeforePoll = listener.mock.calls.length;

    await vi.advanceTimersByTimeAsync(5000);
    expect(test.call).toHaveBeenCalledTimes(2);

    observeCommand(test.context, {
      status: "succeeded",
      command_id: "mid-poll",
      device_id: "balance",
      final_status: {
        device_id: "balance",
        timestamp: 12,
        properties: { model_state: model(2) },
      },
    });

    resolveSecondPoll(stalePayload);
    await vi.advanceTimersByTimeAsync(0);
    expect(listener.mock.calls.length).toBeGreaterThan(notificationsBeforePoll);
    expect(source.getSnapshot().value?.devices[0].last_status?.timestamp).toBe(
      12,
    );
  } finally {
    unsubscribe();
    await test.owner.dispose();
  }
});

it("invalidates stale inventory recovery when runtime.profile.create or runtime.profile.delete runs under denied authority", async () => {
  const test = fixture();
  const authority = laboratoryAuthority(test.context);
  const denial = new PluginFailureError(
    { reason: "runtime_missing", phase: "installation", details: null },
    { status: 503 },
  );
  try {
    for (const operation of [
      "runtime.profile.create",
      "runtime.profile.delete",
    ] as const) {
      test.call.mockRejectedValueOnce(denial);
      await expect(
        callOpenSDLOperation(authority.context, "camera.snapshot", {}),
      ).rejects.toBe(denial);
      expect(authority.getSnapshot()).toBe(true);

      test.call.mockResolvedValueOnce({
        ...runningInspection,
        selected_profile_id: "profile-1",
        status: { ...runningInspection.status, profile_id: "profile-1" },
      });
      await callOpenSDLOperation(authority.context, "runtime.inspect", {});
      const completeRecovery = authority.beginInventoryRecovery();
      expect(completeRecovery).toBeDefined();

      let resolvePending!: () => void;
      test.call.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePending = () => resolve({ devices: [] });
          }),
      );
      const pendingCall = callOpenSDLOperation(
        authority.context,
        "laboratory.profile.read",
        {},
      );

      test.call.mockResolvedValueOnce(runningInspection);
      await callOpenSDLOperation(authority.context, operation, {});
      resolvePending();
      await expect(pendingCall).rejects.toMatchObject({ name: "AbortError" });

      completeRecovery?.("profile-1");
      expect(authority.getSnapshot()).toBe(true);
    }
  } finally {
    await test.owner.dispose();
  }
});
