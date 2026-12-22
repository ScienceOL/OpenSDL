// @vitest-environment jsdom
import { act, memo } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  createTestClientModuleHarness,
} from "../../__fixtures__/clientModuleContextFixture";
import type { OsdlDevicesResponse } from "../../contract";
import { setDocumentVisibilityState } from "../../core/documentVisibility.testHelper";
import {
  ViewActiveProvider,
  useSurfaceActive,
  useSurfaceVisible,
} from "../../core/viewActive";
import {
  OpenSDLProvider,
  registerResources,
} from "../../runtime";
import { useOsdlDevices } from "./useOsdlDevicesQuery";

function createDeviceResponse(
  deviceId: string,
  timestamp: number,
): OsdlDevicesResponse {
  return {
    devices: [
      {
        device_id: deviceId,
        device_type: "balance",
        description: "",
        online: true,
        actions: [],
        last_status: {
          device_id: deviceId,
          timestamp,
          properties: { mass_g: timestamp },
        },
      },
    ],
  };
}

function createTestOpenSDLContext() {
  const call =
    vi.fn<
      (
        operation: string,
        args: Record<string, unknown>,
        options?: { signal?: AbortSignal },
      ) => Promise<unknown>
    >();
  const harness = createTestClientModuleHarness({
    installationId: "install-query-test",
    identity: "opensdl-query-test",
    handler: (operation, args, options) => call(operation, args, options),
  });
  registerResources(harness.context);
  return { owner: harness.owner, context: harness.context, call };
}

afterEach(() => {
  setDocumentVisibilityState("visible");
  vi.useRealTimers();
});

