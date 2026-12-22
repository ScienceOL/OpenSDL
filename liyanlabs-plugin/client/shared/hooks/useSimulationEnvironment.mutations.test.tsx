import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PluginFailureError } from "@liyanlabs/plugin-sdk";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import { defaultRoom, studio516Room } from "../core/environmentAsset";
import type { HubAssetVersion } from "../types/hub";
import { scenesRootQueryKey } from "./useScenes";
import { roomAssetQueryKey, roomAssetRootQueryKey } from "./useRoomAsset";
import {
  SimulationRevisionConflictError,
  isSimulationRevisionConflictError,
  simulationEnvironmentQueryKey,
  simulationStatusQueryKey,
  useSimulationEnvironment,
  type SimulationEnvironment,
  type SimulationRuntimeStatus,
  type SimulationSaveRpcResponse,
} from "./useSimulationEnvironment";
import { useSimulationHubAssets } from "./useSimulationHubAssets";

const fixture = vi.hoisted(() => ({
  call: vi.fn(),
  roomCalls: vi.fn(),
  roomResult: {} as { data?: unknown; isError?: boolean },
  assets: [] as HubAssetVersion[],
}));
vi.mock("../runtime", () => ({
  useOpenSDL: () => ({
    identity: "installation",
    scopeId: personalScopeId("installation"),
    access: personalAccess,
    ...toolAdapter,
    preferences,
    users,
  }),
  simulationAddress: {},
  refreshDevices: vi.fn(),
}));

