import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import { ViewActiveProvider } from "../core/viewActive";
import {
  addSceneInstrument,
  moveSceneInstrument,
  rotateSceneInstrument,
  setSceneInstrumentPose,
  useSimulationEnvironment,
  type SceneInstrument,
  type SimulationEnvironment,
} from "./useSimulationEnvironment";
import { studio516Room } from "../core/environmentAsset";

const fixture = vi.hoisted(() => ({
  call: vi.fn(),
  roomCalls: vi.fn(),
  roomResult: {} as { data?: unknown; isError?: boolean },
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
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

it("keeps the world rotation from the saved parent chain when detaching an instrument", () => {
  const base = {
    id: "base",
    asset: "hub.liyanlabs.com/lab/base@sha256:" + "a".repeat(64),
    version: "1.0",
    position: [0, 0, 0],
    rotation: [0, Math.PI / 4, 0],
    parent: null,
  } satisfies SimulationEnvironment["instruments"][number];
  const scene: SimulationEnvironment = {
    revision: 8,
    name: "Lab",
    instruments: [
      base,
      { ...base, id: "heater", parent: base.id, rotation: [0, Math.PI / 6, 0] },
    ],
  };
  const moved = moveSceneInstrument(scene, "sim:lab:heater", [1, 0, 0], 8);
  expect(moved?.instruments[0]).toBe(base);
  expect(moved?.instruments[1]).toMatchObject({
    position: [1, 0, 0],
    parent: null,
  });
  expect(moved?.instruments[1].rotation[1]).toBeCloseTo((5 * Math.PI) / 12);
});

it.each([undefined, 4])(
  "recovers a failed scene read from the next unchanged Runner status sample (previous revision %s)",
  async (previousRevision) => {
    let revision = previousRevision ?? 5;
    let statusAvailable = previousRevision !== undefined;
    let sceneAvailable = previousRevision !== undefined;
    fixture.call.mockClear().mockImplementation(async (operation: string) => {
      if (operation === "simulation.status") {
        if (!statusAvailable) throw new Error("Runner unavailable");
        return {
          state: "stopped",
          active_scene_id: "scene-1",
          running_scene_id: null,
          scene_revision: revision,
          device_count: 0,
          error_message: "",
          last_error: null,
        };
      }
      if (operation === "simulation.environment") {
        if (!sceneAvailable) throw new Error("Scene read unavailable");
        return {
          scene_id: "scene-1",
          revision,
          room: studio516Room.ref,
          name: "Lab",
          instruments: [],
        };
      }
      throw new Error(`Unexpected operation ${operation}`);
    });
    const query = new QueryClient();
    let environment!: ReturnType<typeof useSimulationEnvironment>;
    function Test() {
      environment = useSimulationEnvironment();
      return null;
    }
    const root = createRoot(document.createElement("div"));
    const reads = () =>
      fixture.call.mock.calls.filter(
        ([operation]) => operation === "simulation.environment",
      ).length;
    try {
      await act(() =>
        root.render(
          <QueryClientProvider client={query}>
            <Test />
          </QueryClientProvider>,
        ),
      );
      if (previousRevision !== undefined) {
        await vi.waitFor(() =>
          expect(environment.environment.data?.revision).toBe(previousRevision),
        );
        revision = 5;
        sceneAvailable = false;
        await act(async () => {
          await environment.status.refetch();
        });
      }
      await vi.waitFor(() =>
        expect(environment.environment.isError).toBe(true),
      );
      const failedReads = reads();
      statusAvailable = true;
      sceneAvailable = true;
      await act(async () => {
        await environment.status.refetch();
      });
      await vi.waitFor(() =>
        expect(environment.environment.data?.revision).toBe(5),
      );
      expect(reads()).toBe(failedReads + 1);
      await act(async () => {
        await environment.status.refetch();
      });
      expect(reads()).toBe(failedReads + 1);
    } finally {
      await act(() => root.unmount());
      query.clear();
    }
  },
);

it("keeps environment undefined when simulation.environment returns null and rejects revision 0 saves", async () => {
  fixture.call.mockClear().mockImplementation(async (operation: string) => {
    if (operation === "simulation.environment") return null;
    if (operation === "simulation.status")
      return {
        state: "stopped",
        active_scene_id: null,
        running_scene_id: null,
        scene_revision: 0,
        device_count: 0,
        error_message: "",
        last_error: null,
      };
    throw new Error(`Unexpected operation ${operation}`);
  });
  const query = new QueryClient();
  let environment!: ReturnType<typeof useSimulationEnvironment>;
  function Test() {
    environment = useSimulationEnvironment();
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
    await vi.waitFor(() => expect(environment.environment.isSuccess).toBe(true));
    expect(environment.environment.data).toBeUndefined();
    await expect(
      act(async () => {
        await environment.saveScene({
          name: "Empty",
          revision: 0,
          room: studio516Room.ref,
          instruments: [],
        });
      }),
    ).rejects.toThrow("Scene revision must be at least 1");
    expect(
      fixture.call.mock.calls.some(([operation]) => operation === "simulation.save"),
    ).toBe(false);
  } finally {
    await act(() => root.unmount());
    query.clear();
  }
});

it("places 14 instruments cleanly across Studio 516 front and rear benches", () => {
  const assetRef = "hub.liyanlabs.com/opensdl/balance@sha256:" + "a".repeat(64);
  const instruments: SceneInstrument[] = [];
  for (let index = 0; index < 14; index += 1) {
    const placed = addSceneInstrument(
      assetRef,
      "1.0.0",
      instruments,
      studio516Room.layout,
    );
    expect(placed).not.toBeNull();
    instruments.push(placed!);
  }
  expect(instruments).toHaveLength(14);
  for (let leftIndex = 0; leftIndex < instruments.length; leftIndex += 1) {
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < instruments.length;
      rightIndex += 1
    ) {
      const distance = Math.hypot(
        instruments[leftIndex].position[0] -
          instruments[rightIndex].position[0],
        instruments[leftIndex].position[2] -
          instruments[rightIndex].position[2],
      );
      expect(distance).toBeGreaterThanOrEqual(0.48);
    }
  }
});

it("rotates and sets absolute instrument pose while detaching parent and normalizing yaw", () => {
  const base: SceneInstrument = {
    id: "base",
    asset: "hub.liyanlabs.com/lab/base@sha256:" + "a".repeat(64),
    version: "1.0.0",
    position: [0, 0.86, -0.36],
    rotation: [0, 0, 0],
    parent: null,
  };
  const child: SceneInstrument = {
    ...base,
    id: "heater",
    parent: "base",
    rotation: [0, Math.PI / 6, 0],
  };
  const scene: SimulationEnvironment = {
    revision: 2,
    name: "Studio",
    instruments: [base, child],
  };
  const rotatedNegative = rotateSceneInstrument(
    scene,
    "sim:lab:heater",
    -Math.PI / 2,
  );
  expect(rotatedNegative?.instruments[1].rotation[1]).toBeCloseTo(
    (5 * Math.PI) / 3,
  );
  expect(rotateSceneInstrument(scene, "sim:lab:heater", 0)).toBeNull();
  expect(
    rotateSceneInstrument(scene, "sim:lab:heater", Math.PI * 2),
  ).toBeNull();
  expect(rotateSceneInstrument(scene, "sim:lab:heater", Number.NaN)).toBeNull();
  expect(rotateSceneInstrument(scene, "missing", Math.PI / 2)).toBeNull();
  const posed = setSceneInstrumentPose(
    scene,
    "heater",
    [1.2, 0.86, -0.4],
    [0, -Math.PI / 4, 0],
  );
  expect(posed?.instruments[1]).toMatchObject({
    position: [1.2, 0.86, -0.4],
    parent: null,
  });
  expect(posed?.instruments[1].rotation[1]).toBeCloseTo((7 * Math.PI) / 4);
  expect(
    setSceneInstrumentPose(
      posed!,
      "heater",
      [1.2, 0.86, -0.4],
      [0, (7 * Math.PI) / 4, 0],
    ),
  ).toBeNull();
  expect(
    setSceneInstrumentPose(scene, "heater", [Number.NaN, 0, 0], [0, 0, 0]),
  ).toBeNull();
});

it("skips simulation.environment and simulation.status queries while hidden and fetches when visible even if unfocused", async () => {
  let revision = 1;
  fixture.call.mockClear().mockImplementation(async (operation: string) => {
    if (operation === "simulation.environment") {
      return {
        scene_id: "scene-1",
        revision,
        room: studio516Room.ref,
        name: "Studio",
        instruments: [],
      };
    }
    if (operation === "simulation.status") {
      return {
        state: "stopped",
        active_scene_id: "scene-1",
        running_scene_id: null,
        scene_revision: revision,
        device_count: 0,
        error_message: "",
        last_error: null,
      };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  const query = new QueryClient();
  let environment!: ReturnType<typeof useSimulationEnvironment>;
  function Test() {
    environment = useSimulationEnvironment();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={query}>
          <ViewActiveProvider visible={false} active={false}>
            <Test />
          </ViewActiveProvider>
        </QueryClientProvider>,
      );
      await Promise.resolve();
    });
    expect(fixture.call).not.toHaveBeenCalled();

    await act(async () => {
      root.render(
        <QueryClientProvider client={query}>
          <ViewActiveProvider visible={true} active={false}>
            <Test />
          </ViewActiveProvider>
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() =>
      expect(environment.environment.data?.revision).toBe(1),
    );
    expect(fixture.call.mock.calls.map(([operation]) => operation)).toEqual(
      expect.arrayContaining(["simulation.environment", "simulation.status"]),
    );

    const callsBeforeInactive = fixture.call.mock.calls.length;
    await act(async () => {
      root.render(
        <QueryClientProvider client={query}>
          <ViewActiveProvider visible={false} active={false}>
            <Test />
          </ViewActiveProvider>
        </QueryClientProvider>,
      );
    });
    revision = 2;
    expect(fixture.call).toHaveBeenCalledTimes(callsBeforeInactive);

    await act(async () => {
      root.render(
        <QueryClientProvider client={query}>
          <ViewActiveProvider visible={true} active={true}>
            <Test />
          </ViewActiveProvider>
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() =>
      expect(environment.environment.data?.revision).toBe(2),
    );
  } finally {
    await act(() => root.unmount());
    query.clear();
  }
});

it("forwards roomRefOverride to useRoomAsset so non-builtin Hub OCI rooms load in edit mode", async () => {
  const hubRoomRef =
    "hub.liyanlabs.com/opensdl/analytical-suite:1.0.0@sha256:" + "c".repeat(64);
  fixture.roomCalls.mockClear();
  fixture.call.mockClear().mockImplementation(async (operation: string) => {
    if (operation === "simulation.environment") {
      return {
        scene_id: "scene-alpha",
        revision: 1,
        name: "Lab",
        room: studio516Room.ref,
        instruments: [],
      };
    }
    if (operation === "simulation.status") {
      return {
        state: "stopped",
        active_scene_id: "scene-alpha",
        running_scene_id: null,
        scene_revision: 1,
        device_count: 0,
        error_message: "",
        last_error: null,
      };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Probe({ roomOverride }: { roomOverride?: string }) {
    useSimulationEnvironment("scene-alpha", roomOverride);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={query}>
          <Probe roomOverride={hubRoomRef} />
        </QueryClientProvider>,
      ),
    );
    expect(fixture.roomCalls).toHaveBeenCalledWith(hubRoomRef, true);
  } finally {
    await act(() => root.unmount());
    query.clear();
  }
});

it("gates queries when options.enabled is false, falls back cleanly on uncached draft Hub OCI room errors, and memoizes hook return", async () => {
  const hubRoomRef =
    "hub.liyanlabs.com/opensdl/uncached-room:1.0.0@sha256:" + "e".repeat(64);
  fixture.roomCalls.mockClear();
  fixture.roomResult = { data: studio516Room, isError: false };
  fixture.call.mockClear().mockImplementation(async (operation: string) => {
    if (operation === "simulation.environment") {
      return {
        scene_id: "scene-alpha",
        revision: 1,
        name: "Lab",
        room: studio516Room.ref,
        instruments: [],
      };
    }
    if (operation === "simulation.status") {
      return {
        state: "stopped",
        active_scene_id: "scene-alpha",
        running_scene_id: null,
        scene_revision: 1,
        device_count: 0,
        error_message: "",
        last_error: null,
      };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let environment!: ReturnType<typeof useSimulationEnvironment>;
  function Probe({
    enabled,
    roomOverride,
    tick,
  }: {
    enabled: boolean;
    roomOverride?: string;
    tick: number;
  }) {
    void tick;
    environment = useSimulationEnvironment("lab-alpha", roomOverride, {
      enabled,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={query}>
          <Probe enabled={false} tick={0} />
        </QueryClientProvider>,
      );
      await Promise.resolve();
    });
    expect(fixture.call).not.toHaveBeenCalled();
    expect(fixture.roomCalls).toHaveBeenCalledWith(undefined, false);

    await act(async () => {
      root.render(
        <QueryClientProvider client={query}>
          <Probe enabled={true} tick={1} />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => {
      expect(environment.environment.data?.revision).toBe(1);
      expect(environment.status.isSuccess).toBe(true);
    });
    await act(async () => {
      await Promise.resolve();
    });
    const stableRef = environment;
    await act(() => {
      root.render(
        <QueryClientProvider client={query}>
          <Probe enabled={true} tick={2} />
        </QueryClientProvider>,
      );
    });
    expect(environment).toBe(stableRef);

    fixture.roomResult = { data: undefined, isError: true };
    await act(() => {
      root.render(
        <QueryClientProvider client={query}>
          <Probe enabled={true} roomOverride={hubRoomRef} tick={3} />
        </QueryClientProvider>,
      );
    });
    expect(environment.room.isError).toBe(false);
    expect(environment.room.data).toEqual(studio516Room);
  } finally {
    fixture.roomResult = {};
    await act(() => root.unmount());
    query.clear();
  }
});