it("renders once per live telemetry update, reports isFetching false while hidden, and retains snapshots across visibility transitions", async () => {
  vi.useFakeTimers();
  const harness = createTestOpenSDLContext();
  const pendingResolvers: Array<(response: OsdlDevicesResponse) => void> = [];
  harness.call.mockImplementation(
    () =>
      new Promise<OsdlDevicesResponse>((resolve) => {
        pendingResolvers.push(resolve);
      }),
  );

  let renderCount = 0;
  let latest!: ReturnType<typeof useOsdlDevices>;
  function Probe() {
    renderCount += 1;
    latest = useOsdlDevices(false, false);
    return null;
  }

  const root = createRoot(document.createElement("div"));
  const renderSurface = (visible: boolean, active: boolean) =>
    act(() => {
      root.render(
        <ViewActiveProvider visible={visible} active={active}>
          <OpenSDLProvider context={harness.context}>
            <Probe />
          </OpenSDLProvider>
        </ViewActiveProvider>,
      );
    });

  try {
    await renderSurface(false, false);
    await vi.advanceTimersByTimeAsync(15000);
    expect(harness.call).not.toHaveBeenCalled();
    expect(latest.data).toBeUndefined();
    expect(latest.isFetching).toBe(false);
    expect(renderCount).toBe(1);

    await renderSurface(true, false);
    expect(harness.call).toHaveBeenCalledTimes(1);
    expect(latest.isFetching).toBe(true);
    expect(renderCount).toBe(2);

    const rendersBeforeFirstPayload = renderCount;
    await act(async () => {
      pendingResolvers[0](createDeviceResponse("balance-1", 10));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(renderCount - rendersBeforeFirstPayload).toBe(1);
    expect(latest.data?.devices[0].device_id).toBe("balance-1");
    expect(latest.isSuccess).toBe(true);
    expect(latest.isFetching).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(harness.call).toHaveBeenCalledTimes(2);
    const rendersBeforeSecondPayload = renderCount;
    await act(async () => {
      pendingResolvers[1](createDeviceResponse("balance-2", 20));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(renderCount - rendersBeforeSecondPayload).toBe(1);
    expect(latest.data?.devices[0].device_id).toBe("balance-2");

    const rendersBeforeHide = renderCount;
    await renderSurface(false, false);
    expect(renderCount - rendersBeforeHide).toBe(1);
    expect(latest.data?.devices[0].device_id).toBe("balance-2");
    expect(latest.isSuccess).toBe(true);
    expect(latest.isLoading).toBe(false);
    expect(latest.isFetching).toBe(false);

    await vi.advanceTimersByTimeAsync(15000);
    expect(harness.call).toHaveBeenCalledTimes(2);

    const rendersBeforeResume = renderCount;
    await renderSurface(true, true);
    expect(renderCount - rendersBeforeResume).toBe(1);
    expect(harness.call).toHaveBeenCalledTimes(3);
    expect(latest.data?.devices[0].device_id).toBe("balance-2");
    expect(latest.isSuccess).toBe(true);
    expect(latest.isLoading).toBe(false);
    expect(latest.isFetching).toBe(true);

    const rendersBeforeThirdPayload = renderCount;
    await act(async () => {
      pendingResolvers[2](createDeviceResponse("balance-3", 30));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(renderCount - rendersBeforeThirdPayload).toBe(1);
    expect(latest.data?.devices[0].device_id).toBe("balance-3");
    expect(latest.isFetching).toBe(false);
  } finally {
    await act(() => {
      root.unmount();
    });
    await harness.owner.dispose();
  }
});

it("clears retained device snapshots on laboratory access denial so hiding does not serve stale data", async () => {
  vi.useFakeTimers();
  const harness = createTestOpenSDLContext();
  harness.call
    .mockResolvedValueOnce(createDeviceResponse("balance-1", 10))
    .mockRejectedValueOnce(
      Object.assign(new Error("forbidden"), { status: 403 }),
    );

  let latest!: ReturnType<typeof useOsdlDevices>;
  function Probe() {
    latest = useOsdlDevices(false, false);
    return null;
  }

  const root = createRoot(document.createElement("div"));
  const renderSurface = (visible: boolean) =>
    act(() => {
      root.render(
        <ViewActiveProvider visible={visible} active={visible}>
          <OpenSDLProvider context={harness.context}>
            <Probe />
          </OpenSDLProvider>
        </ViewActiveProvider>,
      );
    });

  try {
    await renderSurface(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(latest.data?.devices[0].device_id).toBe("balance-1");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(latest.accessDenied).toBe(true);
    expect(latest.isError).toBe(true);
    expect(latest.isLoading).toBe(false);
    expect(latest.isPending).toBe(false);
    expect(latest.data).toBeUndefined();
    expect(latest.isFetching).toBe(false);

    await renderSurface(false);
    expect(latest.accessDenied).toBe(true);
    expect(latest.isError).toBe(true);
    expect(latest.isLoading).toBe(false);
    expect(latest.isPending).toBe(false);
    expect(latest.data).toBeUndefined();
    expect(latest.isFetching).toBe(false);
  } finally {
    await act(() => {
      root.unmount();
    });
    await harness.owner.dispose();
  }
});

it("preserves non-403 failure state across hide transitions for device and simulation inventories", async () => {
  vi.useFakeTimers();
  const harness = createTestOpenSDLContext();
  harness.call.mockImplementation(async (operation: string) => {
    if (operation === "devices.list") {
      const deviceCalls = harness.call.mock.calls.filter(
        ([calledOp]) => calledOp === "devices.list",
      ).length;
      if (deviceCalls === 1) return createDeviceResponse("balance-1", 10);
      throw new Error("gateway offline");
    }
    const simCalls = harness.call.mock.calls.filter(
      ([calledOp]) => calledOp === "simulation.observe",
    ).length;
    if (simCalls === 1) {
      return {
        cursor: { source: "sim-1", revision: 1 },
        snapshot: createDeviceResponse("sim-balance-1", 10),
      };
    }
    throw new Error("simulation disconnected");
  });

  let latestLive!: ReturnType<typeof useOsdlDevices>;
  let latestSim!: ReturnType<typeof useOsdlDevices>;
  function Probe() {
    latestLive = useOsdlDevices(false, false);
    latestSim = useOsdlDevices(true, false);
    return null;
  }

  const root = createRoot(document.createElement("div"));
  const renderSurface = (visible: boolean) =>
    act(() => {
      root.render(
        <ViewActiveProvider visible={visible} active={visible}>
          <OpenSDLProvider context={harness.context}>
            <Probe />
          </OpenSDLProvider>
        </ViewActiveProvider>,
      );
    });

  try {
    await renderSurface(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(latestLive.data?.devices[0].device_id).toBe("balance-1");
    expect(latestSim.isError).toBe(true);
    expect(latestSim.data).toBeUndefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(latestLive.isError).toBe(true);
    expect(latestLive.isSuccess).toBe(false);
    expect(latestLive.isLoading).toBe(false);
    expect(latestLive.data?.devices[0].device_id).toBe("balance-1");

    await renderSurface(false);
    expect(latestLive.isError).toBe(true);
    expect(latestLive.isSuccess).toBe(false);
    expect(latestLive.isLoading).toBe(false);
    expect(latestLive.data?.devices[0].device_id).toBe("balance-1");
    expect(latestSim.isError).toBe(true);
    expect(latestSim.isSuccess).toBe(false);
    expect(latestSim.isLoading).toBe(false);
    expect(latestSim.data).toBeUndefined();
  } finally {
    await act(() => {
      root.unmount();
    });
    await harness.owner.dispose();
  }
});

it("clears retained simulation snapshots on non-403 failure so hiding and re-showing during reconnect does not resurrect stale devices", async () => {
  vi.useFakeTimers();
  const harness = createTestOpenSDLContext();
  let observeCalls = 0;
  let rejectSecondObserve!: (error: Error) => void;
  let resolveThirdObserve!: (value: {
    cursor: { source: string; revision: number };
    snapshot: OsdlDevicesResponse;
  }) => void;
  harness.call.mockImplementation((operation: string) => {
    if (operation !== "simulation.observe") return Promise.resolve({});
    observeCalls += 1;
    if (observeCalls === 1) {
      return Promise.resolve({
        cursor: { source: "sim-1", revision: 1 },
        snapshot: createDeviceResponse("sim-balance-1", 10),
      });
    }
    if (observeCalls === 2) {
      return new Promise((_resolve, reject) => {
        rejectSecondObserve = reject;
      });
    }
    return new Promise((resolve) => {
      resolveThirdObserve = resolve;
    });
  });

  let latest!: ReturnType<typeof useOsdlDevices>;
  function Probe() {
    latest = useOsdlDevices(true, false);
    return null;
  }

  const root = createRoot(document.createElement("div"));
  const renderSurface = (visible: boolean) =>
    act(() => {
      root.render(
        <ViewActiveProvider visible={visible} active={visible}>
          <OpenSDLProvider context={harness.context}>
            <Probe />
          </OpenSDLProvider>
        </ViewActiveProvider>,
      );
    });

  try {
    await renderSurface(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(latest.data?.devices[0].device_id).toBe("sim-balance-1");
    expect(latest.isSuccess).toBe(true);
    expect(latest.isLoading).toBe(false);

    await act(async () => {
      rejectSecondObserve(new Error("simulation disconnected"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(latest.isError).toBe(true);
    expect(latest.isSuccess).toBe(false);
    expect(latest.isLoading).toBe(false);
    expect(latest.data).toBeUndefined();

    await renderSurface(false);
    expect(latest.isError).toBe(true);
    expect(latest.isSuccess).toBe(false);
    expect(latest.data).toBeUndefined();

    await renderSurface(true);
    expect(observeCalls).toBe(3);
    expect(latest.data).toBeUndefined();
    expect(latest.isSuccess).toBe(false);
    expect(latest.isLoading).toBe(true);
    expect(latest.isPending).toBe(true);
    expect(latest.isError).toBe(false);
    expect(latest.isFetching).toBe(true);

    await act(async () => {
      resolveThirdObserve({
        cursor: { source: "sim-2", revision: 1 },
        snapshot: createDeviceResponse("sim-balance-2", 20),
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(latest.data?.devices[0].device_id).toBe("sim-balance-2");
    expect(latest.isSuccess).toBe(true);
    expect(latest.isLoading).toBe(false);
  } finally {
    await act(() => {
      root.unmount();
    });
    await harness.owner.dispose();
  }
});

it("preserves simulation.observe cursor across document visibility pause without unsubscribing useOsdlDevices", async () => {
  vi.useFakeTimers();
  const harness = createTestOpenSDLContext();
  const observeAfterArgs: unknown[] = [];
  let observeCalls = 0;
  harness.call.mockImplementation(
    (
      operation: string,
      args?: { after?: unknown },
      options?: { signal?: AbortSignal },
    ) => {
      if (operation !== "simulation.observe") return Promise.resolve({});
      observeCalls += 1;
      observeAfterArgs.push(args?.after ?? null);
      if (observeCalls === 1) {
        return Promise.resolve({
          cursor: { source: "sim-1", revision: 2 },
          snapshot: createDeviceResponse("sim-balance-1", 10),
        });
      }
      if (observeCalls === 2) {
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            { once: true },
          );
        });
      }
      return new Promise(() => {});
    },
  );

  let renderCount = 0;
  let latest!: ReturnType<typeof useOsdlDevices>;
  function Probe() {
    renderCount += 1;
    latest = useOsdlDevices(true, false);
    return null;
  }

  const root = createRoot(document.createElement("div"));
  try {
    await act(() => {
      root.render(
        <ViewActiveProvider visible active>
          <OpenSDLProvider context={harness.context}>
            <Probe />
          </OpenSDLProvider>
        </ViewActiveProvider>,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(latest.data?.devices[0].device_id).toBe("sim-balance-1");
    expect(observeAfterArgs).toEqual([null, { source: "sim-1", revision: 2 }]);
    const rendersBeforeHide = renderCount;

    await act(async () => {
      setDocumentVisibilityState("hidden");
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(observeCalls).toBe(2);
    expect(renderCount).toBe(rendersBeforeHide);

    await act(async () => {
      setDocumentVisibilityState("visible");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(observeCalls).toBe(3);
    expect(observeAfterArgs[2]).toEqual({ source: "sim-1", revision: 2 });
    expect(renderCount).toBe(rendersBeforeHide);
  } finally {
    await act(() => {
      root.unmount();
    });
    await harness.owner.dispose();
  }
});

it("isolates useSurfaceVisible consumers from active-only focus changes and intersects visible into useSurfaceActive", async () => {
  let visibleRenders = 0;
  let latestActive = false;
  const VisibleConsumer = memo(function VisibleConsumer() {
    visibleRenders += 1;
    useSurfaceVisible();
    return null;
  });
  function ActiveConsumer() {
    latestActive = useSurfaceActive();
    return null;
  }

  const root = createRoot(document.createElement("div"));
  try {
    await act(() => {
      root.render(
        <ViewActiveProvider visible active>
          <VisibleConsumer />
          <ActiveConsumer />
        </ViewActiveProvider>,
      );
    });
    expect(visibleRenders).toBe(1);
    expect(latestActive).toBe(true);

    await act(() => {
      root.render(
        <ViewActiveProvider visible active={false}>
          <VisibleConsumer />
          <ActiveConsumer />
        </ViewActiveProvider>,
      );
    });
    expect(visibleRenders).toBe(1);
    expect(latestActive).toBe(false);

    await act(() => {
      root.render(
        <ViewActiveProvider visible={false} active>
          <VisibleConsumer />
          <ActiveConsumer />
        </ViewActiveProvider>,
      );
    });
    expect(latestActive).toBe(false);
  } finally {
    await act(() => {
      root.unmount();
    });
  }
});