const personalAccess = createPersonalClientModuleAccess();
const toolAdapter = createTestToolAdapter((operation, args, options) =>
  fixture.call(operation, args, options),
);
const preferences = createTestPreferences();
const users = { lookup: async () => ({}) };
vi.mock("./useRoomAsset", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./useRoomAsset")>();
  return {
    ...actual,
    useRoomAsset: (ref?: string, enabled?: boolean) => {
      fixture.roomCalls(ref, enabled);
      return fixture.roomResult;
    },
  };
});
vi.mock("./queries/useHubQueries", () => ({
  useHubAssets: () => ({ data: { items: fixture.assets } }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function makeStatus(
  overrides: Partial<SimulationRuntimeStatus> = {},
): SimulationRuntimeStatus {
  return {
    state: "stopped",
    active_scene_id: "scene-alpha",
    running_scene_id: null,
    scene_revision: 1,
    device_count: 0,
    error_message: "",
    last_error: null,
    ...overrides,
  };
}

it("saves a revisioned scene through simulation.save with scene_id scoping without previews or auto-starting and reads its new preview", async () => {
  const ref = (digit: string) => "sha256:" + digit.repeat(64);
  const first = {
    pull_reference: "hub.liyanlabs.com/lab/heater@" + ref("a"),
    display_name: "Heater",
    version: "1.0.0",
  } as HubAssetVersion;
  const second = {
    ...first,
    pull_reference: "hub.liyanlabs.com/lab/heater@" + ref("b"),
  };
  fixture.assets = [first, second];
  const scene: SimulationEnvironment = {
    scene_id: "scene-alpha",
    name: "Lab",
    room: "room",
    revision: 4,
    instruments: [
      {
        id: "heater-2",
        asset: first.pull_reference,
        version: first.version,
        position: [1, 2, 3],
        rotation: [0, 1, 0],
        parent: "base",
      },
    ],
  };
  let saved = scene;
  let previews: Record<string, string> | undefined;
  fixture.call.mockClear().mockImplementation(async (operation, args) => {
    if (operation === "simulation.environment")
      return previews
        ? { ...saved, scene_id: "scene-alpha", previews }
        : { ...saved, scene_id: "scene-alpha" };
    if (operation === "simulation.status")
      return makeStatus({
        active_scene_id: "scene-alpha",
        scene_revision: saved.revision,
      });
    if (operation === "simulation.save") {
      expect(args).not.toHaveProperty("previews");
      const { scene_id: _sceneId, ...nextScene } = args;
      saved = {
        ...nextScene,
        scene_id: "scene-alpha",
        revision: nextScene.revision + 1,
      };
      previews = { [ref("b")]: ref("d") };
      return {
        conflict: false,
        scene_id: "scene-alpha",
        revision: saved.revision,
        room: saved.room ?? "room",
        name: saved.name,
        description: saved.description ?? "",
        instruments: saved.instruments,
        previews,
        simulation: makeStatus({
          active_scene_id: "scene-alpha",
          scene_revision: saved.revision,
        }),
        last_error: null,
      } satisfies SimulationSaveRpcResponse;
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  const query = new QueryClient();
  const invalidateSpy = vi.spyOn(query, "invalidateQueries");
  let environment: ReturnType<typeof useSimulationEnvironment>;
  let picker: ReturnType<typeof useSimulationHubAssets>;
  function Picker({
    instrument,
  }: {
    instrument: SimulationEnvironment["instruments"][number];
  }) {
    picker = useSimulationHubAssets({
      instrument,
      disabled: false,
      onApply: async (asset) => {
        const current = environment.environment.data;
        if (!current) return;
        await environment.saveScene({
          ...current,
          instruments: current.instruments.map((item) =>
            item.id === instrument.id
              ? { ...item, asset: asset.pull_reference, version: asset.version }
              : item,
          ),
        });
      },
    });
    return null;
  }
  function Test() {
    environment = useSimulationEnvironment("scene-alpha");
    const instrument = environment.environment.data?.instruments[0];
    return instrument && <Picker instrument={instrument} />;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={query}>
          <Test />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(picker?.key).toBe(first.pull_reference));
    expect(environment!.previews).toBeUndefined();
    expect(fixture.roomCalls).toHaveBeenCalledWith("room", true);
    expect(picker!.options.map(({ value }) => value)).toEqual([
      first.pull_reference,
      second.pull_reference,
    ]);
    await act(() => picker.select(second.pull_reference));
    await act(async () => {
      await picker.apply();
    });
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.save",
      {
        scene_id: "scene-alpha",
        revision: scene.revision,
        name: scene.name,
        description: "",
        room: scene.room,
        instruments: [
          { ...scene.instruments[0], asset: second.pull_reference },
        ],
      },
      expect.any(Object),
    );
    await vi.waitFor(() =>
      expect(environment.previews).toEqual({ [ref("b")]: ref("d") }),
    );
    expect(environment!.environment.data?.revision).toBe(5);
    expect(environment!.status.data?.state).toBe("stopped");
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: scenesRootQueryKey("installation"),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: roomAssetQueryKey("installation", "room"),
    });
    expect(
      fixture.call.mock.calls.map(([operation]) => operation),
    ).not.toContain("simulation.command");
    expect(
      fixture.call.mock.calls.map(([operation]) => operation),
    ).not.toContain("simulation.start");
  } finally {
    await act(() => root.unmount());
    query.clear();
  }
});

it("handles startSimulation, stopSimulation, resetSimulation, switchAndStartSimulation, and conflict errors with scene_id scoping", async () => {
  const scene: SimulationEnvironment = {
    scene_id: "scene-b",
    revision: 2,
    name: "Virtual Lab B",
    room: studio516Room.ref,
    instruments: [],
  };
  let conflictNext = false;
  fixture.call.mockClear().mockImplementation(async (operation, args) => {
    if (operation === "simulation.environment")
      return { ...scene, scene_id: "scene-b" };
    if (operation === "simulation.status") {
      return makeStatus({
        state: "stopped",
        active_scene_id: args.scene_id ?? "scene-b",
        running_scene_id: "scene-a",
        scene_revision: scene.revision,
      });
    }
    if (operation === "simulation.save") {
      if (conflictNext) {
        conflictNext = false;
        return {
          conflict: true,
          scene_id: "scene-b",
          revision: 9,
          room: studio516Room.ref,
          name: scene.name,
          instruments: [],
          last_error: null,
        } satisfies SimulationSaveRpcResponse;
      }
      return {
        conflict: false,
        scene_id: args.scene_id ?? "scene-b",
        revision: args.revision + 1,
        room: args.room ?? studio516Room.ref,
        name: args.name,
        instruments: args.instruments,
        simulation: makeStatus({
          state: "stopped",
          active_scene_id: args.scene_id ?? "scene-b",
          scene_revision: args.revision + 1,
        }),
        last_error: null,
      } satisfies SimulationSaveRpcResponse;
    }
    if (operation === "simulation.stop") {
      return makeStatus({
        state: "stopped",
        active_scene_id: "scene-b",
        running_scene_id: null,
      });
    }
    if (operation === "simulation.reset") {
      return makeStatus({
        state: "running",
        active_scene_id: "scene-b",
        running_scene_id: "scene-b",
        scene_revision: scene.revision,
      });
    }
    if (operation === "simulation.start") {
      return makeStatus({
        state: "running",
        active_scene_id: args.scene_id ?? "scene-b",
        running_scene_id: args.scene_id ?? "scene-b",
      });
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  const query = new QueryClient();
  let environment!: ReturnType<typeof useSimulationEnvironment>;
  function Test() {
    environment = useSimulationEnvironment("scene-b");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={query}>
          <Test />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() =>
      expect(environment.status.data?.running_scene_id).toBe("scene-a"),
    );
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.environment",
      { scene_id: "scene-b" },
      expect.any(Object),
    );
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.status",
      {},
      expect.any(Object),
    );

    await act(async () => {
      await environment.startSimulation();
    });
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.start",
      { scene_id: "scene-b" },
      expect.any(Object),
    );

    await act(async () => {
      await environment.resetSimulation();
    });
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.reset",
      {},
      expect.any(Object),
    );

    await act(async () => {
      await environment.stopSimulation();
    });
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.stop",
      {},
      expect.any(Object),
    );

    fixture.call.mockClear();
    await act(async () => {
      await environment.switchAndStartSimulation();
    });
    expect(fixture.call.mock.calls.slice(0, 2)).toEqual([
      ["simulation.stop", {}, expect.any(Object)],
      ["simulation.start", { scene_id: "scene-b" }, expect.any(Object)],
    ]);

    conflictNext = true;
    let caughtError: unknown;
    await act(async () => {
      try {
        await environment.saveScene(scene);
      } catch (error) {
        caughtError = error;
      }
    });
    expect(caughtError).toBeInstanceOf(SimulationRevisionConflictError);
    expect(isSimulationRevisionConflictError(caughtError)).toBe(true);
    expect(
      (caughtError as SimulationRevisionConflictError).latestRevision,
    ).toBe(9);
    expect((caughtError as Error).message).toBe("Scene definition changed · 9");
    await act(async () => {
      const saved = await environment.saveScene(scene);
      expect(saved?.scene_revision).toBe(3);
    });
  } finally {
    await act(() => root.unmount());
    query.clear();
  }
});

