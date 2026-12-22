// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ClientModuleAccessContext,
  ClientModuleContext,
  ClientModulePreferences,
} from "@liyanlabs/plugin-sdk";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import type {
  SceneArchiveListSnapshot,
  SceneArchiveMutationResult,
  SceneArchiveSummary,
} from "../contract";
import { ViewActiveProvider } from "../core/viewActive";
import {
  scenesGuard,
  scenesQueryKey,
  syncScenesCache,
  useScenes,
} from "./useScenes";

const fixture = vi.hoisted(() => ({
  identity: "inst-scenes-test",
  scopeId: "personal:inst-scenes-test",
  access: undefined as ClientModuleAccessContext | undefined,
  signal: new AbortController().signal,
  call: vi.fn(),
  tools: undefined as ClientModuleContext<unknown>["tools"] | undefined,
  media: undefined as ClientModuleContext<unknown>["media"] | undefined,
  preferences: undefined as ClientModulePreferences | undefined,
  users: { lookup: async () => ({}) },
}));

vi.mock("../runtime", () => ({
  useOpenSDL: () => fixture,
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

const defaultScene: SceneArchiveSummary = {
  id: "scene-default",
  name: "Default Bench",
  description: "Initial bench",
  room: "builtin://studio-516",
  revision: 1,
  instrument_count: 2,
  created_at_unix: 1700000000,
  updated_at_unix: 1700000000,
};

const clonedScene: SceneArchiveSummary = {
  id: "scene-pcr",
  name: "PCR Suite",
  description: "Cloned for PCR",
  room: "builtin://studio-516",
  revision: 1,
  instrument_count: 2,
  created_at_unix: 1700000100,
  updated_at_unix: 1700000100,
};

let root: ReturnType<typeof createRoot> | undefined;
let queryClient: QueryClient | undefined;

async function flushQueries() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  queryClient?.clear();
  queryClient = undefined;
  fixture.call.mockReset();
  fixture.signal = new AbortController().signal;
});

describe("useScenes", () => {
  it("lists, creates, selects, updates, and deletes scene archives while syncing cache", async () => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const listSnapshot: SceneArchiveListSnapshot = {
      active_scene_id: defaultScene.id,
      running_scene_id: null,
      simulation_state: "stopped",
      scenes: [defaultScene],
    };
    const createdResult: SceneArchiveMutationResult = {
      scene: clonedScene,
      active_scene_id: clonedScene.id,
      running_scene_id: null,
      simulation_state: "stopped",
      scenes: [defaultScene, clonedScene],
    };
    const updatedScene: SceneArchiveSummary = {
      ...clonedScene,
      name: "PCR Suite v2",
      description: "Updated",
      revision: 2,
    };
    const updatedResult: SceneArchiveMutationResult = {
      scene: updatedScene,
      active_scene_id: updatedScene.id,
      running_scene_id: null,
      simulation_state: "stopped",
      scenes: [defaultScene, updatedScene],
    };
    const selectedSnapshot: SceneArchiveListSnapshot = {
      active_scene_id: defaultScene.id,
      running_scene_id: null,
      simulation_state: "stopped",
      scenes: [defaultScene, updatedScene],
    };
    const deletedSnapshot: SceneArchiveListSnapshot = {
      active_scene_id: defaultScene.id,
      running_scene_id: null,
      simulation_state: "stopped",
      scenes: [defaultScene],
    };

    fixture.call.mockImplementation(async (operation: string) => {
      if (operation === "simulation.scenes.list") return listSnapshot;
      if (operation === "simulation.scenes.create") return createdResult;
      if (operation === "simulation.scenes.update") return updatedResult;
      if (operation === "simulation.scenes.select") return selectedSnapshot;
      if (operation === "simulation.scenes.delete") return deletedSnapshot;
      throw new Error(`Unexpected RPC ${operation}`);
    });

    let hookValue!: ReturnType<typeof useScenes>;
    function Probe() {
      hookValue = useScenes({ enabled: true, profileId: "profile-1" });
      return null;
    }

    root = createRoot(document.createElement("div"));
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient!}>
          <ViewActiveProvider visible={true} active={true}>
            <Probe />
          </ViewActiveProvider>
        </QueryClientProvider>,
      ),
    );
    await flushQueries();
    expect(hookValue.scenes).toHaveLength(1);
    expect(hookValue.activeSceneId).toBe(defaultScene.id);
    expect(hookValue.activeScene?.name).toBe("Default Bench");

    await act(async () => {
      await hookValue.createScene({
        name: "PCR Suite",
        description: "Cloned for PCR",
        clone_from_scene_id: defaultScene.id,
      });
    });
    await flushQueries();
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.scenes.create",
      {
        name: "PCR Suite",
        description: "Cloned for PCR",
        clone_from_scene_id: defaultScene.id,
      },
      { signal: fixture.signal },
    );
    expect(hookValue.activeSceneId).toBe(clonedScene.id);
    expect(hookValue.scenes).toHaveLength(2);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["opensdl-simulation", fixture.identity],
    });

    await act(async () => {
      await hookValue.updateScene({
        scene_id: clonedScene.id,
        expected_revision: 1,
        name: "PCR Suite v2",
        description: "Updated",
      });
    });
    await flushQueries();
    expect(hookValue.activeScene?.name).toBe("PCR Suite v2");
    expect(hookValue.activeScene?.revision).toBe(2);

    await act(async () => {
      await hookValue.selectScene(defaultScene.id);
    });
    await flushQueries();
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.scenes.select",
      { scene_id: defaultScene.id },
      { signal: fixture.signal },
    );
    expect(hookValue.activeSceneId).toBe(defaultScene.id);

    await act(async () => {
      await hookValue.deleteScene(clonedScene.id);
    });
    await flushQueries();
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.scenes.delete",
      { scene_id: clonedScene.id },
      { signal: fixture.signal },
    );
    expect(hookValue.scenes).toHaveLength(1);
  });

  it("gates queries when disabled or hidden and rejects stale syncScenesCache writes", async () => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let resolveDelete!: (value: SceneArchiveListSnapshot) => void;
    let resolveMidList!: (value: SceneArchiveListSnapshot) => void;
    let listCalls = 0;

    fixture.call.mockImplementation(async (operation: string) => {
      if (operation === "simulation.scenes.list") {
        listCalls += 1;
        if (listCalls === 1) {
          return {
            active_scene_id: defaultScene.id,
            running_scene_id: null,
            simulation_state: "stopped",
            scenes: [defaultScene, clonedScene],
          } satisfies SceneArchiveListSnapshot;
        }
        return await new Promise<SceneArchiveListSnapshot>((resolve) => {
          resolveMidList = resolve;
        });
      }
      if (operation === "simulation.scenes.delete") {
        return await new Promise<SceneArchiveListSnapshot>((resolve) => {
          resolveDelete = resolve;
        });
      }
      throw new Error(`Unexpected RPC ${operation}`);
    });

    let hookValue!: ReturnType<typeof useScenes>;
    function Probe({ enabled, visible }: { enabled: boolean; visible: boolean }) {
      void visible;
      hookValue = useScenes({ enabled, profileId: "profile-2" });
      return null;
    }

    root = createRoot(document.createElement("div"));
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient!}>
          <ViewActiveProvider visible={false} active={false}>
            <Probe enabled={true} visible={false} />
          </ViewActiveProvider>
        </QueryClientProvider>,
      ),
    );
    expect(fixture.call).not.toHaveBeenCalled();

    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient!}>
          <ViewActiveProvider visible={true} active={true}>
            <Probe enabled={false} visible={true} />
          </ViewActiveProvider>
        </QueryClientProvider>,
      ),
    );
    expect(fixture.call).not.toHaveBeenCalled();

    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient!}>
          <ViewActiveProvider visible={true} active={true}>
            <Probe enabled={true} visible={true} />
          </ViewActiveProvider>
        </QueryClientProvider>,
      ),
    );
    await flushQueries();
    expect(hookValue.scenes).toHaveLength(2);

    const generationBeforeDelete = scenesGuard.read(fixture.identity);
    let deletePromise!: Promise<SceneArchiveListSnapshot>;
    await act(async () => {
      deletePromise = hookValue.deleteScene(clonedScene.id);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(resolveDelete).toBeDefined());
    const midGeneration = scenesGuard.read(fixture.identity);
    expect(midGeneration).toBe(generationBeforeDelete + 1);

    const midPoll = hookValue.query.refetch();
    await vi.waitFor(() => expect(resolveMidList).toBeDefined());

    await act(async () => {
      resolveDelete({
        active_scene_id: defaultScene.id,
        running_scene_id: null,
        simulation_state: "stopped",
        scenes: [defaultScene],
      });
      await deletePromise;
    });
    await flushQueries();
    expect(hookValue.scenes).toHaveLength(1);

    await act(async () => {
      resolveMidList({
        active_scene_id: defaultScene.id,
        running_scene_id: null,
        simulation_state: "stopped",
        scenes: [defaultScene, clonedScene],
      });
      await midPoll;
    });
    await flushQueries();
    expect(hookValue.scenes).toHaveLength(1);
    expect(
      syncScenesCache(
        queryClient,
        fixture.identity,
        "profile-2",
        {
          active_scene_id: clonedScene.id,
          running_scene_id: null,
          simulation_state: "stopped",
          scenes: [defaultScene, clonedScene],
        },
        midGeneration,
      ),
    ).toBe(false);
    expect(
      queryClient.getQueryData<SceneArchiveListSnapshot>(
        scenesQueryKey(fixture.identity, "profile-2"),
      )?.scenes,
    ).toHaveLength(1);
  });
});
