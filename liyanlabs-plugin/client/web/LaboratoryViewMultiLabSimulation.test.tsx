// @vitest-environment jsdom
import {
  clickButtonContaining,
  createLaboratoryTestQueryClient,
  flushViewUpdates,
  inventory,
  makePhysicalConnection,
  makeScene,
  makeSceneListSnapshot,
  makeSceneSummary,
  makeSimStatus,
  makeSimulationConnection,
  mountLaboratoryView,
  resetMultiLabHarness,
  slot,
} from "./__fixtures__/laboratoryViewMultiLabHarness";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { SimulationState } from "../shared/contract";
import { defaultRuntimeConfig } from "../shared/hooks/runtimeSettingsState";
import { writeLaboratoryViewMemory } from "./laboratoryViewMemory";

vi.mock("./simulation/SimulationScene", () => ({
  SimulationScene: () => <div data-testid="simulation-scene-mock" />,
}));

afterEach(() => {
  resetMultiLabHarness();
});

it("confirms switching a running scene archive, resets and stops simulation, and retries start errors inside SimulationTab", async () => {
  const simulationLab = makeSimulationConnection({
    id: "lab-sim-1",
    name: "Target Simulation Lab",
  });
  const otherScene = makeSceneSummary({
    id: "scene-other-running",
    name: "Other Running Scene",
    revision: 1,
  });
  const targetScene = makeSceneSummary({
    id: "scene-target",
    name: "Target Scene",
    revision: 2,
  });
  inventory.config = defaultRuntimeConfig;
  inventory.connections = [simulationLab];
  inventory.selectedProfileId = simulationLab.id;
  writeLaboratoryViewMemory("camera-installation", {
    mode: "detail",
    labId: simulationLab.id,
  });

  let runningSceneId: string | null = otherScene.id;
  let targetState: SimulationState = "running";
  let failStartOnce = false;

  inventory.call.mockImplementation(async (method: string) => {
    if (method === "simulation.scenes.list") {
      return makeSceneListSnapshot(
        targetScene.id,
        [otherScene, targetScene],
        runningSceneId,
        targetState,
      );
    }
    if (method === "simulation.environment") {
      return makeScene(
        targetScene.name,
        2,
        [
          {
            id: "balance-target",
            asset: `hub.liyanlabs.com/opensdl/balance:1.0.0@sha256:${"a".repeat(64)}`,
            version: "1.0.0",
            position: [0, 0.86, -0.3],
            rotation: [0, 0, 0],
            parent: null,
          },
        ],
        targetScene.id,
      );
    }
    if (method === "simulation.status") {
      return makeSimStatus(targetScene.id, targetState, runningSceneId);
    }
    if (method === "simulation.stop") {
      runningSceneId = null;
      targetState = "stopped";
      return makeSimStatus(targetScene.id, "stopped", null);
    }
    if (method === "simulation.reset") {
      runningSceneId = targetScene.id;
      targetState = "running";
      return makeSimStatus(targetScene.id, "running", targetScene.id);
    }
    if (method === "simulation.start") {
      if (failStartOnce) {
        failStartOnce = false;
        return {
          state: "stopped",
          active_scene_id: targetScene.id,
          running_scene_id: null,
          scene_revision: 2,
          device_count: 0,
          error_message: "engine_busy",
          last_error: { kind: "runtime", message: "engine_busy" },
        };
      }
      runningSceneId = targetScene.id;
      targetState = "running";
      return makeSimStatus(targetScene.id, "running", targetScene.id);
    }
    return {};
  });

  const queryClient = createLaboratoryTestQueryClient();
  const { container, cleanup } = await mountLaboratoryView(queryClient);
  try {
    expect(slot(container, "simulation-laboratory-shell")).not.toBeNull();
    await vi.waitFor(() => {
      expect(
        container.querySelector('[data-testid="scene-archive-controls"]'),
      ).not.toBeNull();
    });
    expect(
      container
        .querySelector('[data-testid="simulation-lifecycle-badge"]')
        ?.getAttribute("data-state"),
    ).toBe("stopped");

    await clickButtonContaining(container, "start");
    const confirmDialog = container.querySelector<HTMLElement>(
      '[role="alertdialog"]',
    );
    expect(confirmDialog).not.toBeNull();
    expect(confirmDialog?.textContent).toContain("switchRunningTitle");
    expect(inventory.call).not.toHaveBeenCalledWith(
      "simulation.stop",
      expect.anything(),
      expect.anything(),
    );

    await clickButtonContaining(confirmDialog!, "switchRunningConfirm");
    await vi.waitFor(() => {
      expect(container.querySelector('[role="alertdialog"]')).toBeNull();
    });
    expect(inventory.call).toHaveBeenCalledWith(
      "simulation.stop",
      {},
      { signal: undefined },
    );
    expect(inventory.call).toHaveBeenCalledWith(
      "simulation.start",
      { scene_id: targetScene.id },
      { signal: undefined },
    );
    expect(
      container
        .querySelector('[data-testid="simulation-lifecycle-badge"]')
        ?.getAttribute("data-state"),
    ).toBe("running");

    const resetButton = container.querySelector<HTMLButtonElement>(
      '[data-testid="simulation-reset-button"]',
    );
    expect(resetButton).not.toBeNull();
    await act(async () => {
      resetButton!.click();
    });
    await flushViewUpdates();
    expect(inventory.call).toHaveBeenCalledWith(
      "simulation.reset",
      {},
      { signal: undefined },
    );

    await clickButtonContaining(container, "stop");
    await flushViewUpdates();
    expect(
      container
        .querySelector('[data-testid="simulation-lifecycle-badge"]')
        ?.getAttribute("data-state"),
    ).toBe("stopped");

    failStartOnce = true;
    await clickButtonContaining(container, "start");
    await flushViewUpdates();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    await clickButtonContaining(container, "retry");
    await flushViewUpdates();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(
      [...container.querySelectorAll("button")].some((button) =>
        button.textContent?.includes("stop"),
      ),
    ).toBe(true);
  } finally {
    await cleanup();
  }
});