it("writes mutation results to the invocation-time scene cache when sceneId switches mid-flight without poisoning the new scene", async () => {
  const sceneAlpha: SimulationEnvironment = {
    scene_id: "scene-a",
    revision: 2,
    name: "Lab A",
    room: studio516Room.ref,
    instruments: [],
  };
  const sceneBeta: SimulationEnvironment = {
    scene_id: "scene-b",
    revision: 7,
    name: "Lab B",
    room: defaultRoom.ref,
    instruments: [
      {
        id: "pipette-b",
        asset: "hub.liyanlabs.com/lab/pipette@sha256:" + "b".repeat(64),
        version: "1.0.0",
        position: [0.1, 0.86, -0.2],
        rotation: [0, 0, 0],
        parent: null,
      },
    ],
  };
  let resolveSave!: (value: SimulationSaveRpcResponse) => void;
  let resolveStart!: (value: SimulationRuntimeStatus) => void;
  fixture.call.mockClear().mockImplementation(async (operation, args) => {
    const sceneId = (args as { scene_id?: string })?.scene_id;
    if (operation === "simulation.environment") {
      return sceneId === "scene-b" ? sceneBeta : sceneAlpha;
    }
    if (operation === "simulation.status") {
      return makeStatus({
        state: "stopped",
        active_scene_id: "scene-a",
        scene_revision: 2,
      });
    }
    if (operation === "simulation.save") {
      return await new Promise<SimulationSaveRpcResponse>((resolve) => {
        resolveSave = resolve;
      });
    }
    if (operation === "simulation.start") {
      return await new Promise<SimulationRuntimeStatus>((resolve) => {
        resolveStart = resolve;
      });
    }
    throw new Error(`Unexpected operation ${operation}`);
  });

  const query = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(query, "invalidateQueries");
  let activeScene = "scene-a";
  let environment!: ReturnType<typeof useSimulationEnvironment>;
  function Probe({ sceneId }: { sceneId: string }) {
    environment = useSimulationEnvironment(sceneId);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const renderScene = (sceneId: string) => {
    activeScene = sceneId;
    return act(() =>
      root.render(
        <QueryClientProvider client={query}>
          <Probe sceneId={activeScene} />
        </QueryClientProvider>,
      ),
    );
  };

  try {
    await renderScene("scene-b");
    await vi.waitFor(() =>
      expect(environment.environment.data?.name).toBe("Lab B"),
    );
    await renderScene("scene-a");
    await vi.waitFor(() =>
      expect(environment.environment.data?.name).toBe("Lab A"),
    );

    const savePromise = environment.saveScene({
      ...sceneAlpha,
      name: "Lab A Saved",
    });
    await vi.waitFor(() => expect(resolveSave).toBeDefined());

    await renderScene("scene-b");
    await act(async () => {
      resolveSave({
        conflict: false,
        scene_id: "scene-a",
        revision: 3,
        room: studio516Room.ref,
        name: "Lab A Saved",
        instruments: [],
        simulation: makeStatus({
          state: "stopped",
          active_scene_id: "scene-a",
          scene_revision: 3,
        }),
        last_error: null,
      });
      await savePromise;
    });

    expect(environment.readCachedScene("scene-a")).toMatchObject({
      name: "Lab A Saved",
      revision: 3,
    });
    expect(environment.readCachedScene("scene-b")).toMatchObject({
      name: "Lab B",
      revision: 7,
    });
    expect(
      query.getQueryData<SimulationRuntimeStatus>(
        simulationStatusQueryKey("installation"),
      ),
    ).toMatchObject({
      state: "stopped",
      active_scene_id: "scene-a",
      scene_revision: 3,
    });

    invalidateSpy.mockClear();
    await renderScene("scene-a");
    const startPromise = environment.startSimulation();
    await vi.waitFor(() => expect(resolveStart).toBeDefined());
    await renderScene("scene-b");
    await act(async () => {
      resolveStart(
        makeStatus({
          state: "running",
          active_scene_id: "scene-a",
          running_scene_id: "scene-a",
          scene_revision: 3,
        }),
      );
      await startPromise;
    });

    expect(
      query.getQueryData<SimulationRuntimeStatus>(
        simulationStatusQueryKey("installation"),
      ),
    ).toMatchObject({
      state: "running",
      active_scene_id: "scene-a",
      running_scene_id: "scene-a",
      scene_revision: 3,
    });
    expect(
      invalidateSpy.mock.calls.some(
        ([filters]) =>
          JSON.stringify(filters?.queryKey) ===
          JSON.stringify(
            simulationEnvironmentQueryKey("installation", "scene-b"),
          ),
      ),
    ).toBe(false);
  } finally {
    await act(() => root.unmount());
    query.clear();
  }
});

it("commits clean saves without redundant simulation.environment refetches and narrows room invalidation to changed or uncached Hub rooms", async () => {
  const firstHubRoom =
    "hub.liyanlabs.com/opensdl/first-suite:1.0.0@sha256:" + "1".repeat(64);
  const secondHubRoom =
    "hub.liyanlabs.com/opensdl/second-suite:1.0.0@sha256:" + "2".repeat(64);
  let currentScene: SimulationEnvironment = {
    scene_id: "scene-alpha",
    revision: 1,
    name: "Lab Alpha",
    room: studio516Room.ref,
    instruments: [],
  };
  let environmentFetchCount = 0;

  fixture.roomCalls.mockClear();
  fixture.roomResult = { data: studio516Room, isError: false };
  fixture.call.mockClear().mockImplementation(async (operation, args) => {
    if (operation === "simulation.environment") {
      environmentFetchCount += 1;
      return structuredClone(currentScene);
    }
    if (operation === "simulation.status") {
      return makeStatus({
        state: "stopped",
        active_scene_id: "scene-alpha",
        scene_revision: currentScene.revision,
      });
    }
    if (operation === "simulation.save") {
      const { scene_id: _sceneId, ...nextScene } =
        args as SimulationEnvironment & {
          scene_id?: string;
        };
      currentScene = {
        ...nextScene,
        scene_id: "scene-alpha",
        revision: nextScene.revision + 1,
      };
      return {
        conflict: false,
        scene_id: "scene-alpha",
        revision: currentScene.revision,
        room: currentScene.room ?? studio516Room.ref,
        name: currentScene.name,
        description: currentScene.description ?? "",
        instruments: currentScene.instruments,
        simulation: makeStatus({
          state: "stopped",
          active_scene_id: "scene-alpha",
          scene_revision: currentScene.revision,
        }),
        last_error: null,
      } satisfies SimulationSaveRpcResponse;
    }
    throw new Error(`Unexpected operation ${operation}`);
  });

  const query = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(query, "invalidateQueries");
  const roomInvalidationKeys = () =>
    invalidateSpy.mock.calls
      .map(([filters]) => filters?.queryKey)
      .filter(
        (queryKey): queryKey is readonly unknown[] =>
          Array.isArray(queryKey) && queryKey[0] === "opensdl-room",
      );

  let environment!: ReturnType<typeof useSimulationEnvironment>;
  function Probe() {
    environment = useSimulationEnvironment("scene-alpha");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={query}>
          <Probe />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() =>
      expect(environment.environment.data?.revision).toBe(1),
    );

    invalidateSpy.mockClear();
    const fetchesBeforeSave = environmentFetchCount;
    let saveResolved = false;
    await act(async () => {
      const savedStatus = await environment.saveScene({
        ...currentScene,
        name: "Builtin Room Save",
      });
      saveResolved = true;
      expect(savedStatus?.scene_revision).toBe(2);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(saveResolved).toBe(true);
    expect(environmentFetchCount).toBe(fetchesBeforeSave);
    expect(environment.readCachedScene("scene-alpha")).toMatchObject({
      revision: 2,
      name: "Builtin Room Save",
    });
    expect(environment.environment.data?.revision).toBe(2);
    expect(environment.environment.data?.name).toBe("Builtin Room Save");
    expect(roomInvalidationKeys()).toEqual([]);

    invalidateSpy.mockClear();
    await act(async () => {
      await environment.saveScene({
        ...currentScene,
        room: firstHubRoom,
      });
    });
    expect(roomInvalidationKeys()).toEqual([
      roomAssetQueryKey("installation", firstHubRoom),
    ]);
    expect(roomInvalidationKeys()).not.toContainEqual(
      roomAssetRootQueryKey("installation"),
    );

    query.setQueryData(
      roomAssetQueryKey("installation", firstHubRoom),
      { ...studio516Room, ref: firstHubRoom },
    );
    invalidateSpy.mockClear();
    await act(async () => {
      await environment.saveScene({
        ...currentScene,
        name: "Same Cached Hub Room",
      });
    });
    expect(roomInvalidationKeys()).toEqual([]);

    invalidateSpy.mockClear();
    await act(async () => {
      await environment.saveScene({
        ...currentScene,
        room: secondHubRoom,
      });
    });
    expect(roomInvalidationKeys()).toEqual([
      roomAssetQueryKey("installation", secondHubRoom),
    ]);
  } finally {
    fixture.roomResult = {};
    await act(() => root.unmount());
    query.clear();
  }
});

it("wraps simulation last_error in PluginFailureError and reconciles status instead of fabricating stopped when save omits simulation", async () => {
  const scene: SimulationEnvironment = {
    scene_id: "scene-alpha",
    revision: 2,
    name: "Lab Alpha",
    room: studio516Room.ref,
    instruments: [],
  };
  let startReturnsError = true;
  let saveMode: "error" | "omit-simulation" = "error";
  let statusPolls = 0;
  fixture.call.mockClear().mockImplementation(async (operation) => {
    if (operation === "simulation.environment") {
      return structuredClone(scene);
    }
    if (operation === "simulation.status") {
      statusPolls += 1;
      return makeStatus({
        state: "running",
        active_scene_id: "scene-alpha",
        running_scene_id: "scene-alpha",
        scene_revision: statusPolls === 1 ? 2 : 3,
      });
    }
    if (operation === "simulation.start") {
      if (startReturnsError) {
        return makeStatus({
          state: "error",
          last_error: {
            reason: "permission_denied",
            phase: "authorization",
            details: null,
          },
        });
      }
      return makeStatus({
        state: "running",
        active_scene_id: "scene-alpha",
        running_scene_id: "scene-alpha",
        scene_revision: 2,
      });
    }
    if (operation === "simulation.save") {
      if (saveMode === "error") {
        return {
          conflict: false,
          scene_id: "scene-alpha",
          revision: 2,
          room: studio516Room.ref,
          name: scene.name,
          instruments: [],
          last_error: {
            reason: "permission_denied",
            phase: "authorization",
            details: null,
          },
        } satisfies SimulationSaveRpcResponse;
      }
      return {
        conflict: false,
        scene_id: "scene-alpha",
        revision: 3,
        room: studio516Room.ref,
        name: "Saved Without Status",
        instruments: [],
        simulation: undefined,
        last_error: null,
      } satisfies SimulationSaveRpcResponse;
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(query, "invalidateQueries");
  let environment!: ReturnType<typeof useSimulationEnvironment>;
  function Probe() {
    environment = useSimulationEnvironment("scene-alpha");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={query}>
          <Probe />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() =>
      expect(environment.status.data?.state).toBe("running"),
    );

    let startError: unknown;
    await act(async () => {
      try {
        await environment.startSimulation();
      } catch (error) {
        startError = error;
      }
    });
    expect(startError).toBeInstanceOf(PluginFailureError);
    expect((startError as PluginFailureError).failure.reason).toBe(
      "permission_denied",
    );

    let saveError: unknown;
    await act(async () => {
      try {
        await environment.saveScene(scene);
      } catch (error) {
        saveError = error;
      }
    });
    expect(saveError).toBeInstanceOf(PluginFailureError);
    expect((saveError as PluginFailureError).failure.reason).toBe(
      "permission_denied",
    );

    startReturnsError = false;
    saveMode = "omit-simulation";
    invalidateSpy.mockClear();
    let savedResult: SimulationRuntimeStatus | null | undefined;
    await act(async () => {
      savedResult = await environment.saveScene(scene);
    });
    expect(savedResult).toBeNull();
    expect(
      query.getQueryData<SimulationRuntimeStatus>(
        simulationStatusQueryKey("installation"),
      )?.state,
    ).toBe("running");
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: simulationStatusQueryKey("installation"),
    });
  } finally {
    await act(() => root.unmount());
    query.clear();
  }
});
