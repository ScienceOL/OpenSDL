import { QueryClient } from "@tanstack/react-query";
import { act } from "react";
import { expect, vi } from "vitest";
import type {
  ClientModuleAccessContext,
  PluginClientFailure,
} from "@liyanlabs/plugin-sdk";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../../shared/__fixtures__/clientModuleContextFixture";
import type {
  HubConfigSnapshot,
  LaboratoryProfile,
  OsdlCamera,
  OsdlDevice,
  OsdlWorkerStatus,
  SavedLaboratoryConnection,
  SceneArchiveListSnapshot,
  SimulationStatus,
} from "../../shared/contract";
import type { RuntimeConfig } from "../../shared/hooks/runtimeSettingsState";

export type LaboratoryTestStatus =
  | "live"
  | "loading"
  | "failed"
  | "stale"
  | "denied";

const EMPTY_SCENES_SNAPSHOT: SceneArchiveListSnapshot = {
  active_scene_id: "",
  running_scene_id: null,
  simulation_state: "stopped",
  scenes: [],
};

function defaultLaboratoryProfile(): LaboratoryProfile {
  return {
    name: "Central Research",
    description: "Chemistry and automation",
    revision: "785b2ac4-19f7-43b7-9b0d-6110c418b41a",
    writable: true,
    members: [
      {
        subject: "6243c787-e8a0-433a-bca9-8fdcee92d699",
        role: "owner",
        online: true,
        username: "lyq44734",
        avatar_url: "https://liyanlabs.local/avatar/lyq44734.png",
      },
    ],
  };
}

export function createLaboratoryTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function defaultCameras(): OsdlCamera[] {
  return [{ id: "cam131", description: "ScienceOL camera" }];
}

function defaultWorkers(): OsdlWorkerStatus[] {
  return [
    {
      id: "gamma",
      available: true,
      os: "ubuntu",
      cpu_percent: 0,
      memory_used_bytes: 2 ** 30,
      memory_total_bytes: 4 * 2 ** 30,
    },
    {
      id: "lab-ctl",
      available: true,
      os: "windows",
      cpu_percent: 12,
      memory_used_bytes: 6 * 2 ** 30,
      memory_total_bytes: 16 * 2 ** 30,
    },
    { id: "scienceol", available: false, os: "macos" },
  ];
}

export const laboratoryInventory = {
  status: "live" as LaboratoryTestStatus,
  inspected: true,
  scopeId: personalScopeId("camera-installation"),
  access: createPersonalClientModuleAccess() as ClientModuleAccessContext,
  runtimeState: "running",
  config: null as RuntimeConfig | null,
  connections: [] as SavedLaboratoryConnection[],
  selectedProfileId: null as string | null,
  hasPhysical: undefined as boolean | undefined,
  addingConnection: false,
  runtimeFailure: undefined as PluginClientFailure | undefined,
  hub: null as HubConfigSnapshot | null,
  simulationStatus: null as SimulationStatus | null,
  laboratory: undefined as LaboratoryProfile | null | undefined,
  devices: [] as OsdlDevice[],
  cameras: defaultCameras(),
  workers: defaultWorkers(),
  playback: vi.fn(),
  playbackRevision: vi.fn(),
  call: vi.fn(),
  refresh: vi.fn(),
  runtimeAction: vi.fn(),
  runtimeRefresh: vi.fn(),
  selectConnection: vi.fn(),
  createProfile: vi.fn(),
  deleteProfile: vi.fn(),
  beginAddConnection: vi.fn(),
  cancelAddConnection: vi.fn(),
  send: vi.fn(),
  useOsdlDevicesCalls: [] as Array<[boolean, boolean, string | undefined]>,
};

function defaultRpcCall(method: string) {
  if (method === "simulation.scenes.list") {
    return Promise.resolve(EMPTY_SCENES_SNAPSHOT);
  }
  return Promise.resolve({});
}