it("surfaces directory errors with retry, shows empty gallery actions when no profiles exist, and renders RuntimeSettingsForm for an offline profile", async () => {
  inventory.config = defaultRuntimeConfig;
  inventory.runtimeState = "unavailable";
  inventory.connections = [];
  inventory.selectedProfileId = null;
  inventory.runtimeFailure = {
    id: "runtime",
    message: "runtime_unavailable",
  };

  const queryClient = createLaboratoryTestQueryClient();
  const errorMount = await mountLaboratoryView(queryClient);
  try {
    const dirError = slot(errorMount.container, "laboratory-directory-error");
    expect(dirError).not.toBeNull();
    expect(dirError?.getAttribute("role")).toBe("alert");
    expect(slot(errorMount.container, "laboratory-empty-bar")).toBeNull();

    await clickButtonContaining(dirError!, "tryAgain");
    expect(inventory.runtimeRefresh).toHaveBeenCalledOnce();
  } finally {
    await errorMount.cleanup();
  }

  inventory.runtimeFailure = undefined;
  inventory.runtimeState = "stopped";
  const emptyMount = await mountLaboratoryView(
    createLaboratoryTestQueryClient(),
  );
  try {
    const emptyBar = slot(emptyMount.container, "laboratory-empty-bar");
    expect(emptyBar).not.toBeNull();
    expect(emptyBar?.textContent).toContain("createVirtual");
  } finally {
    await emptyMount.cleanup();
  }

  const offlinePhysical = makePhysicalConnection({
    id: "phys-offline",
    name: "Offline Bench",
    connection: {
      mode: "remote",
      auth: "account",
      endpoint: "http://100.64.0.99:50051",
    },
  });
  inventory.connections = [offlinePhysical];
  inventory.selectedProfileId = offlinePhysical.id;
  inventory.runtimeState = "unavailable";
  writeLaboratoryViewMemory("camera-installation", {
    mode: "detail",
    labId: offlinePhysical.id,
  });
  const offlineMount = await mountLaboratoryView(
    createLaboratoryTestQueryClient(),
  );
  try {
    expect(
      slot(offlineMount.container, "laboratory-runtime-settings"),
    ).not.toBeNull();
    expect(slot(offlineMount.container, "physical-laboratory-shell")).toBeNull();
  } finally {
    await offlineMount.cleanup();
  }
});
