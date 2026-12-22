// @vitest-environment jsdom
import "./__tests__/simulationTestSupport";
import React, { act, forwardRef } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../shared/__fixtures__/clientModuleContextFixture";
import type {
  HubConfigSnapshot,
  SavedLaboratoryConnection,
  SceneArchiveSummary,
  SimulationStatus,
} from "../shared/contract";
import { defaultRoom, studio516Room } from "../shared/core/environmentAsset";
import { LaboratoryView } from "./LaboratoryView";

vi.mock("react-native-webview", () => ({ WebView: forwardRef(() => null) }));

const physicalConnection: SavedLaboratoryConnection = {
  id: "profile-phys",
  adopted: false,
  connection: {
    mode: "remote",
    auth: "account",
    endpoint: "100.64.0.10:50051",
  },
  name: "Gamma Real",
  description: "Main bench",
  icon: "flask",
  has_physical: true,
};

const simulationConnection: SavedLaboratoryConnection = {
  id: "profile-sim",
  adopted: false,
  connection: {
    mode: "local",
    simulation_only: true,
  },
  name: "Simulation Bench",
  description: "Dry run bench",
  icon: "microscope",
  has_physical: false,
};

const defaultScene: SceneArchiveSummary = {
  id: "scene-default",
  name: "Default Bench",
  description: "Primary layout",
  room: defaultRoom.ref,
  revision: 4,
  instrument_count: 1,
  created_at_unix: 1700000000,
  updated_at_unix: 1700000000,
};

const defaultHub: HubConfigSnapshot = {
  origin: "https://hub.liyanlabs.com",
  default_origin: "https://hub.liyanlabs.com",
  customized: false,
  writable: true,
};

const fixture = vi.hoisted(() => ({
  runtimeState: "running" as string,
  selectedProfileId: "profile-phys" as string | null,
  connections: [] as SavedLaboratoryConnection[],
  config: {
    mode: "remote",
    auth: "account",
    endpoint: "100.64.0.10:50051",
  } as Record<string, unknown> | null,
  runtimeFailure: undefined as unknown,
  hub: null as HubConfigSnapshot | null,
  simulationStatus: null as SimulationStatus | null,
  activeSceneId: "scene-default" as string | null,
  runningSceneId: null as string | null,
  scenes: [] as SceneArchiveSummary[],
  call: vi.fn(),
  selectScene: vi.fn(),
  createScene: vi.fn(),
  updateScene: vi.fn(),
  deleteScene: vi.fn(),
  createProfile: vi.fn(),
  deleteProfile: vi.fn(),
  refresh: vi.fn(),
  startSimulation: vi.fn(),
  stopSimulation: vi.fn(),
  resetSimulation: vi.fn(),
  switchAndStartSimulation: vi.fn(),
  selectConnection: vi.fn(),
  beginAddConnection: vi.fn(),
  cancelAddConnection: vi.fn(),
  act: vi.fn(),
  resetMutation: vi.fn(),
}));

