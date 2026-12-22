// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import type { HubAssetSummary, OsdlDevice } from "../contract";
import { studio516Room } from "../core/environmentAsset";
import { setDocumentVisibilityState } from "../core/documentVisibility.testHelper";
import { getHubOrigin, setHubOrigin } from "../service/hubService";
import { ViewActiveProvider } from "../core/viewActive";
import { syncRuntimeInspectCache } from "./runtimeSettingsState";
import { useLiveLabTwins } from "./useLiveLabTwins";
import type { SimulationEnvironment } from "./useSimulationEnvironment";

const fixture = vi.hoisted(() => ({
  identity: "install-516",
  devices: [] as OsdlDevice[],
  laboratoryState: "running",
  hubOrigin: "https://hub.test.liyanlabs.com" as string | undefined,
  selectedProfileId: "profile-516" as string | null,
  connections: [
    {
      id: "profile-516",
      adopted: false,
      has_physical: true,
      connection: {
        mode: "remote" as const,
        auth: "account" as const,
        endpoint: "http://100.64.0.10:50051",
      },
    },
  ],
  call: vi.fn(),
  context: null as unknown,
  refreshDevices: vi.fn(),
  useOsdlDevicesCalls: [] as Array<[boolean, boolean, string | undefined]>,
}));

vi.mock("../runtime", () => ({
  useOpenSDL: () => fixture.context,
  refreshDevices: fixture.refreshDevices,
}));

const personalAccess = createPersonalClientModuleAccess();

vi.mock("./queries/useOsdlDevicesQuery", () => ({
  useOsdlDevices: (simulation = false, stopped = false, profileId?: string) => {
    fixture.useOsdlDevicesCalls.push([simulation, stopped, profileId]);
    return {
      data: stopped ? { devices: [] } : { devices: fixture.devices },
      isSuccess: true,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    };
  },
}));

function makeDevice(overrides: Partial<OsdlDevice>): OsdlDevice {
  return {
    device_id: "worker-1:device-1",
    device_type: "generic",
    description: "Generic Instrument",
    online: true,
    actions: [],
    last_status: null,
    ...overrides,
  };
}

let root: ReturnType<typeof createRoot> | undefined;
let queryClient: QueryClient;
let lifetime: AbortController;

function renderHook(
  Harness: () => null,
  surface?: { visible?: boolean; active?: boolean },
) {
  return act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <ViewActiveProvider
          visible={surface?.visible ?? true}
          active={surface?.active ?? true}
        >
          <Harness />
        </ViewActiveProvider>
      </QueryClientProvider>,
    );
    await Promise.resolve();
  });
}

beforeEach(() => {
  window.localStorage.clear();
  lifetime = new AbortController();
  setHubOrigin("https://hub.liyanlabs.com", lifetime.signal);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  fixture.identity = "install-516";
  fixture.devices = [];
  fixture.laboratoryState = "running";
  fixture.hubOrigin = "https://hub.test.liyanlabs.com";
  fixture.selectedProfileId = "profile-516";
  fixture.useOsdlDevicesCalls = [];
  fixture.refreshDevices.mockReset();
  fixture.call.mockReset();
  fixture.context = {
    identity: fixture.identity,
    scopeId: personalScopeId(fixture.identity),
    access: personalAccess,
    signal: lifetime.signal,
    ...createTestToolAdapter((operation, args, options) =>
      fixture.call(operation, args, options),
    ),
    preferences: createTestPreferences(),
    users: { lookup: async () => ({}) },
  };
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "runtime.inspect") {
      return {
        status: { state: fixture.laboratoryState, last_error: null },
        selected_profile_id: fixture.selectedProfileId,
        connections: fixture.connections,
        hub: fixture.hubOrigin
          ? {
              origin: fixture.hubOrigin,
              default_origin: "https://hub.liyanlabs.com",
              customized: true,
              writable: true,
            }
          : null,
      };
    }
    if (operation === "runtime.connect") {
      fixture.laboratoryState = "running";
      return {
        status: { state: "running", last_error: null },
        selected_profile_id: fixture.selectedProfileId,
        connections: fixture.connections,
      };
    }
    return {};
  });
});

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  queryClient.clear();
  lifetime.abort();
});

