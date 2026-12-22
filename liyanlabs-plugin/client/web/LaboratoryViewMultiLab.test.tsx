// @vitest-environment jsdom
import {
  clickBackToGallery,
  clickButtonContaining,
  clickLabCard,
  clickLabel,
  clickTab,
  createLaboratoryTestQueryClient,
  flushViewUpdates,
  focusLabCard,
  heroEnterButton,
  inventory,
  labCardButton,
  makeHubConfig,
  makePhysicalConnection,
  makeScene,
  makeSceneListSnapshot,
  makeSceneSummary,
  makeSimStatus,
  makeSimulationConnection,
  mountLaboratoryView,
  resetMultiLabHarness,
  setTextInput,
  slot,
  submitDialogForm,
} from "./__fixtures__/laboratoryViewMultiLabHarness";
import { QueryClient } from "@tanstack/react-query";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type {
  CreateLaboratoryProfileInput,
  SavedLaboratoryConnection,
  SimulationState,
} from "../shared/contract";
import { studio516Room } from "../shared/core/environmentAsset";
import {
  defaultRuntimeConfig,
  type RuntimeInspection,
} from "../shared/hooks/runtimeSettingsState";
import type { ConnectionSelectionResult } from "../shared/hooks/useRuntimeSettings";
import { writeLaboratoryViewMemory } from "./laboratoryViewMemory";

vi.mock("./simulation/SimulationScene", () => ({
  SimulationScene: () => <div data-testid="simulation-scene-mock" />,
}));

afterEach(() => {
  resetMultiLabHarness();
});