const openSDLContext = {
  installationId: "inst-1",
  identity: "inst-1",
  scopeId: personalScopeId("inst-1"),
  access: createPersonalClientModuleAccess(),
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

vi.mock("../shared/runtime", () => ({
  useLaboratoryAuthorityDenied: () => false,
  useOpenSDL: () => openSDLContext,
}));

vi.mock("../shared/hooks/useScenes", () => ({
  useScenes: () => ({
    query: {
      isPending: false,
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    },
    scenes: fixture.scenes,
    activeSceneId: fixture.activeSceneId,
    activeScene:
      fixture.scenes.find((item) => item.id === fixture.activeSceneId) ?? null,
    runningSceneId: fixture.runningSceneId,
    runningScene:
      fixture.scenes.find((item) => item.id === fixture.runningSceneId) ??
      null,
    simulationState: fixture.runningSceneId ? "running" : "stopped",
    busy: false,
    selectScene: fixture.selectScene,
    createScene: fixture.createScene,
    updateScene: fixture.updateScene,
    deleteScene: fixture.deleteScene,
  }),
}));

vi.mock("../shared/hooks/usePlacementCatalog", () => ({
  useEnvironmentChoices: () => ({ rooms: [] }),
}));

vi.mock("../shared/hooks/useRuntimeSettings", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../shared/hooks/useRuntimeSettings")
  >()),
  useRuntimeSettings: () => {
    const selectedConnection =
      fixture.connections.find(
        (item) => item.id === fixture.selectedProfileId,
      ) ?? null;
    const hasPhysical = selectedConnection?.has_physical ?? false;
    return {
      state: fixture.runtimeState,
      busy: false,
      addingConnection: false,
      inspectionStale: false,
      selectedProfileId: fixture.selectedProfileId,
      selectedConnection,
      connections: fixture.connections,
      config: fixture.config,
      runtimeFailure: fixture.runtimeFailure,
      authorization: hasPhysical ? { lab_id: "lab-phys" } : undefined,
      laboratory: selectedConnection
        ? {
            name: selectedConnection.name ?? "Lab",
            description: selectedConnection.description ?? "",
            icon: selectedConnection.icon ?? "flask",
            revision: "1",
            writable: true,
          }
        : undefined,
      capabilities: {
        has_physical: hasPhysical,
        has_simulation: true,
      },
      hasPhysical,
      hasSimulation: true,
      simulationStatus: fixture.simulationStatus,
      hub: fixture.hub,
      selectConnection: fixture.selectConnection,
      beginAddConnection: fixture.beginAddConnection,
      cancelAddConnection: fixture.cancelAddConnection,
      createProfile: fixture.createProfile,
      deleteProfile: fixture.deleteProfile,
      refresh: fixture.refresh,
      act: fixture.act,
    };
  },
}));