export function resetLaboratoryInventory() {
  laboratoryInventory.status = "live";
  laboratoryInventory.inspected = true;
  laboratoryInventory.scopeId = personalScopeId("camera-installation");
  laboratoryInventory.access = createPersonalClientModuleAccess();
  laboratoryInventory.runtimeState = "running";
  laboratoryInventory.config = null;
  laboratoryInventory.connections = [];
  laboratoryInventory.selectedProfileId = null;
  laboratoryInventory.hasPhysical = undefined;
  laboratoryInventory.addingConnection = false;
  laboratoryInventory.runtimeFailure = undefined;
  laboratoryInventory.hub = null;
  laboratoryInventory.simulationStatus = null;
  laboratoryInventory.laboratory = undefined;
  laboratoryInventory.devices = [];
  laboratoryInventory.cameras = defaultCameras();
  laboratoryInventory.workers = defaultWorkers();
  laboratoryInventory.playback.mockClear();
  laboratoryInventory.playbackRevision.mockClear();
  laboratoryInventory.call.mockReset().mockImplementation(defaultRpcCall);
  laboratoryInventory.refresh.mockClear();
  laboratoryInventory.runtimeAction.mockClear();
  laboratoryInventory.runtimeRefresh.mockReset().mockResolvedValue(undefined);
  laboratoryInventory.selectConnection
    .mockReset()
    .mockResolvedValue("connected");
  laboratoryInventory.createProfile.mockReset();
  laboratoryInventory.deleteProfile.mockReset();
  laboratoryInventory.beginAddConnection.mockReset();
  laboratoryInventory.cancelAddConnection.mockReset();
  laboratoryInventory.send.mockReset();
  laboratoryInventory.useOsdlDevicesCalls = [];
}

resetLaboratoryInventory();

const mockOpenSDLContext = {
  identity: "camera-installation",
  installationId: "camera-installation",
  get scopeId() {
    return laboratoryInventory.scopeId;
  },
  get access() {
    return laboratoryInventory.access;
  },
  ...createTestToolAdapter((operation, args, options) =>
    laboratoryInventory.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

export async function clickLabel(root: ParentNode, label: string) {
  const button = [...root.querySelectorAll("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === label ||
      candidate.textContent?.trim() === label,
  );
  expect(button, `button "${label}"`).toBeDefined();
  await act(async () => {
    button!.click();
  });
}

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; name?: string }) =>
      options?.name
        ? `${options.name} Laboratory`
        : (options?.defaultValue ?? key.split(".").at(-1) ?? key),
    i18n: { resolvedLanguage: "en" },
  }),
}));

vi.mock("../../shared/runtime", () => ({
  useLaboratoryAuthorityDenied: () => false,
  useOpenSDL: () => mockOpenSDLContext,
  refreshDevices: vi.fn(),
  simulationAddress: {},
}));

