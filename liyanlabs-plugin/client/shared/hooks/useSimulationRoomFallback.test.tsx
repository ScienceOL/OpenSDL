// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import type { SceneArchiveListSnapshot } from "../contract";
import { studio516Room } from "../core/environmentAsset";
import { useRoomAsset, type SimulationRoomRpcResponse } from "./useRoomAsset";
import { scenesGuard, scenesQueryKey, syncScenesCache } from "./useScenes";
import {
  useSimulationEnvironment,
  type SimulationEnvironment,
  type SimulationRuntimeStatus,
  type SimulationSaveRpcResponse,
} from "./useSimulationEnvironment";

const fixture = vi.hoisted(() => ({
  identity: "installation-a",
  call: vi.fn(),
}));

vi.mock("../runtime", () => ({
  useOpenSDL: () => ({
    identity: fixture.identity,
    scopeId: personalScopeId(fixture.identity),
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

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  fixture.identity = "installation-a";
  fixture.call.mockReset();
});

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

function makeRoomResponse(roomRef: string): SimulationRoomRpcResponse {
  return {
    room_ref: roomRef,
    manifest_digest: "sha256:" + "d".repeat(64),
    preview_digest: "sha256:" + "9".repeat(64),
    layout: studio516Room.layout,
  };
}

it("sends room to simulation.room for non-builtin Hub OCI rooms in useRoomAsset", async () => {
  const hubRoomRef =
    "hub.liyanlabs.com/opensdl/analytical-suite:1.0.0@sha256:" + "d".repeat(64);
  fixture.call.mockResolvedValue(makeRoomResponse(hubRoomRef));
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let roomQuery!: ReturnType<typeof useRoomAsset>;
  function Probe() {
    roomQuery = useRoomAsset(hubRoomRef, true);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(roomQuery.data?.ref).toBe(hubRoomRef));
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.room",
      { room: hubRoomRef },
      { signal: expect.any(AbortSignal) },
    );
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
  }
});

it("prevents mid-mutation simulation.status polls from clobbering startSimulation and stopSimulation outcomes", async () => {
  let statusCallCount = 0;
  let resolveMidStartStatus!: (value: SimulationRuntimeStatus) => void;
  let resolveStart!: (value: SimulationRuntimeStatus) => void;
  let resolveMidStopStatus!: (value: SimulationRuntimeStatus) => void;
  let resolveStop!: (value: SimulationRuntimeStatus) => void;
  const stoppedStatus = makeStatus({
    state: "stopped",
    active_scene_id: "scene-alpha",
    running_scene_id: null,
    scene_revision: 1,
  });
  const runningStatus = makeStatus({
    state: "running",
    active_scene_id: "scene-alpha",
    running_scene_id: "scene-alpha",
    scene_revision: 1,
  });
  fixture.call.mockImplementation(async (method: string) => {
    if (method === "simulation.environment") {
      return {
        scene_id: "scene-alpha",
        room: studio516Room.ref,
        name: "Lab Alpha",
        instruments: [],
        revision: 1,
      };
    }
    if (method === "simulation.status") {
      statusCallCount += 1;
      if (statusCallCount === 1) {
        return stoppedStatus;
      }
      if (statusCallCount === 2) {
        return await new Promise<SimulationRuntimeStatus>((resolve) => {
          resolveMidStartStatus = resolve;
        });
      }
      return await new Promise<SimulationRuntimeStatus>((resolve) => {
        resolveMidStopStatus = resolve;
      });
    }
    if (method === "simulation.start") {
      return await new Promise<SimulationRuntimeStatus>((resolve) => {
        resolveStart = resolve;
      });
    }
    if (method === "simulation.stop") {
      return await new Promise<SimulationRuntimeStatus>((resolve) => {
        resolveStop = resolve;
      });
    }
    throw new Error(`Unexpected RPC ${method}`);
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let latestEnv!: ReturnType<typeof useSimulationEnvironment>;
  function Probe() {
    latestEnv = useSimulationEnvironment("scene-alpha");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() =>
      expect(latestEnv.status.data?.state).toBe("stopped"),
    );

    let startPromise!: Promise<SimulationRuntimeStatus | null>;
    await act(async () => {
      startPromise = latestEnv.startSimulation();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(resolveStart).toBeDefined());

    const midStartPollPromise = latestEnv.status.refetch();
    await vi.waitFor(() => expect(resolveMidStartStatus).toBeDefined());

    await act(async () => {
      resolveStart(runningStatus);
      await startPromise;
    });
    await vi.waitFor(() =>
      expect(latestEnv.status.data?.state).toBe("running"),
    );

    await act(async () => {
      resolveMidStartStatus(stoppedStatus);
      await midStartPollPromise;
    });
    expect(latestEnv.status.data?.state).toBe("running");

    let stopPromise!: Promise<SimulationRuntimeStatus | null>;
    await act(async () => {
      stopPromise = latestEnv.stopSimulation();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(resolveStop).toBeDefined());

    const midStopPollPromise = latestEnv.status.refetch();
    await vi.waitFor(() => expect(resolveMidStopStatus).toBeDefined());

    await act(async () => {
      resolveStop(stoppedStatus);
      await stopPromise;
    });
    await vi.waitFor(() =>
      expect(latestEnv.status.data?.state).toBe("stopped"),
    );

    await act(async () => {
      resolveMidStopStatus(runningStatus);
      await midStopPollPromise;
    });
    expect(latestEnv.status.data?.state).toBe("stopped");
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
  }
});

it("holds cold-mount mid-mutation simulation.environment polls until saveScene settles without committing stale revisions", async () => {
  let environmentCallCount = 0;
  let resolveMidSaveEnvironment!: (value: SimulationEnvironment) => void;
  let resolveSave!: (value: SimulationSaveRpcResponse) => void;
  const initialScene: SimulationEnvironment = {
    scene_id: "scene-alpha",
    room: studio516Room.ref,
    name: "Initial Bench",
    instruments: [],
    revision: 1,
  };
  const updatedScene: SimulationEnvironment = {
    scene_id: "scene-alpha",
    room: studio516Room.ref,
    name: "Updated Bench",
    instruments: [],
    revision: 2,
  };
  fixture.call.mockImplementation(async (method: string) => {
    if (method === "simulation.environment") {
      environmentCallCount += 1;
      if (environmentCallCount === 1) {
        return await new Promise<SimulationEnvironment>((resolve) => {
          resolveMidSaveEnvironment = resolve;
        });
      }
      return updatedScene;
    }
    if (method === "simulation.status") {
      return makeStatus({
        state: "stopped",
        scene_revision: environmentCallCount >= 2 ? 2 : 1,
        active_scene_id: "scene-alpha",
      });
    }
    if (method === "simulation.save") {
      return await new Promise<SimulationSaveRpcResponse>((resolve) => {
        resolveSave = resolve;
      });
    }
    throw new Error(`Unexpected RPC ${method}`);
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let latestEnv!: ReturnType<typeof useSimulationEnvironment>;
  function Probe({ enabled }: { readonly enabled: boolean }) {
    latestEnv = useSimulationEnvironment("scene-alpha", undefined, { enabled });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Probe enabled={false} />
        </QueryClientProvider>,
      );
    });
    expect(latestEnv.environment.data).toBeUndefined();

    let savePromise!: Promise<SimulationRuntimeStatus | null>;
    await act(async () => {
      savePromise = latestEnv.saveScene({
        ...initialScene,
        name: "Updated Bench",
      });
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(resolveSave).toBeDefined());

    const midSaveEnvPromise = latestEnv.environment.refetch();
    await vi.waitFor(() => expect(resolveMidSaveEnvironment).toBeDefined());

    await act(async () => {
      resolveMidSaveEnvironment(initialScene);
      await Promise.resolve();
    });
    expect(latestEnv.environment.data).toBeUndefined();

    await act(async () => {
      resolveSave({
        conflict: false,
        scene_id: "scene-alpha",
        revision: 2,
        room: studio516Room.ref,
        name: "Updated Bench",
        instruments: [],
        simulation: makeStatus({
          state: "stopped",
          active_scene_id: "scene-alpha",
          scene_revision: 2,
        }),
        last_error: null,
      });
      await savePromise;
      await midSaveEnvPromise;
    });
    await vi.waitFor(() =>
      expect(latestEnv.environment.data?.revision).toBe(2),
    );
    expect(latestEnv.environment.data?.name).toBe("Updated Bench");
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
  }
});

it("never flashes undefined room or room.isError across saving an uncached draft Hub OCI room and surfaces genuine post-save room failures", async () => {
  const hubRoomRef =
    "hub.liyanlabs.com/opensdl/brand-new-suite:1.0.0@sha256:" + "b".repeat(64);
  const brokenRoomRef =
    "hub.liyanlabs.com/opensdl/missing-suite:1.0.0@sha256:" + "c".repeat(64);
  const resolvedHubRoom = makeRoomResponse(hubRoomRef);
  let currentSavedScene: SimulationEnvironment = {
    scene_id: "scene-alpha",
    name: "Lab Alpha",
    revision: 1,
    room: studio516Room.ref,
    instruments: [],
  };
  let roomFetchAttempt = 0;
  let resolvePostSaveRoom!: (room: SimulationRoomRpcResponse) => void;
  let rejectBrokenPostSaveRoom!: (error: Error) => void;

  fixture.call.mockImplementation(async (method: string, args?: unknown) => {
    if (method === "simulation.status") {
      return makeStatus({
        state: "stopped",
        active_scene_id: "scene-alpha",
        scene_revision: currentSavedScene.revision,
      });
    }
    if (method === "simulation.environment") {
      return structuredClone(currentSavedScene);
    }
    if (method === "simulation.save") {
      const payload = args as SimulationEnvironment;
      currentSavedScene = {
        ...payload,
        scene_id: "scene-alpha",
        revision: payload.revision + 1,
      };
      return {
        conflict: false,
        scene_id: "scene-alpha",
        revision: currentSavedScene.revision,
        room: currentSavedScene.room ?? studio516Room.ref,
        name: currentSavedScene.name,
        instruments: currentSavedScene.instruments,
        simulation: makeStatus({
          state: "stopped",
          active_scene_id: "scene-alpha",
          scene_revision: currentSavedScene.revision,
        }),
        last_error: null,
      } satisfies SimulationSaveRpcResponse;
    }
    if (method === "simulation.room") {
      const payload = args as { room?: string };
      roomFetchAttempt += 1;
      if (payload.room === hubRoomRef) {
        if (roomFetchAttempt === 1) {
          throw new Error("not pulled before save");
        }
        return await new Promise<SimulationRoomRpcResponse>((resolve) => {
          resolvePostSaveRoom = resolve;
        });
      }
      if (payload.room === brokenRoomRef) {
        return await new Promise<SimulationRoomRpcResponse>(
          (_resolve, reject) => {
          rejectBrokenPostSaveRoom = reject;
          },
        );
      }
    }
    throw new Error(`Unexpected RPC ${method}`);
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let latestEnv!: ReturnType<typeof useSimulationEnvironment>;
  const observedRooms: Array<{ ref: string | undefined; isError: boolean }> =
    [];

  function Probe({ roomOverride }: { roomOverride?: string }) {
    const env = useSimulationEnvironment("scene-alpha", roomOverride);
    latestEnv = env;
    observedRooms.push({ ref: env.room.data?.ref, isError: env.room.isError });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  const renderProbe = (roomOverride?: string) =>
    act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Probe roomOverride={roomOverride} />
        </QueryClientProvider>,
      );
      await Promise.resolve();
    });

  try {
    await renderProbe(undefined);
    await vi.waitFor(() => {
      expect(latestEnv.environment.data?.revision).toBe(1);
      expect(latestEnv.room.data?.ref).toBe(studio516Room.ref);
    });

    await renderProbe(hubRoomRef);
    await vi.waitFor(() => expect(roomFetchAttempt).toBe(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latestEnv.room.data?.ref).toBe(studio516Room.ref);
    expect(latestEnv.room.isError).toBe(false);

    observedRooms.length = 0;
    await act(async () => {
      await latestEnv.saveScene({
        ...currentSavedScene,
        room: hubRoomRef,
      });
      root.render(
        <QueryClientProvider client={queryClient}>
          <Probe roomOverride={undefined} />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(resolvePostSaveRoom).toBeDefined());

    expect(observedRooms.length).toBeGreaterThan(0);
    expect(
      observedRooms.every(
        (snapshot) => snapshot.ref !== undefined && !snapshot.isError,
      ),
    ).toBe(true);
    expect(latestEnv.room.data?.ref).toBe(studio516Room.ref);
    expect(latestEnv.room.isError).toBe(false);

    await act(async () => {
      resolvePostSaveRoom(resolvedHubRoom);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() => expect(latestEnv.room.data?.ref).toBe(hubRoomRef));
    expect(
      observedRooms.every(
        (snapshot) => snapshot.ref !== undefined && !snapshot.isError,
      ),
    ).toBe(true);

    await act(async () => {
      await latestEnv.saveScene({
        ...currentSavedScene,
        room: brokenRoomRef,
      });
    });
    await vi.waitFor(() => expect(rejectBrokenPostSaveRoom).toBeDefined());
    expect(latestEnv.room.data?.ref).toBe(hubRoomRef);
    expect(latestEnv.room.isError).toBe(false);

    await act(async () => {
      rejectBrokenPostSaveRoom(new Error("room artifact missing"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() => expect(latestEnv.room.isError).toBe(true));
    expect(latestEnv.room.data).toBeUndefined();
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
  }
});

it("isolates lastResolvedRoom across sceneId and identity switches and guards mid-mutation scene polls during simulation.start", async () => {
  const alphaHubRef =
    "hub.liyanlabs.com/opensdl/alpha-room:1.0.0@sha256:" + "e".repeat(64);
  const betaHubRef =
    "hub.liyanlabs.com/opensdl/beta-room:1.0.0@sha256:" + "f".repeat(64);
  let resolveBetaRoom!: (room: SimulationRoomRpcResponse) => void;
  let resolveStart!: (status: SimulationRuntimeStatus) => void;

  fixture.call.mockImplementation(async (method: string, args?: unknown) => {
    const payload = (args ?? {}) as { scene_id?: string; room?: string };
    if (method === "simulation.status") {
      return makeStatus({
        state: "stopped",
        scene_revision: 1,
        active_scene_id: payload.scene_id ?? "scene-alpha",
      });
    }
    if (method === "simulation.environment") {
      return {
        scene_id: payload.scene_id ?? "scene-alpha",
        name: payload.scene_id ?? "Scene",
        revision: 1,
        room: payload.scene_id === "scene-beta" ? betaHubRef : alphaHubRef,
        instruments: [],
      } satisfies SimulationEnvironment;
    }
    if (method === "simulation.room") {
      if (payload.room === alphaHubRef) {
        return makeRoomResponse(alphaHubRef);
      }
      return await new Promise<SimulationRoomRpcResponse>((resolve) => {
        resolveBetaRoom = resolve;
      });
    }
    if (method === "simulation.start") {
      return await new Promise<SimulationRuntimeStatus>((resolve) => {
        resolveStart = resolve;
      });
    }
    throw new Error(`Unexpected RPC ${method}`);
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let latestEnv!: ReturnType<typeof useSimulationEnvironment>;
  function Probe({ sceneId }: { sceneId: string }) {
    latestEnv = useSimulationEnvironment(sceneId);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const staleScenes: SceneArchiveListSnapshot = {
    active_scene_id: "scene-alpha",
    running_scene_id: null,
    simulation_state: "stopped",
    scenes: [],
  };

  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Probe sceneId="scene-alpha" />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(latestEnv.room.data?.ref).toBe(alphaHubRef));

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Probe sceneId="scene-beta" />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(resolveBetaRoom).toBeDefined());
    expect(latestEnv.room.data).toBeUndefined();

    await act(async () => {
      resolveBetaRoom(makeRoomResponse(betaHubRef));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() => expect(latestEnv.room.data?.ref).toBe(betaHubRef));

    const genBefore = scenesGuard.read(fixture.identity);
    let startPromise!: Promise<SimulationRuntimeStatus | null>;
    await act(async () => {
      startPromise = latestEnv.startSimulation();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(resolveStart).toBeDefined());
    const midGen = scenesGuard.read(fixture.identity);
    expect(midGen).toBe(genBefore + 1);
    expect(
      syncScenesCache(
        queryClient,
        fixture.identity,
        null,
        staleScenes,
        midGen,
      ),
    ).toBe(false);

    await act(async () => {
      resolveStart(
        makeStatus({
          state: "running",
          scene_revision: 1,
          active_scene_id: "scene-beta",
          running_scene_id: "scene-beta",
        }),
      );
      await startPromise;
    });
    expect(
      syncScenesCache(
        queryClient,
        fixture.identity,
        null,
        staleScenes,
        midGen,
      ),
    ).toBe(false);
    expect(
      queryClient.getQueryData(scenesQueryKey(fixture.identity, null)),
    ).toBeUndefined();
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
  }
});

it("preserves post-save simulation.environment previews while a sibling scene start or stop holds identityGuardKey", async () => {
  const alphaAssetDigest = "sha256:" + "a".repeat(64);
  const firstPreviewDigest = "sha256:" + "1".repeat(64);
  const secondPreviewDigest = "sha256:" + "2".repeat(64);
  let alphaScene: SimulationEnvironment = {
    scene_id: "scene-alpha",
    name: "Lab Alpha",
    revision: 1,
    room: studio516Room.ref,
    instruments: [],
  };
  let alphaPreviews: Record<string, string> | undefined;
  let alphaEnvironmentCalls = 0;
  let resolveBetaStart!: (status: SimulationRuntimeStatus) => void;
  let resolveBetaStop!: (status: SimulationRuntimeStatus) => void;
  let resolveDelayedAlphaEnv!: (
    value: SimulationEnvironment & { previews?: Record<string, string> },
  ) => void;
  let holdNextAlphaEnvironment = false;

  fixture.call.mockImplementation(async (method: string, args?: unknown) => {
    const payload = (args ?? {}) as { scene_id?: string };
    const targetScene = payload.scene_id ?? "scene-alpha";
    if (method === "simulation.status") {
      return makeStatus({
        state: "stopped",
        scene_revision: targetScene === "scene-alpha" ? alphaScene.revision : 1,
        active_scene_id: targetScene,
      });
    }
    if (method === "simulation.environment") {
      if (targetScene === "scene-alpha") {
        alphaEnvironmentCalls += 1;
        if (holdNextAlphaEnvironment) {
          holdNextAlphaEnvironment = false;
          return await new Promise<
            SimulationEnvironment & { previews?: Record<string, string> }
          >((resolve) => {
            resolveDelayedAlphaEnv = resolve;
          });
        }
        return alphaPreviews
          ? { ...structuredClone(alphaScene), previews: { ...alphaPreviews } }
          : structuredClone(alphaScene);
      }
      return {
        scene_id: "scene-beta",
        name: "Lab Beta",
        revision: 1,
        room: studio516Room.ref,
        instruments: [],
      } satisfies SimulationEnvironment;
    }
    if (method === "simulation.save") {
      const { scene_id: _sceneId, ...nextScene } =
        payload as SimulationEnvironment & {
          scene_id?: string;
        };
      alphaScene = {
        ...nextScene,
        scene_id: "scene-alpha",
        revision: nextScene.revision + 1,
      };
      alphaPreviews = {
        [alphaAssetDigest]:
          alphaScene.revision === 2 ? firstPreviewDigest : secondPreviewDigest,
      };
      return {
        conflict: false,
        scene_id: "scene-alpha",
        revision: alphaScene.revision,
        room: alphaScene.room ?? studio516Room.ref,
        name: alphaScene.name,
        instruments: alphaScene.instruments,
        previews: { ...alphaPreviews },
        simulation: makeStatus({
          state: "stopped",
          scene_revision: alphaScene.revision,
          active_scene_id: "scene-alpha",
        }),
        last_error: null,
      } satisfies SimulationSaveRpcResponse;
    }
    if (method === "simulation.start") {
      return await new Promise<SimulationRuntimeStatus>((resolve) => {
        resolveBetaStart = resolve;
      });
    }
    if (method === "simulation.stop") {
      return await new Promise<SimulationRuntimeStatus>((resolve) => {
        resolveBetaStop = resolve;
      });
    }
    throw new Error(`Unexpected RPC ${method}`);
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let alphaEnv!: ReturnType<typeof useSimulationEnvironment>;
  let betaEnv!: ReturnType<typeof useSimulationEnvironment>;
  function DualProbe() {
    alphaEnv = useSimulationEnvironment("scene-alpha");
    betaEnv = useSimulationEnvironment("scene-beta");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <DualProbe />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => {
      expect(alphaEnv.environment.data?.revision).toBe(1);
      expect(betaEnv.environment.data?.revision).toBe(1);
    });
    expect(alphaEnv.previews).toBeUndefined();

    let betaStartPromise!: Promise<SimulationRuntimeStatus | null>;
    await act(async () => {
      betaStartPromise = betaEnv.startSimulation();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(resolveBetaStart).toBeDefined());

    await act(async () => {
      await alphaEnv.saveScene({ ...alphaScene, name: "Lab Alpha Rev 2" });
    });
    await vi.waitFor(() =>
      expect(alphaEnv.previews).toEqual({
        [alphaAssetDigest]: firstPreviewDigest,
      }),
    );
    expect(alphaEnv.environment.data?.revision).toBe(2);
    expect(alphaEnvironmentCalls).toBe(1);

    await act(async () => {
      resolveBetaStart(
        makeStatus({
          state: "running",
          scene_revision: 1,
          active_scene_id: "scene-beta",
          running_scene_id: "scene-beta",
        }),
      );
      await betaStartPromise;
    });

    let betaStopPromise!: Promise<SimulationRuntimeStatus | null>;
    await act(async () => {
      betaStopPromise = betaEnv.stopSimulation();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(resolveBetaStop).toBeDefined());

    holdNextAlphaEnvironment = true;
    let alphaRefetchPromise!: Promise<unknown>;
    await act(async () => {
      alphaRefetchPromise = alphaEnv.environment.refetch();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(resolveDelayedAlphaEnv).toBeDefined());

    await act(async () => {
      resolveDelayedAlphaEnv({
        ...structuredClone(alphaScene),
        previews: { [alphaAssetDigest]: secondPreviewDigest },
      });
      await alphaRefetchPromise;
    });
    await vi.waitFor(() =>
      expect(alphaEnv.previews).toEqual({
        [alphaAssetDigest]: secondPreviewDigest,
      }),
    );
    expect(alphaEnvironmentCalls).toBe(2);

    await act(async () => {
      resolveBetaStop(
        makeStatus({
          state: "stopped",
          scene_revision: 1,
          active_scene_id: "scene-beta",
          running_scene_id: null,
        }),
      );
      await betaStopPromise;
    });
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
  }
});