it("filters out simulation devices, builds Studio 516 twins, and tracks in-memory pose overrides and visibility", async () => {
  fixture.devices = [
    makeDevice({
      device_id: "gamma:elite_es66",
      device_type: "elite.es66",
      description: "Elite ES66 Arm",
    }),
    makeDevice({
      device_id: "sim:lab:heater",
      device_type: "simulation.heater",
      description: "Simulated Heater",
    }),
    makeDevice({
      device_id: `${"a".repeat(32)}~sim:lab:balance`,
      device_type: "simulation.balance",
      description: "Scoped Simulated Balance",
    }),
  ];
  let hookValue!: ReturnType<typeof useLiveLabTwins>;
  function Harness() {
    hookValue = useLiveLabTwins(studio516Room.layout);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await renderHook(Harness);
  await vi.waitFor(() => expect(hookValue.runtimeInspectLoaded).toBe(true));

  expect(getHubOrigin()).toBe("https://hub.test.liyanlabs.com");
  expect(hookValue.liveDevices).toHaveLength(1);
  expect(hookValue.showLiveLabTwins).toBe(true);
  expect(hookValue.twins).toHaveLength(1);
  expect(hookValue.twins[0].hardwareModelId).toBe("elite-es66-robot");

  await act(() => {
    hookValue.moveTwin("gamma:elite_es66", [1.1, 0.86, -0.4]);
  });
  expect(hookValue.twins[0].position).toEqual([1.1, 0.86, -0.4]);
  expect(hookValue.hasPoseOverrides).toBe(true);

  await act(() => {
    hookValue.rotateTwin("gamma:elite_es66", Math.PI / 2);
  });
  expect(hookValue.twins[0].rotation[1]).toBeCloseTo(Math.PI / 2);

  await act(() => {
    hookValue.setTwinPose(
      "gamma:elite_es66",
      [0.5, 0.86, -0.5],
      [0, -Math.PI / 4, 0],
    );
  });
  expect(hookValue.twins[0].position).toEqual([0.5, 0.86, -0.5]);
  expect(hookValue.twins[0].rotation[1]).toBeCloseTo((7 * Math.PI) / 4);

  await act(() => {
    hookValue.setShowLiveLabTwins(false);
  });
  expect(hookValue.showLiveLabTwins).toBe(false);

  await act(() => {
    hookValue.resetTwinLayout();
  });
  expect(hookValue.hasPoseOverrides).toBe(false);
});

it("imports matched live lab twins via simulation.catalog in parallel with AbortSignal and skips missing assets cleanly", async () => {
  fixture.devices = [
    makeDevice({
      device_id: "gamma:qpcr",
      device_type: "jialeme.qpcr",
      description: "JLM qPCR",
    }),
    makeDevice({
      device_id: "gamma:cam-1",
      device_type: "onvif_camera_ptz",
      description: "PTZ Cam 1",
    }),
    makeDevice({
      device_id: "gamma:cam-2",
      device_type: "onvif_camera_ptz",
      description: "PTZ Cam 2",
    }),
    makeDevice({
      device_id: "gamma:missing",
      device_type: "prcxi.sc9300",
      description: "PRCXI SC9300",
    }),
  ];
  const qpcrAsset: HubAssetSummary = {
    namespace: "opensdl",
    name: "thermal-cycler",
    display_name: "Thermal Cycler",
    description: "",
    asset_type: "instrument",
    category: "",
    tags: [],
    version: "1.0.0",
    reference:
      "hub.test.liyanlabs.com/opensdl/thermal-cycler:1.0.0@sha256:" +
      "a".repeat(64),
    manifest_digest: "sha256:" + "a".repeat(64),
    preview_digest: "sha256:" + "1".repeat(64),
    preview_url: "",
    thumbnail_url: "",
  };
  const camAsset: HubAssetSummary = {
    namespace: "opensdl",
    name: "onvif-ptz-camera",
    display_name: "ONVIF PTZ Camera",
    description: "",
    asset_type: "sensor",
    category: "",
    tags: [],
    version: "1.0.0",
    reference:
      "hub.test.liyanlabs.com/opensdl/onvif-ptz-camera:1.0.0@sha256:" +
      "b".repeat(64),
    manifest_digest: "sha256:" + "b".repeat(64),
    preview_digest: "sha256:" + "2".repeat(64),
    preview_url: "",
    thumbnail_url: "",
  };
  const startedNames: string[] = [];
  let releaseQpcr!: () => void;
  let releaseCam!: () => void;
  const qpcrGate = new Promise<void>((resolve) => {
    releaseQpcr = resolve;
  });
  const camGate = new Promise<void>((resolve) => {
    releaseCam = resolve;
  });
  fixture.call.mockImplementation(
    async (
      operation: string,
      args: { query?: string },
      options?: { signal?: AbortSignal },
    ) => {
      if (operation === "runtime.inspect") {
        return {
          status: { state: fixture.laboratoryState, last_error: null },
          selected_profile_id: fixture.selectedProfileId,
          connections: fixture.connections,
          hub: {
            origin: fixture.hubOrigin,
            default_origin: "https://hub.liyanlabs.com",
            customized: true,
            writable: true,
          },
        };
      }
      if (operation === "simulation.catalog") {
        expect(options?.signal).toBe(lifetime.signal);
        startedNames.push(args.query ?? "");
        if (args.query === "thermal-cycler") {
          await qpcrGate;
          return { assets: [qpcrAsset], next_cursor: null };
        }
        if (args.query === "onvif-ptz-camera") {
          await camGate;
          return { assets: [camAsset], next_cursor: null };
        }
        return { assets: [], next_cursor: null };
      }
      return {};
    },
  );

  let hookValue!: ReturnType<typeof useLiveLabTwins>;
  function Harness() {
    hookValue = useLiveLabTwins(studio516Room.layout);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await renderHook(Harness);
  await vi.waitFor(() => expect(hookValue.runtimeInspectLoaded).toBe(true));

  const baseScene: SimulationEnvironment = {
    revision: 2,
    room: studio516Room.ref,
    name: "Studio 516",
    instruments: [],
  };
  const importPromise = hookValue.importLiveLabToHubScene(
    baseScene,
    studio516Room.layout,
  );
  await vi.waitFor(() => expect(startedNames).toHaveLength(3));
  releaseQpcr();
  releaseCam();
  const result = await importPromise;

  expect(result.importedCount).toBe(3);
  expect(result.skippedNames).toEqual(["PRCXI SC9300"]);
  expect(result.nextScene.instruments.map((item) => item.id)).toEqual([
    "thermal-cycler",
    "onvif-ptz-camera",
    "onvif-ptz-camera-2",
  ]);
  const catalogQueries = fixture.call.mock.calls
    .filter(([operation]) => operation === "simulation.catalog")
    .map(([, args]) => (args as { query?: string }).query);
  expect(
    catalogQueries.filter((query) => query === "onvif-ptz-camera"),
  ).toHaveLength(1);
  expect(catalogQueries).toEqual(
    expect.arrayContaining([
      "thermal-cycler",
      "onvif-ptz-camera",
      "prcxi-sc9300-workstation",
    ]),
  );
});

it("withholds device polling while laboratory runtime is stopped and connects on demand", async () => {
  fixture.laboratoryState = "stopped";
  fixture.devices = [
    makeDevice({
      device_id: "gamma:elite_es66",
      device_type: "elite.es66",
      description: "Elite ES66 Arm",
    }),
  ];
  let hookValue!: ReturnType<typeof useLiveLabTwins>;
  function Harness() {
    hookValue = useLiveLabTwins(studio516Room.layout);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await renderHook(Harness);
  await vi.waitFor(() => expect(hookValue.runtimeInspectLoaded).toBe(true));

  expect(hookValue.laboratoryRunning).toBe(false);
  expect(hookValue.savedConnection?.id).toBe("profile-516");
  expect(hookValue.twins).toHaveLength(0);
  expect(fixture.useOsdlDevicesCalls.every(([, stopped]) => stopped)).toBe(
    true,
  );

  let connected = false;
  await act(async () => {
    connected = await hookValue.connectLaboratory();
  });
  expect(connected).toBe(true);
  expect(hookValue.laboratoryRunning).toBe(true);
  expect(hookValue.twins).toHaveLength(1);
  expect(fixture.call).toHaveBeenCalledWith(
    "runtime.connect",
    {
      profile_id: "profile-516",
      connection: fixture.connections[0].connection,
    },
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(fixture.refreshDevices).toHaveBeenCalledTimes(1);
});

it("keeps visible unfocused split panes polling, pauses runtime.inspect while hidden, and resumes when visible again", async () => {
  vi.useFakeTimers();
  try {
    function Harness() {
      useLiveLabTwins(studio516Room.layout);
      return null;
    }
    root = createRoot(document.createElement("div"));
    await renderHook(Harness, { visible: false, active: false });
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(fixture.call).not.toHaveBeenCalled();

    await renderHook(Harness, { visible: true, active: false });
    await act(() => vi.advanceTimersByTimeAsync(0));
    const callsAfterActivate = fixture.call.mock.calls.length;
    expect(callsAfterActivate).toBeGreaterThanOrEqual(1);

    await act(() => setDocumentVisibilityState("hidden"));
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(fixture.call).toHaveBeenCalledTimes(callsAfterActivate);

    await act(() => setDocumentVisibilityState("visible"));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(fixture.call.mock.calls.length).toBeGreaterThan(callsAfterActivate);
  } finally {
    setDocumentVisibilityState("visible");
    vi.useRealTimers();
  }
});

it("reads shared runtime inspect cache without polling runtime.inspect when pollRuntimeInspection is false", async () => {
  vi.useFakeTimers();
  try {
    syncRuntimeInspectCache(queryClient, fixture.identity, {
      status: { state: "stopped", last_error: null },
      selected_profile_id: fixture.selectedProfileId,
      connections: fixture.connections,
      hub: {
        origin: "https://hub.test.liyanlabs.com",
        default_origin: "https://hub.liyanlabs.com",
        customized: true,
        writable: true,
      },
    });
    let hookValue!: ReturnType<typeof useLiveLabTwins>;
    function Harness() {
      hookValue = useLiveLabTwins(studio516Room.layout, true, {
        pollRuntimeInspection: false,
      });
      return null;
    }
    root = createRoot(document.createElement("div"));
    await renderHook(Harness);
    expect(hookValue.runtimeInspectLoaded).toBe(true);
    expect(hookValue.laboratoryRunning).toBe(false);

    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(fixture.call).not.toHaveBeenCalled();

    await act(async () => {
      syncRuntimeInspectCache(queryClient, fixture.identity, {
        status: { state: "running", last_error: null },
        selected_profile_id: fixture.selectedProfileId,
        connections: fixture.connections,
        hub: {
          origin: "https://hub.test.liyanlabs.com",
          default_origin: "https://hub.liyanlabs.com",
          customized: true,
          writable: true,
        },
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hookValue.laboratoryRunning).toBe(true);
    expect(fixture.call).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