vi.mock("../../shared/hooks/useRuntimeSettings", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../shared/hooks/useRuntimeSettings")
  >()),
  useRuntimeSettings: () => {
    const selectedConnection = laboratoryInventory.selectedProfileId
      ? (laboratoryInventory.connections.find(
          (item) => item.id === laboratoryInventory.selectedProfileId,
        ) ?? null)
      : null;
    const resolvedHasPhysical =
      laboratoryInventory.hasPhysical ??
      selectedConnection?.has_physical ??
      true;
    const resolvedLaboratory: LaboratoryProfile | null =
      laboratoryInventory.laboratory !== undefined
        ? laboratoryInventory.laboratory
        : selectedConnection
          ? {
              name: selectedConnection.name ?? "Central Research",
              description: selectedConnection.description ?? "",
              icon: selectedConnection.icon ?? undefined,
              revision: "785b2ac4-19f7-43b7-9b0d-6110c418b41a",
              writable: true,
              members: selectedConnection.has_physical
                ? (defaultLaboratoryProfile().members ?? [])
                : [],
            }
          : defaultLaboratoryProfile();
    const remote = selectedConnection
      ? selectedConnection.connection.mode === "remote"
      : true;
    return {
      inspected: laboratoryInventory.inspected,
      config: laboratoryInventory.config,
      hub: laboratoryInventory.hub,
      hubBusy: false,
      hubFailure: undefined,
      hubError: "",
      hubActionState: "idle" as const,
      updateHubOrigin: vi.fn(),
      connections: laboratoryInventory.connections,
      selectedProfileId: laboratoryInventory.selectedProfileId,
      selectedConnection,
      addingConnection: laboratoryInventory.addingConnection,
      state: laboratoryInventory.runtimeState,
      remote,
      busy: false,
      inspectionStale: false,
      runtimeFailure: laboratoryInventory.runtimeFailure,
      actionFailure: undefined,
      failure: laboratoryInventory.runtimeFailure,
      error: laboratoryInventory.runtimeFailure?.message ?? "",
      capabilities: {
        has_physical: resolvedHasPhysical,
        has_simulation: true,
      },
      hasPhysical: resolvedHasPhysical,
      hasSimulation: true,
      simulationStatus: laboratoryInventory.simulationStatus,
      laboratory: resolvedLaboratory,
      actionState: () => "idle" as const,
      act: laboratoryInventory.runtimeAction,
      refresh: laboratoryInventory.runtimeRefresh,
      selectConnection: laboratoryInventory.selectConnection,
      createProfile: laboratoryInventory.createProfile,
      deleteProfile: laboratoryInventory.deleteProfile,
      beginAddConnection: laboratoryInventory.beginAddConnection,
      cancelAddConnection: laboratoryInventory.cancelAddConnection,
    };
  },
}));

vi.mock("../../shared/hooks/queries/useOsdlDevicesQuery", () => ({
  useOsdlDevices: (simulation = false, stopped = false, profileId?: string) => {
    laboratoryInventory.useOsdlDevicesCalls.push([
      simulation,
      stopped,
      profileId,
    ]);
    if (stopped) {
      return {
        isSuccess: false,
        isPending: false,
        isError: false,
        accessDenied: false,
        refetch: laboratoryInventory.refresh,
        data: { devices: [], cameras: [], workers: [] },
      };
    }
    return {
      isSuccess: laboratoryInventory.status === "live",
      isPending: laboratoryInventory.status === "loading",
      isError: ["failed", "stale", "denied"].includes(
        laboratoryInventory.status,
      ),
      accessDenied: laboratoryInventory.status === "denied",
      refetch: laboratoryInventory.refresh,
      data: ["live", "stale", "denied"].includes(laboratoryInventory.status)
        ? {
            devices: laboratoryInventory.devices,
            cameras: laboratoryInventory.cameras,
            workers: laboratoryInventory.workers,
          }
        : undefined,
    };
  },
  useSendOsdlCommand: () => ({
    isPending: false,
    mutateAsync: laboratoryInventory.send,
  }),
}));

vi.mock("../RuntimeSettings", () => ({
  RuntimeSettingsForm: () => null,
  HubSettingsCard: () => null,
}));

vi.mock("../useCameraPlayback", () => ({
  useCameraPlayback: (sourceId: string, revision: number) => {
    laboratoryInventory.playback(sourceId);
    laboratoryInventory.playbackRevision(sourceId, revision);
    return {
      video: { current: null },
      status: "live",
      error: "",
      metrics: { fps: null, latencyMs: null },
    };
  },
}));

vi.mock("../CameraTile", async () => {
  const React = await import("react");
  return {
    CameraTile: ({
      camera,
      actions = [],
    }: {
      camera: OsdlCamera;
      actions?: string[];
    }) =>
      React.createElement("video", {
        "aria-label": camera.id,
        "data-actions": actions.join(","),
      }),
  };
});