it("starts on poster gallery, enters 0+1 simulation and 1+1 physical labs with dual-plane tabs, remembers last opened lab across remounts, and runs simulation start/stop", async () => {
  const physicalLab = makePhysicalConnection({
    id: "11111111-1111-4111-8111-111111111111",
    name: "Central Research",
    icon: "microscope",
  });
  const simulationLab = makeSimulationConnection({
    id: "22222222-2222-4222-8222-222222222222",
    name: "PCR Sandbox",
    description: "Isolated simulation bench",
    icon: "dna",
  });
  const defaultScene = makeSceneSummary({
    id: "scene-pcr",
    name: "PCR Layout",
    revision: 3,
    instrument_count: 1,
  });
  let simulationState: SimulationState = "stopped";
  inventory.config = defaultRuntimeConfig;
  inventory.connections = [physicalLab, simulationLab];
  inventory.selectedProfileId = physicalLab.id;
  inventory.hub = makeHubConfig();
  inventory.devices = [
    {
      device_id: "gamma:sc9300",
      device_type: "pipette.prcxi_sc9300",
      description: "SC9300",
      online: true,
      actions: [],
      last_status: null,
    },
  ];

  inventory.selectConnection.mockImplementation(
    async (profile: SavedLaboratoryConnection) => {
      inventory.selectedProfileId = profile.id;
      inventory.runtimeState = "running";
      return "connected" satisfies ConnectionSelectionResult;
    },
  );

  inventory.call.mockImplementation(async (method: string) => {
    if (method === "simulation.scenes.list") {
      return makeSceneListSnapshot(
        defaultScene.id,
        [defaultScene],
        simulationState === "running" ? defaultScene.id : null,
        simulationState,
      );
    }
    if (method === "simulation.environment") {
      return makeScene(
        defaultScene.name,
        3,
        [
          {
            id: "thermal-cycler-1",
            asset: `hub.liyanlabs.com/opensdl/thermal-cycler:1.0.0@sha256:${"a".repeat(64)}`,
            version: "1.0.0",
            position: [0.2, 0.86, -0.3],
            rotation: [0, 0, 0],
            parent: null,
          },
        ],
        defaultScene.id,
      );
    }
    if (method === "simulation.status") {
      return makeSimStatus(
        defaultScene.id,
        simulationState,
        simulationState === "running" ? defaultScene.id : null,
        3,
      );
    }
    if (method === "simulation.start") {
      simulationState = "running";
      return makeSimStatus(defaultScene.id, "running", defaultScene.id, 3);
    }
    if (method === "simulation.stop") {
      simulationState = "stopped";
      return makeSimStatus(defaultScene.id, "stopped", null, 3);
    }
    return {};
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { container, cleanup } = await mountLaboratoryView(queryClient);
  try {
    expect(slot(container, "laboratory-poster-gallery")).not.toBeNull();
    expect(
      container.querySelectorAll('[data-slot="laboratory-card"]'),
    ).toHaveLength(2);
    expect(container.querySelector("h1")?.textContent).toBe("Central Research");
    expect(inventory.useOsdlDevicesCalls).toContainEqual([
      false,
      false,
      physicalLab.id,
    ]);

    inventory.useOsdlDevicesCalls = [];
    await clickLabCard(container, simulationLab.id);
    expect(inventory.selectConnection).toHaveBeenCalledWith(simulationLab);
    const physicalCallsAfterEnter = inventory.useOsdlDevicesCalls.filter(
      ([simulation]) => !simulation,
    );
    expect(physicalCallsAfterEnter.length).toBeGreaterThan(0);
    expect(
      physicalCallsAfterEnter.every(([, stopped]) => stopped === true),
    ).toBe(true);
    expect(slot(container, "laboratory-poster-gallery")).toBeNull();
    expect(slot(container, "simulation-laboratory-shell")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("PCR Sandbox");
    expect(
      [
        ...container.querySelectorAll(
          '[data-slot="laboratory-detail-header"] [role="tab"]',
        ),
      ].map((tab) => tab.getAttribute("data-tab")),
    ).toEqual(["simulation", "workflow", "settings"]);
    expect(
      container.querySelector('[data-testid="simulation-tab"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="scene-archive-controls"]'),
    ).not.toBeNull();

    await clickButtonContaining(container, "start");
    expect(inventory.call).toHaveBeenCalledWith(
      "simulation.start",
      { scene_id: defaultScene.id },
      { signal: undefined },
    );
    await flushViewUpdates();
    expect(
      [...container.querySelectorAll("button")].some((button) =>
        button.textContent?.includes("stop"),
      ),
    ).toBe(true);

    await clickButtonContaining(container, "stop");
    expect(inventory.call).toHaveBeenCalledWith(
      "simulation.stop",
      {},
      { signal: undefined },
    );
  } finally {
    await cleanup();
  }

  const remountClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const remount = await mountLaboratoryView(remountClient);
  try {
    expect(
      slot(remount.container, "simulation-laboratory-shell"),
    ).not.toBeNull();
    expect(remount.container.querySelector("h1")?.textContent).toBe(
      "PCR Sandbox",
    );

    await clickBackToGallery(remount.container);
    expect(slot(remount.container, "laboratory-poster-gallery")).not.toBeNull();

    await clickLabCard(remount.container, physicalLab.id);
    expect(slot(remount.container, "simulation-laboratory-shell")).toBeNull();
    expect(slot(remount.container, "physical-laboratory-shell")).not.toBeNull();
    expect(remount.container.querySelector("h1")?.textContent).toBe(
      "Central Research",
    );
    expect(
      [
        ...remount.container.querySelectorAll(
          '[data-slot="laboratory-detail-header"] [role="tab"]',
        ),
      ].map((tab) => tab.getAttribute("data-tab")),
    ).toEqual(["overview", "devices", "simulation", "workflow", "settings"]);
    await clickTab(remount.container, "settings");
    expect(remount.container.textContent).toContain("disconnect");
  } finally {
    await remount.cleanup();
  }
});

it("embeds simulation and workflow tabs inside 0+1 and 1+1 laboratories with a shared header and dual-plane workflow target gating", async () => {
  const physicalLab = makePhysicalConnection({
    id: "11111111-1111-4111-8111-111111111111",
    name: "Central Research",
    icon: "microscope",
  });
  const simulationLab = makeSimulationConnection({
    id: "22222222-2222-4222-8222-222222222222",
    name: "PCR Sandbox",
    icon: "dna",
  });
  const scene = makeSceneSummary({ id: "scene-1", name: "Default Bench" });
  inventory.config = defaultRuntimeConfig;
  inventory.connections = [physicalLab, simulationLab];
  inventory.selectedProfileId = physicalLab.id;

  inventory.selectConnection.mockImplementation(
    async (profile: SavedLaboratoryConnection) => {
      inventory.selectedProfileId = profile.id;
      inventory.runtimeState = "running";
      return "connected" satisfies ConnectionSelectionResult;
    },
  );

  inventory.call.mockImplementation(async (method: string) => {
    if (method === "simulation.scenes.list") {
      return makeSceneListSnapshot(scene.id, [scene]);
    }
    if (method === "simulation.environment") {
      return makeScene(scene.name, 2, [], scene.id);
    }
    if (method === "simulation.status") return makeSimStatus(scene.id);
    if (method === "workflow.list") return { drafts: [] };
    if (method === "runtime.status") return { state: "running" };
    if (method === "devices.list" || method === "simulation.devices") {
      return { devices: [], cameras: [] };
    }
    return {};
  });

  const queryClient = createLaboratoryTestQueryClient();
  const { container, cleanup } = await mountLaboratoryView(queryClient);
  try {
    await clickLabCard(container, simulationLab.id);
    const simulationHeader = slot(container, "laboratory-detail-header");
    expect(simulationHeader).not.toBeNull();

    await clickTab(container, "simulation");
    expect(slot(container, "laboratory-detail-header")).toBe(simulationHeader);
    const simOnlySimulation = container.querySelector(
      '[data-testid="simulation-tab"]',
    );
    expect(simOnlySimulation).not.toBeNull();
    expect(simOnlySimulation!.querySelector("h1")).toBeNull();

    await clickTab(container, "workflow");
    expect(slot(container, "laboratory-detail-header")).toBe(simulationHeader);
    const simOnlyWorkflow = container.querySelector(
      '[data-testid="workflow-tab"][data-embedded="true"]',
    );
    expect(simOnlyWorkflow).not.toBeNull();
    expect(
      simOnlyWorkflow!.querySelector('[data-testid="workflow-target-badge"]'),
    ).toBeNull();
    expect(
      simOnlyWorkflow!.querySelector(
        '[data-testid="workflow-target-switcher"]',
      ),
    ).toBeNull();

    await clickBackToGallery(container);
    await clickLabCard(container, physicalLab.id);
    const physicalHeader = slot(container, "laboratory-detail-header");
    expect(physicalHeader).not.toBeNull();

    await clickTab(container, "simulation");
    expect(slot(container, "laboratory-detail-header")).toBe(physicalHeader);
    const physicalSimulation = container.querySelector(
      '[data-testid="simulation-tab"]',
    );
    expect(physicalSimulation).not.toBeNull();
    expect(physicalSimulation!.querySelector("h1")).toBeNull();

    await clickTab(container, "workflow");
    expect(slot(container, "laboratory-detail-header")).toBe(physicalHeader);
    const physicalWorkflow = container.querySelector(
      '[data-testid="workflow-tab"][data-embedded="true"]',
    );
    expect(physicalWorkflow).not.toBeNull();
    expect(
      physicalWorkflow!.querySelector('[data-testid="workflow-target-badge"]'),
    ).toBeNull();
    expect(
      physicalWorkflow!.querySelector(
        '[data-testid="workflow-target-switcher"]',
      ),
    ).not.toBeNull();
    expect(inventory.call).toHaveBeenCalledWith(
      "runtime.status",
      {},
      expect.anything(),
    );
  } finally {
    await cleanup();
  }
});

it("creates a simulation-only laboratory profile, edits its profile in unified settings, and deletes it returning to gallery", async () => {
  const physicalLab = makePhysicalConnection({
    id: "11111111-1111-4111-8111-111111111111",
    name: "Central Research",
    connection: { mode: "local" },
  });
  const createdId = "33333333-3333-4333-8333-333333333333";
  const createdScene = makeSceneSummary({
    id: "scene-new",
    name: "Synthesis Rehearsal",
    revision: 1,
    instrument_count: 0,
  });
  inventory.config = defaultRuntimeConfig;
  inventory.connections = [physicalLab];
  inventory.selectedProfileId = physicalLab.id;
  inventory.hub = makeHubConfig();

  inventory.createProfile.mockImplementation(
    async (input: CreateLaboratoryProfileInput): Promise<RuntimeInspection> => {
      const created = makeSimulationConnection({
        id: createdId,
        name: input.name,
        description: input.description ?? null,
        icon: input.icon ?? "flask",
      });
      inventory.connections = [physicalLab, created];
      inventory.selectedProfileId = created.id;
      inventory.runtimeState = "running";
      return {
        config: {
          ...defaultRuntimeConfig,
          connection: { mode: "local", simulation_only: true },
        },
        selected_profile_id: created.id,
        connections: inventory.connections,
        hub: inventory.hub,
        status: {
          state: "running",
          profile_id: created.id,
          capabilities: { has_physical: false, has_simulation: true },
          last_error: null,
        },
      };
    },
  );

  inventory.runtimeAction.mockImplementation(
    async (operation: string, args?: { name?: string }) => {
      if (operation === "laboratory.profile.update" && args?.name) {
        inventory.connections = inventory.connections.map((item) =>
          item.id === createdId ? { ...item, name: args.name } : item,
        );
      }
      return true;
    },
  );

  inventory.deleteProfile.mockImplementation(
    async (profileId: string): Promise<RuntimeInspection> => {
      inventory.connections = inventory.connections.filter(
        (item) => item.id !== profileId,
      );
      inventory.selectedProfileId = physicalLab.id;
      return {
        config: defaultRuntimeConfig,
        selected_profile_id: physicalLab.id,
        connections: inventory.connections,
        hub: inventory.hub,
        status: {
          state: "running",
          profile_id: physicalLab.id,
          capabilities: { has_physical: true, has_simulation: true },
          last_error: null,
        },
      };
    },
  );

  inventory.call.mockImplementation(async (method: string) => {
    if (method === "simulation.scenes.list") {
      return makeSceneListSnapshot(createdScene.id, [createdScene]);
    }
    if (method === "simulation.environment") {
      return makeScene(createdScene.name, 1, [], createdScene.id);
    }
    if (method === "simulation.status") {
      return makeSimStatus(createdScene.id, "stopped", null, 1);
    }
    return {};
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { container, cleanup } = await mountLaboratoryView(queryClient);
  try {
    expect(slot(container, "laboratory-poster-gallery")).not.toBeNull();
    expect(
      container.querySelectorAll('[data-slot="laboratory-card"]'),
    ).toHaveLength(1);

    await clickLabel(container, "createVirtual");
    const createDialog = slot(container, "laboratory-create-dialog");
    expect(createDialog).not.toBeNull();
    await setTextInput(
      createDialog!.querySelector<HTMLInputElement>(
        'input:not([type="file"])',
      )!,
      "Synthesis Rehearsal",
    );
    await submitDialogForm(createDialog!);
    expect(slot(container, "simulation-laboratory-shell")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe(
      "Synthesis Rehearsal",
    );
    expect(inventory.createProfile).toHaveBeenCalledWith({
      name: "Synthesis Rehearsal",
      description: null,
      icon: "flask",
      simulation_only: true,
      room: studio516Room.ref,
    });

    await clickTab(container, "settings");
    const settingsPanel = slot(container, "laboratory-settings");
    expect(settingsPanel).not.toBeNull();
    await setTextInput(
      settingsPanel!.querySelector<HTMLInputElement>(
        'input:not([type="file"])',
      )!,
      "Synthesis Rehearsal v2",
    );
    await submitDialogForm(settingsPanel!);
    expect(inventory.runtimeAction).toHaveBeenCalledWith(
      "laboratory.profile.update",
      expect.objectContaining({
        name: "Synthesis Rehearsal v2",
      }),
    );

    await clickButtonContaining(settingsPanel!, "deleteProfileAction");
    const deleteDialog = slot(container, "laboratory-delete-dialog");
    expect(deleteDialog).not.toBeNull();
    await clickButtonContaining(deleteDialog!, "deleteConfirmAction");
    expect(slot(container, "simulation-laboratory-shell")).toBeNull();
    expect(slot(container, "laboratory-poster-gallery")).not.toBeNull();
    expect(inventory.deleteProfile).toHaveBeenCalledWith(createdId);
  } finally {
    await cleanup();
  }
});

it("connects saved profiles before entering detail, preserves current gallery on cancel or failure, and lands on RuntimeSettingsForm when offline", async () => {
  const physicalLabOne = makePhysicalConnection({
    id: "phys-1",
    name: "Central Research",
  });
  const physicalLabTwo = makePhysicalConnection({
    id: "phys-2",
    name: "North Wing Bench",
    connection: {
      mode: "remote",
      auth: "account",
      endpoint: "http://100.64.0.11:50051",
    },
  });
  const simulationLab = makeSimulationConnection({
    id: "virt-1",
    name: "PCR Sandbox",
  });
  const scene = makeSceneSummary({ id: "scene-pcr", name: "PCR Scene" });

  inventory.config = defaultRuntimeConfig;
  inventory.connections = [physicalLabOne, physicalLabTwo, simulationLab];
  inventory.selectedProfileId = simulationLab.id;
  writeLaboratoryViewMemory("camera-installation", {
    mode: "detail",
    labId: simulationLab.id,
  });

  const callOrder: string[] = [];

  inventory.call.mockImplementation(async (method: string) => {
    if (method === "simulation.scenes.list") {
      return makeSceneListSnapshot(scene.id, [scene]);
    }
    if (method === "simulation.environment") {
      return makeScene(scene.name, 2, [], scene.id);
    }
    if (method === "simulation.status") {
      return makeSimStatus(scene.id);
    }
    return {};
  });

  const queryClient = createLaboratoryTestQueryClient();
  let resolveConnect!: (result: {
    outcome: ConnectionSelectionResult;
    switchRuntimeProfile?: boolean;
    runtimeState?: string;
  }) => void;
  inventory.selectConnection.mockImplementation(
    async (profile: { id: string }) => {
      callOrder.push(`selectConnection:${profile.id}`);
      const resolution = await new Promise<{
        outcome: ConnectionSelectionResult;
        switchRuntimeProfile?: boolean;
        runtimeState?: string;
      }>((resolve) => {
        resolveConnect = resolve;
      });
      if (resolution.switchRuntimeProfile) {
        inventory.selectedProfileId = profile.id;
        inventory.runtimeState =
          resolution.runtimeState ??
          (resolution.outcome === "connected" ? "running" : "unavailable");
      }
      return resolution.outcome;
    },
  );

  const { container, cleanup } = await mountLaboratoryView(queryClient);
  const cardButton = (labId: string) => labCardButton(container, labId);
  try {
    expect(slot(container, "simulation-laboratory-shell")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("PCR Sandbox");

    await clickBackToGallery(container);
    expect(slot(container, "laboratory-poster-gallery")).not.toBeNull();

    await focusLabCard(container, physicalLabTwo.id);
    await act(async () => heroEnterButton(container).click());
    await vi.waitFor(() =>
      expect(callOrder).toEqual(["selectConnection:phys-2"]),
    );
    await act(async () => resolveConnect({ outcome: "cancelled" }));
    await flushViewUpdates();
    expect(callOrder).toEqual(["selectConnection:phys-2"]);
    expect(slot(container, "laboratory-selection-error")).toBeNull();
    expect(slot(container, "laboratory-poster-gallery")).not.toBeNull();
    expect(cardButton(simulationLab.id).getAttribute("aria-pressed")).toBe(
      "true",
    );

    callOrder.length = 0;
    await focusLabCard(container, physicalLabTwo.id);
    await act(async () => heroEnterButton(container).click());
    await vi.waitFor(() =>
      expect(callOrder).toEqual(["selectConnection:phys-2"]),
    );
    await act(async () => {
      resolveConnect({ outcome: "failed", switchRuntimeProfile: false });
    });
    await flushViewUpdates();
    expect(callOrder).toEqual(["selectConnection:phys-2"]);
    expect(slot(container, "laboratory-selection-error")?.textContent).toBe(
      "selectError",
    );
    expect(slot(container, "laboratory-poster-gallery")).not.toBeNull();
    expect(cardButton(physicalLabTwo.id).getAttribute("aria-pressed")).toBe(
      "false",
    );

    callOrder.length = 0;
    await focusLabCard(container, physicalLabTwo.id);
    await act(async () => heroEnterButton(container).click());
    await vi.waitFor(() =>
      expect(callOrder).toEqual(["selectConnection:phys-2"]),
    );
    await act(async () => {
      resolveConnect({
        outcome: "connected",
        switchRuntimeProfile: true,
        runtimeState: "running",
      });
    });
    await flushViewUpdates();
    expect(callOrder).toEqual(["selectConnection:phys-2"]);
    expect(slot(container, "laboratory-selection-error")).toBeNull();
    expect(slot(container, "physical-laboratory-shell")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("North Wing Bench");
  } finally {
    await cleanup();
  }

  inventory.selectedProfileId = physicalLabOne.id;
  inventory.runtimeState = "unavailable";
  writeLaboratoryViewMemory("camera-installation", {
    mode: "detail",
    labId: physicalLabOne.id,
  });
  const offlineClient = createLaboratoryTestQueryClient();
  const offlineMount = await mountLaboratoryView(offlineClient);
  try {
    expect(
      slot(offlineMount.container, "physical-laboratory-shell"),
    ).toBeNull();
    expect(
      slot(offlineMount.container, "laboratory-runtime-settings"),
    ).not.toBeNull();
  } finally {
    await offlineMount.cleanup();
  }
});

it("treats the live laboratory profile as authoritative in both gallery and detail header when icon and description are reset", async () => {
  const staleCustomPng = "data:image/png;base64,iVBORw0KGgo=";
  const opticsLab = makePhysicalConnection({
    id: "profile-optics",
    name: "Optics Lab",
    description: "Stale cached description",
    icon: staleCustomPng,
  });
  inventory.config = defaultRuntimeConfig;
  inventory.connections = [opticsLab];
  inventory.selectedProfileId = opticsLab.id;
  inventory.runtimeState = "running";
  inventory.laboratory = {
    name: "Optics Lab",
    description: "",
    revision: "rev-reset-1",
    writable: true,
    members: [],
  };
  inventory.selectConnection.mockResolvedValue("connected");

  const queryClient = createLaboratoryTestQueryClient();
  const { container, cleanup } = await mountLaboratoryView(queryClient);
  try {
    const heroShowcase = slot(container, "laboratory-hero-showcase");
    expect(heroShowcase).not.toBeNull();
    expect(heroShowcase?.querySelector("img")).toBeNull();
    expect(
      heroShowcase?.querySelector('svg[data-emblem="flask"]'),
    ).not.toBeNull();
    expect(heroShowcase?.textContent).not.toContain("Stale cached description");

    const card = slot(container, "laboratory-card");
    expect(card).not.toBeNull();
    expect(card?.querySelector("img")).toBeNull();
    expect(card?.querySelector('svg[data-emblem="flask"]')).not.toBeNull();

    await act(async () => {
      heroEnterButton(container).click();
    });
    await flushViewUpdates();

    const headerLogo = slot(container, "laboratory-header-logo");
    expect(headerLogo).not.toBeNull();
    expect(headerLogo?.querySelector("img")).toBeNull();
    expect(
      headerLogo?.querySelector('svg[data-emblem="flask"]'),
    ).not.toBeNull();
    expect(
      slot(container, "laboratory-detail-header")?.textContent,
    ).not.toContain("Stale cached description");
  } finally {
    await cleanup();
  }
});
