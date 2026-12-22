// @vitest-environment jsdom
import {
  clickLabel,
  createLaboratoryTestQueryClient,
  laboratoryInventory as inventory,
  resetLaboratoryInventory,
} from "./__fixtures__/laboratoryViewTestHarness";
import type {
  ClientModuleAccessSnapshot,
  ClientModuleRole,
} from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  createPersonalClientModuleAccess,
  personalScopeId,
  sharedScopeId,
} from "../shared/__fixtures__/clientModuleContextFixture";
import { createMemoryOpenSDLSettings } from "../shared/core/openSDLDashboardSettings";
import { QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OsdlDevice } from "../shared/contract";
import { projectSimulationDevices } from "../shared/core/simulationWorld";
import type { SelectedSimulationTarget } from "../shared/core/simulationSelection";
import { clearLaboratoryViewMemory } from "./laboratoryViewMemory";
import { LaboratoryView } from "./LaboratoryView";
import {
  SimulationHeader,
  type SimulationHeaderProps,
} from "./simulation/SimulationHeader";
import { SimulationInspector } from "./simulation/SimulationInspector";

const SHARE_ID = "55555555-5555-4555-8555-555555555555";
const PROFILE_ID = "66666666-6666-4666-8666-666666666666";
const REVISION_ID = "77777777-7777-4777-8777-777777777777";

const settingsStore = createMemoryOpenSDLSettings();
const { dashboardSettings, cameraViewSettings } = settingsStore;

function buildSharedSnapshot(
  role: ClientModuleRole,
  deviceOnline = true,
): ClientModuleAccessSnapshot {
  return {
    mode: "shared",
    role,
    isOwner: false,
    canOperate: role === "operator" || role === "manager",
    canManage: role === "manager",
    teamId: "team-1",
    teamName: "Chem Team",
    shareId: SHARE_ID,
    shareName: "Shared Bench",
    ownerUserId: "owner-1",
    ownerName: "Dr. Lin",
    deviceName: "Lab Mac",
    deviceOnline,
  };
}

function sampleDevices(): OsdlDevice[] {
  return [
    {
      device_id: "cam131",
      device_type: "camera",
      role: "camera",
      description: "Bench camera",
      online: true,
      actions: [
        {
          name: "snapshot",
          description: "Take snapshot",
        },
        {
          name: "nudge",
          description: "Nudge camera",
        },
      ],
      last_status: {
        device_id: "cam131",
        timestamp: 100,
        properties: { temperature_c: 24.5 },
      },
    },
    {
      device_id: "pump-1",
      device_type: "pump",
      description: "Syringe pump",
      online: true,
      actions: [
        {
          name: "dispense",
          description: "Dispense volume",
        },
      ],
      last_status: {
        device_id: "pump-1",
        timestamp: 100,
        properties: { flow_rate: 12.4 },
      },
    },
  ];
}

function mountLaboratoryView() {
  const queryClient = createLaboratoryTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = () =>
    act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <LaboratoryView
            dashboardSettings={dashboardSettings}
            cameraViewSettings={cameraViewSettings}
          />
        </QueryClientProvider>,
      ),
    );
  const cleanup = async () => {
    await act(() => root.unmount());
    queryClient.clear();
    container.remove();
  };
  return { container, render, cleanup };
}