vi.mock("../shared/hooks/useSimulationEnvironment", () => ({
  useSimulationEnvironment: () => ({
    room: { data: defaultRoom, isError: false },
    environment: {
      data: {
        scene_id: fixture.activeSceneId ?? "scene-default",
        revision: 4,
        name: "Default Bench",
        room: defaultRoom.ref,
        instruments: [
          {
            id: "balance-1",
            asset: "official/balance",
            version: "1.0.0",
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            parent: null,
          },
        ],
      },
      isPending: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    },
    status: {
      data: {
        state: fixture.runningSceneId ? "running" : "stopped",
        active_scene_id: fixture.activeSceneId ?? "scene-default",
        running_scene_id: fixture.runningSceneId,
        scene_revision: 4,
        device_count: 1,
        error_message: "",
        last_error: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    },
    mutation: {
      reset: fixture.resetMutation,
      isPending: false,
      isSuccess: false,
      isError: false,
      error: null,
      variables: undefined,
    },
    previews: {},
    saveScene: vi.fn(),
    startSimulation: fixture.startSimulation,
    stopSimulation: fixture.stopSimulation,
    resetSimulation: fixture.resetSimulation,
    switchAndStartSimulation: fixture.switchAndStartSimulation,
    readCachedScene: vi.fn(),
  }),
}));

vi.mock("../shared/hooks/useSimulationWorld", () => ({
  useSimulationWorld: () => ({
    installationId: "inst-1",
    available: true,
    devices: [],
    entities: [],
    selectedEntity: null,
    selectDevice: vi.fn(),
    command: { isPending: false },
    feedback: { status: "idle" },
    devicesQuery: {
      isPending: false,
      isSuccess: true,
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    },
  }),
}));

vi.mock("../shared/hooks/useLiveLabTwins", () => ({
  useLiveLabTwins: () => ({
    laboratoryState: "running",
    laboratoryRunning: true,
    runtimeInspectLoaded: true,
    savedConnection: null,
    connectingLaboratory: false,
    connectLaboratoryError: false,
    connectLaboratory: vi.fn(),
    liveDevices: [],
    devicesQuery: {
      isSuccess: true,
      isPending: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    },
    twins: [],
    showLiveLabTwins: true,
    setShowLiveLabTwins: vi.fn(),
    hasPoseOverrides: false,
    moveTwin: vi.fn(),
    rotateTwin: vi.fn(),
    setTwinPose: vi.fn(),
    resetTwinLayout: vi.fn(),
    importLiveLabToHubScene: vi.fn(),
  }),
}));

vi.mock("../shared/hooks/useLaboratoryInventory", () => ({
  useLaboratoryInventory: () => ({
    entries: [],
    selected: null,
    setFilter: vi.fn(),
    setSearch: vi.fn(),
    world: {
      devicesQuery: {
        data: { workers: [] },
        isError: false,
        isFetching: false,
        accessDenied: false,
        refetch: vi.fn(),
      },
      selectDevice: vi.fn(),
    },
  }),
}));

vi.mock("./LaboratoryDeviceOverview", () => ({
  LaboratoryDeviceOverview: () => <div data-testid="physical-overview" />,
}));

vi.mock("./SimulationSceneView", () => ({
  SimulationSceneView: () => <div data-testid="simulation-scene-mock" />,
}));

vi.mock("./RuntimeSettings", () => ({
  RuntimeSettingsForm: () => <div data-testid="runtime-settings-form" />,
}));

function findButton(container: ParentNode, text: string) {
  return Array.from(container.querySelectorAll("button")).find(
    (element) => element.textContent === text,
  );
}

function setControlValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

let root: ReturnType<typeof createRoot> | undefined;

function resetFixture() {
  fixture.runtimeState = "running";
  fixture.selectedProfileId = "profile-phys";
  fixture.connections = [physicalConnection, simulationConnection];
  fixture.config = {
    mode: "remote",
    auth: "account",
    endpoint: "100.64.0.10:50051",
  };
  fixture.runtimeFailure = undefined;
  fixture.hub = defaultHub;
  fixture.simulationStatus = null;
  fixture.activeSceneId = defaultScene.id;
  fixture.runningSceneId = null;
  fixture.scenes = [defaultScene];
  fixture.call.mockReset().mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") return { drafts: [] };
    if (operation === "simulation.status" || operation === "runtime.status") {
      return { state: "running" };
    }
    return { devices: [] };
  });
  fixture.selectScene.mockReset().mockResolvedValue({});
  fixture.createScene.mockReset().mockResolvedValue({});
  fixture.updateScene.mockReset().mockResolvedValue({});
  fixture.deleteScene.mockReset().mockResolvedValue({});
  fixture.createProfile.mockReset().mockResolvedValue({
    selected_profile_id: "profile-created",
    connections: [physicalConnection, simulationConnection],
  });
  fixture.deleteProfile.mockReset().mockResolvedValue({});
  fixture.refresh.mockReset().mockResolvedValue({});
  fixture.startSimulation.mockReset().mockResolvedValue({});
  fixture.stopSimulation.mockReset().mockResolvedValue({});
  fixture.resetSimulation.mockReset().mockResolvedValue({});
  fixture.switchAndStartSimulation.mockReset().mockResolvedValue({});
  fixture.selectConnection.mockReset().mockResolvedValue("connected");
  fixture.beginAddConnection.mockReset();
  fixture.cancelAddConnection.mockReset();
  fixture.act.mockReset().mockResolvedValue({});
  fixture.resetMutation.mockReset();
}
resetFixture();

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  resetFixture();
});

describe("native LaboratoryView unified dual-plane parity", () => {
  it("renders laboratories.emptyTitle only when empty and neither loading nor errored", async () => {
    fixture.connections = [];
    fixture.selectedProfileId = null;
    fixture.runtimeState = "stopped";
    fixture.config = null;
    fixture.runtimeFailure = undefined;
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const container = document.createElement("div");
    root = createRoot(container);

    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient}>
          <LaboratoryView />
        </QueryClientProvider>,
      ),
    );
    const bar = () =>
      container.querySelector<HTMLElement>(
        '[data-testid="laboratory-directory-bar"]',
      )!;
    expect(bar().textContent).not.toContain("laboratories.empty");
    expect(bar().textContent).not.toContain("laboratories.emptyTitle");

    fixture.runtimeFailure = new Error("offline");
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient}>
          <LaboratoryView />
        </QueryClientProvider>,
      ),
    );
    expect(bar().textContent).not.toContain("laboratories.emptyTitle");
    expect(
      container.querySelector('[data-testid="laboratory-directory-error"]'),
    ).not.toBeNull();

    fixture.runtimeFailure = undefined;
    fixture.config = { mode: "local" };
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient}>
          <LaboratoryView />
        </QueryClientProvider>,
      ),
    );
    expect(bar().textContent).toContain("laboratories.emptyTitle");
    expect(bar().textContent).not.toContain("laboratories.empty ");
  });

  it("defaults simulation-only labs (0+1) directly to SimulationTab with two tabs and simulation-only workflow", async () => {
    fixture.selectedProfileId = "profile-sim";
    const container = document.createElement("div");
    root = createRoot(container);
    const queryClient = new QueryClient();
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient}>
          <LaboratoryView />
        </QueryClientProvider>,
      ),
    );

    expect(
      container.querySelector('[data-testid="simulation-tab"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="physical-overview"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="virtual-laboratory-overview"]'),
    ).toBeNull();
    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map(
      (element) => element.textContent,
    );
    expect(tabs).toEqual([
      "laboratories.tabs.simulation",
      "laboratories.tabs.workflow",
    ]);

    await act(() =>
      findButton(container, "laboratories.tabs.workflow")!.click(),
    );
    expect(
      container.querySelector('[data-testid="workflow-tab"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="workflow-target-switcher"]'),
    ).toBeNull();
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.devices",
      {},
      expect.anything(),
    );
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.status",
      {},
      expect.anything(),
    );
  });

  it("switches across overview, devices, simulation, and dual-target workflow inside a 1+1 laboratory", async () => {
    fixture.selectedProfileId = "profile-phys";
    const container = document.createElement("div");
    root = createRoot(container);
    const queryClient = new QueryClient();
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient}>
          <LaboratoryView />
        </QueryClientProvider>,
      ),
    );

    expect(
      container.querySelector('[data-testid="physical-overview"]'),
    ).not.toBeNull();
    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map(
      (element) => element.textContent,
    );
    expect(tabs).toEqual([
      "laboratories.tabs.overview",
      "laboratories.tabs.devices",
      "laboratories.tabs.simulation",
      "laboratories.tabs.workflow",
    ]);

    await act(() =>
      findButton(container, "laboratories.tabs.simulation")!.click(),
    );
    expect(
      container.querySelector('[data-testid="simulation-tab"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="scene-archive-controls"]'),
    ).not.toBeNull();

    await act(() =>
      findButton(container, "laboratories.tabs.workflow")!.click(),
    );
    expect(
      container.querySelector('[data-testid="workflow-tab"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="workflow-target-switcher"]'),
    ).not.toBeNull();
    expect(fixture.call).toHaveBeenCalledWith(
      "devices.list",
      {},
      expect.anything(),
    );
    expect(fixture.call).toHaveBeenCalledWith(
      "runtime.status",
      {},
      expect.anything(),
    );

    await act(() =>
      findButton(container, "laboratories.tabs.overview")!.click(),
    );
    expect(
      container.querySelector('[data-testid="physical-overview"]'),
    ).not.toBeNull();
  });

  it("creates a simulation-only laboratory profile from the directory bar modal", async () => {
    const container = document.createElement("div");
    root = createRoot(container);
    const queryClient = new QueryClient();
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient}>
          <LaboratoryView />
        </QueryClientProvider>,
      ),
    );

    await act(() =>
      findButton(container, "laboratories.createVirtual")!.click(),
    );
    const createDialog = container.querySelector<HTMLElement>(
      '[data-testid="laboratory-create-dialog"]',
    )!;
    expect(createDialog).not.toBeNull();
    const nameInput = createDialog.querySelector<HTMLInputElement>(
      'input[aria-label="laboratories.form.nameLabel"]',
    )!;
    const descriptionInput = createDialog.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="laboratories.form.descriptionLabel"]',
    )!;
    await act(() => {
      setControlValue(nameInput, "Dry Bench");
      setControlValue(descriptionInput, "Simulated cell");
    });
    await act(async () => {
      findButton(createDialog, "laboratories.form.submitCreate")!.click();
      await Promise.resolve();
    });
    expect(fixture.createProfile).toHaveBeenCalledWith({
      name: "Dry Bench",
      description: "Simulated cell",
      icon: "flask",
      simulation_only: true,
      room: studio516Room.ref,
    });
  });
});