function createHeaderProps(
  overrides: Partial<SimulationHeaderProps> = {},
): SimulationHeaderProps {
  const savedScene = {
    id: "scene-1",
    name: "Bench Scene",
    revision: 3,
    room: { kind: "builtin", id: "default" },
    instruments: [{ id: "inst-1" }],
  };
  return {
    panel: null,
    surfaceClassName: "",
    environment: {
      environment: { data: savedScene, isPending: false, isError: false },
      status: { isPending: false, isError: false },
      room: { data: null },
      mutation: { isPending: false, variables: undefined },
    } as unknown as SimulationHeaderProps["environment"],
    draft: {
      dirty: false,
      draftScene: savedScene,
      canUndo: false,
      canRedo: false,
      undo: vi.fn(),
      redo: vi.fn(),
    } as unknown as SimulationHeaderProps["draft"],
    liveTwins: {
      laboratoryRunning: false,
      savedConnection: {
        id: PROFILE_ID,
        name: "Owner Lab",
        has_physical: true,
        adopted: false,
        connection: { mode: "local" },
      },
      twins: [],
      connectingLaboratory: false,
      connectLaboratory: vi.fn(),
      resetAllTwins: vi.fn(),
    } as unknown as SimulationHeaderProps["liveTwins"],
    selection: {
      lifecycleState: "stopped",
      sceneEntities: [],
      importingTwins: false,
      selectedTarget: null,
      selectedId: null,
      activeSelectedId: null,
      activeSelectedSource: null,
      activeSelectedTarget: null,
      select: vi.fn(),
      clear: vi.fn(),
      hoveredId: null,
      setHoveredId: vi.fn(),
    } as unknown as SimulationHeaderProps["selection"],
    scenes: {
      scenes: [
        {
          id: "scene-1",
          name: "Bench Scene",
          description: "",
          room: "default",
          revision: 3,
          instrument_count: 1,
          created_at_unix: 1,
          updated_at_unix: 1,
        },
      ],
      activeScene: {
        id: "scene-1",
        name: "Bench Scene",
        description: "",
        room: "default",
        revision: 3,
        instrument_count: 1,
        created_at_unix: 1,
        updated_at_unix: 1,
      },
      activeSceneId: "scene-1",
      runningSceneId: null,
      runningScene: null,
      simulationState: "stopped",
      busy: false,
      query: { isPending: false, isError: false, isFetching: false },
    } as unknown as SimulationHeaderProps["scenes"],
    sceneDialogs: {
      openCreate: vi.fn(),
      openClone: vi.fn(),
      openEdit: vi.fn(),
      openDelete: vi.fn(),
      closeDialog: vi.fn(),
      closeDeleteDialog: vi.fn(),
      dialogState: null,
      deleteTarget: null,
    } as unknown as SimulationHeaderProps["sceneDialogs"],
    onSelectScene: vi.fn(),
    canReset: true,
    onResetSimulation: vi.fn(),
    allowLiveTwins: true,
    worldAvailable: true,
    hubOrigin: "https://hub.liyanlabs.com",
    activeHubHost: "hub.liyanlabs.com",
    builderError: "",
    onEnterLayoutMode: vi.fn(),
    onRequestStopToEdit: vi.fn(),
    onRequestStart: vi.fn(),
    onStopSimulation: vi.fn(),
    onSaveLayout: vi.fn(),
    onRequestDiscardLayout: vi.fn(),
    onToggleHub: vi.fn(),
    onToggleDevices: vi.fn(),
    canOperate: true,
    canManage: true,
    canConfigureRuntime: true,
    ...overrides,
  };
}

afterEach(() => {
  resetLaboratoryInventory();
  settingsStore.clear();
  clearLaboratoryViewMemory();
});

describe("web shared laboratory waiting states and role gating", () => {
  it("renders waiting card when shared owner device is offline or runtime is disconnected and transitions reactively when running", async () => {
    const store = new ClientModuleAccessStore(
      buildSharedSnapshot("viewer", false),
    );
    inventory.access = store.context;
    inventory.scopeId = sharedScopeId(SHARE_ID);
    inventory.selectedProfileId = PROFILE_ID;
    inventory.inspected = true;
    inventory.runtimeState = "stopped";
    inventory.devices = sampleDevices();

    const { container, render, cleanup } = mountLaboratoryView();
    try {
      await render();
      const offlineCard = container.querySelector(
        '[data-slot="shared-laboratory-waiting"]',
      );
      expect(offlineCard?.getAttribute("data-reason")).toBe("offline");
      expect(offlineCard?.textContent).toContain("Dr. Lin");
      expect(offlineCard?.textContent).toContain("Lab Mac");
      expect(offlineCard?.textContent).toContain("Chem Team");
      expect(offlineCard?.textContent).toContain("Shared Bench");
      expect(offlineCard?.querySelector("button")).toBeNull();
      expect(
        container.querySelector('[data-slot="physical-laboratory-shell"]'),
      ).toBeNull();

      await act(async () => {
        store.update(buildSharedSnapshot("viewer", true));
      });
      const disconnectedCard = container.querySelector(
        '[data-slot="shared-laboratory-waiting"]',
      );
      expect(disconnectedCard?.getAttribute("data-reason")).toBe(
        "disconnected",
      );
      await clickLabel(container, "refresh");
      expect(inventory.runtimeRefresh).toHaveBeenCalledTimes(1);

      inventory.runtimeState = "running";
      await render();
      expect(
        container.querySelector('[data-slot="shared-laboratory-waiting"]'),
      ).toBeNull();
      expect(
        container.querySelector('[data-slot="physical-laboratory-shell"]'),
      ).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it("gates web device commands, camera actions, and laboratory settings by viewer, operator, manager, and personal access", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("viewer"));
    inventory.access = store.context;
    inventory.scopeId = sharedScopeId(SHARE_ID);
    inventory.selectedProfileId = PROFILE_ID;
    inventory.runtimeState = "running";
    inventory.devices = sampleDevices();
    inventory.hub = {
      origin: "https://hub.liyanlabs.com",
      default_origin: "https://hub.liyanlabs.com",
      customized: false,
      writable: false,
    };
    inventory.laboratory = {
      name: "Bio Lab",
      description: "Shared bench",
      revision: REVISION_ID,
      writable: false,
      members: [],
    };

    const { container, render, cleanup } = mountLaboratoryView();
    try {
      await render();
      const devicesTab = [...container.querySelectorAll('[role="tab"]')].find(
        (tab) => tab.textContent?.includes("devices"),
      ) as HTMLElement | undefined;
      expect(devicesTab).toBeDefined();
      await act(async () => {
        devicesTab?.click();
      });

      const initialCameraRow = [...container.querySelectorAll("button")].find(
        (button) => button.textContent?.includes("cam131"),
      );
      expect(initialCameraRow).toBeDefined();
      await act(async () => {
        initialCameraRow?.click();
      });
      const cameraVideo = container.querySelector('video[aria-label="cam131"]');
      expect(cameraVideo).not.toBeNull();
      expect(cameraVideo?.getAttribute("data-actions")).toBe("");

      const pumpRow = [...container.querySelectorAll("button")].find((button) =>
        button.textContent?.includes("pump-1"),
      );
      expect(pumpRow).toBeDefined();
      await act(async () => {
        pumpRow?.click();
      });
      expect(container.textContent).toContain("12.4");
      expect(container.textContent).not.toContain("dispense");

      await act(async () => {
        store.update(buildSharedSnapshot("operator"));
      });
      expect(container.textContent).toContain("dispense");

      const cameraRow = [...container.querySelectorAll("button")].find(
        (button) => button.textContent?.includes("cam131"),
      );
      await act(async () => {
        cameraRow?.click();
      });
      expect(
        container
          .querySelector('video[aria-label="cam131"]')
          ?.getAttribute("data-actions"),
      ).toBe("snapshot,nudge");

      const settingsTab = [...container.querySelectorAll('[role="tab"]')].find(
        (tab) => tab.textContent?.includes("settings"),
      ) as HTMLElement | undefined;
      await act(async () => {
        settingsTab?.click();
      });
      expect(container.textContent).toContain("readOnly");
      expect(
        container.querySelector('[data-slot="laboratory-hub-settings"]'),
      ).toBeNull();
      expect(container.textContent).not.toContain("disconnect");

      inventory.laboratory = {
        name: "Bio Lab",
        description: "Shared bench",
        revision: REVISION_ID,
        writable: true,
        members: [],
      };
      await act(async () => {
        store.update(buildSharedSnapshot("manager"));
      });
      await render();
      expect(container.textContent).not.toContain("readOnly");
      expect(container.textContent).toContain("save");
      expect(
        container.querySelector('[data-slot="laboratory-hub-settings"]'),
      ).toBeNull();
      expect(container.textContent).not.toContain("disconnect");

      inventory.access = createPersonalClientModuleAccess();
      inventory.scopeId = personalScopeId("camera-installation");
      await render();
      expect(
        container.querySelector('[data-slot="laboratory-hub-settings"]'),
      ).not.toBeNull();
      expect(container.textContent).toContain("disconnect");
    } finally {
      await cleanup();
    }
  });

  it("gates web SimulationHeader and SimulationInspector controls across viewer, operator, manager, and personal modes", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const balanceDevice: OsdlDevice = {
      device_id: "sim:balance",
      device_type: "balance",
      description: "",
      online: true,
      actions: [
        {
          name: "tare",
          description: "Zero scale",
        },
      ],
      last_status: {
        device_id: "sim:balance",
        timestamp: 10,
        properties: {
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          model_state: {
            schema_version: 2,
            model_id: "balance",
            run_id: "run-1",
            revision: 1,
            time_s: 0,
            motion: {},
            values: { mass_g: 12.5 },
          },
        },
      },
    };
    const projectedEntity = projectSimulationDevices([balanceDevice])[0];
    expect(projectedEntity).toBeDefined();
    const runningTarget: SelectedSimulationTarget = {
      kind: "running",
      entity: projectedEntity,
      instrument: null,
    };

    const renderControls = (roles: {
      canOperate: boolean;
      canManage: boolean;
      canConfigureRuntime: boolean;
    }) =>
      act(() =>
        root.render(
          <div>
            <SimulationHeader
              {...createHeaderProps({
                canOperate: roles.canOperate,
                canManage: roles.canManage,
                canConfigureRuntime: roles.canConfigureRuntime,
              })}
            />
            <SimulationInspector
              target={runningTarget}
              lifecycleState="running"
              canOperate={roles.canOperate}
              actionName="tare"
              onSelectAction={vi.fn()}
              available={true}
              disabled={false}
              feedback={{ status: "idle" }}
              onSubmit={vi.fn().mockResolvedValue(true)}
            />
          </div>,
        ),
      );

    try {
      await renderControls({
        canOperate: false,
        canManage: false,
        canConfigureRuntime: false,
      });
      expect(container.textContent).not.toContain("start");
      expect(container.textContent).not.toContain("reset");
      expect(container.textContent).not.toContain("enterLayoutMode");
      expect(container.textContent).not.toContain("connect");
      expect(container.querySelector('[aria-label="createAction"]')).toBeNull();
      expect(container.textContent).not.toContain("action");

      await renderControls({
        canOperate: true,
        canManage: false,
        canConfigureRuntime: false,
      });
      expect(container.textContent).toContain("start");
      expect(container.textContent).toContain("reset");
      expect(container.textContent).toContain("action");
      expect(container.textContent).not.toContain("enterLayoutMode");
      expect(container.textContent).not.toContain("connect");
      expect(container.querySelector('[aria-label="createAction"]')).toBeNull();

      await renderControls({
        canOperate: true,
        canManage: true,
        canConfigureRuntime: false,
      });
      expect(container.textContent).toContain("enterLayoutMode");
      expect(
        container.querySelector('[aria-label="createAction"]'),
      ).not.toBeNull();
      expect(container.textContent).not.toContain("connect");

      await renderControls({
        canOperate: true,
        canManage: true,
        canConfigureRuntime: true,
      });
      expect(container.textContent).toContain("connect");
    } finally {
      await act(() => root.unmount());
      container.remove();
    }
  });
});
