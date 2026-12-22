import "./simulationTestSupport";
import React, { forwardRef, type ComponentProps } from "react";
import { vi } from "vitest";
import type {
  HubConfigSnapshot,
  SceneArchiveSummary,
} from "../../shared/contract";
import { defaultRoom } from "../../shared/core/environmentAsset";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import { createTestClientModuleHarness } from "../../shared/__fixtures__/clientModuleContextFixture";
import { OpenSDLProvider } from "../../shared/runtime";
import { SimulationTab as RawSimulationTab } from "../SimulationTab";

export const savedInstrument = {
  id: "balance-1",
  asset: "official/balance-a",
  version: "1.0.0",
  position: [0, 0, 0] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  parent: null,
};

export const primaryScene: SceneArchiveSummary = {
  id: "scene-native-a",
  name: "Native Scene A",
  description: "Primary scene",
  room: defaultRoom.ref,
  revision: 1,
  instrument_count: 1,
  created_at_unix: 1700000000,
  updated_at_unix: 1700000000,
};

export const secondaryScene: SceneArchiveSummary = {
  id: "scene-native-b",
  name: "Native Scene B",
  description: "Backup scene",
  room: defaultRoom.ref,
  revision: 2,
  instrument_count: 1,
  created_at_unix: 1700000010,
  updated_at_unix: 1700000010,
};

export const defaultHub: HubConfigSnapshot = {
  origin: "https://hub.liyanlabs.com",
  default_origin: "https://hub.liyanlabs.com",
  customized: false,
  writable: true,
};

export const fixture = {
  modelCatalog: vi.fn(() => ({
    assets: [],
    worldAssets: [],
    activeQuery: { isLoading: false, isError: false, refetch: vi.fn() },
  })),
  scene: null as Record<string, unknown> | null,
  worldCalls: [] as Array<{ enabled: boolean; stopped: boolean }>,
  environmentSceneIds: [] as Array<string | null>,
  available: true,
  roomData: undefined as unknown,
  instruments: [] as (typeof savedInstrument)[],
  runtimeState: "stopped" as string,
  activeSceneId: "scene-native-a" as string | null,
  runningSceneId: null as string | null,
  scenes: [] as SceneArchiveSummary[],
  scenesError: false,
  selectScene: vi.fn<(sceneId: string) => Promise<unknown>>(),
  createScene: vi.fn<(input: unknown) => Promise<unknown>>(),
  updateScene: vi.fn<(input: unknown) => Promise<unknown>>(),
  deleteScene: vi.fn<(sceneId: string) => Promise<unknown>>(),
  mutate: vi.fn(),
  saveScene: vi.fn(),
  startSimulation: vi.fn(),
  stopSimulation: vi.fn(),
  resetSimulation: vi.fn(),
  switchAndStartSimulation: vi.fn(),
  readCachedScene: vi.fn(),
  worldEntities: [] as unknown[],
  selectedWorldEntity: null as unknown,
  selectWorldDevice: vi.fn(),
  liveTwins: [] as LiveTwinSceneEntity[],
  showLiveLabTwins: true,
  setShowLiveLabTwins: vi.fn(),
  laboratoryRunning: true,
  savedConnection: null as { id: string; mode: string } | null,
  connectingLaboratory: false,
  connectLaboratoryError: false,
  connectLaboratory: vi.fn(),
  liveDevicesError: false,
  refetchLiveDevices: vi.fn(),
};

vi.mock("react-native-webview", () => ({ WebView: forwardRef(() => null) }));
vi.mock("../../shared/hooks/usePlacementCatalog", () => ({
  useEnvironmentChoices: () => ({ rooms: [] }),
}));
vi.mock("../../shared/hooks/useScenes", () => ({
  useScenes: () => ({
    query: {
      isPending: false,
      isError: fixture.scenesError,
      isFetching: false,
      refetch: vi.fn(),
    },
    scenes: fixture.scenes,
    activeSceneId: fixture.activeSceneId,
    activeScene:
      fixture.scenes.find((item) => item.id === fixture.activeSceneId) ?? null,
    runningSceneId: fixture.runningSceneId,
    runningScene:
      fixture.scenes.find((item) => item.id === fixture.runningSceneId) ?? null,
    simulationState: fixture.runtimeState,
    busy: false,
    selectScene: fixture.selectScene,
    createScene: fixture.createScene,
    updateScene: fixture.updateScene,
    deleteScene: fixture.deleteScene,
  }),
}));
vi.mock("../../shared/hooks/useSimulationWorld", () => ({
  useSimulationWorld: (enabled = true, stopped = false) => {
    fixture.worldCalls.push({ enabled, stopped });
    return {
      runners: [
        {
          id: "installation",
          name: "OpenSDL",
          is_online: fixture.available,
          is_active: true,
        },
      ],
      installationId: "installation",
      available: fixture.available,
      selectedRunner: { id: "installation" },
      devicesQuery: {
        isSuccess: fixture.available,
        isError: !fixture.available,
        isFetching: false,
        refetch: vi.fn(),
      },
      devices: [],
      entities: fixture.worldEntities,
      selectedEntity: fixture.selectedWorldEntity,
      selectRunner: vi.fn(),
      selectDevice: fixture.selectWorldDevice,
      command: { isPending: false },
      feedback: { status: "idle" },
    };
  },
}));
vi.mock("../../shared/hooks/useLiveLabTwins", () => ({
  useLiveLabTwins: () => ({
    laboratoryState: fixture.laboratoryRunning ? "running" : "stopped",
    laboratoryRunning: fixture.laboratoryRunning,
    runtimeInspectLoaded: true,
    savedConnection: fixture.savedConnection,
    connectingLaboratory: fixture.connectingLaboratory,
    connectLaboratoryError: fixture.connectLaboratoryError,
    connectLaboratory: fixture.connectLaboratory,
    liveDevices: [],
    devicesQuery: {
      isSuccess: !fixture.liveDevicesError,
      isPending: false,
      isLoading: false,
      isFetching: false,
      isError: fixture.liveDevicesError,
      refetch: fixture.refetchLiveDevices,
    },
    twins: fixture.liveTwins,
    showLiveLabTwins: fixture.showLiveLabTwins,
    setShowLiveLabTwins: fixture.setShowLiveLabTwins,
    hasPoseOverrides: false,
    moveTwin: vi.fn(),
    rotateTwin: vi.fn(),
    setTwinPose: vi.fn(),
    resetTwinLayout: vi.fn(),
    importLiveLabToHubScene: vi.fn(),
  }),
}));
vi.mock("../../shared/hooks/useSimulationHubAssets", () => ({
  useSimulationHubAssets: fixture.modelCatalog,
}));
vi.mock("../../shared/hooks/useSimulationEnvironment", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../shared/hooks/useSimulationEnvironment")
    >();
  return {
    ...actual,
    useSimulationEnvironment: (sceneId: string | null = null) => {
      fixture.environmentSceneIds.push(sceneId);
      return {
        room: { data: fixture.roomData, isError: false },
        environment: {
          data: {
            scene_id: sceneId ?? fixture.activeSceneId ?? "scene-native-a",
            revision: 1,
            name: "Lab",
            room: defaultRoom.ref,
            instruments: fixture.instruments,
          },
          isPending: false,
          isFetching: false,
          isError: false,
          isSuccess: true,
          refetch: vi.fn().mockResolvedValue({ data: undefined }),
        },
        previews: {},
        status: {
          data: {
            state: fixture.runtimeState,
            active_scene_id:
              sceneId ?? fixture.activeSceneId ?? "scene-native-a",
            running_scene_id: fixture.runningSceneId,
            scene_revision: 1,
            device_count: fixture.instruments.length,
            error_message: "",
            last_error: null,
          },
          isPending: false,
          isError: false,
          refetch: vi.fn(),
        },
        mutation: {
          reset: vi.fn(),
          mutate: fixture.mutate,
          isPending: false,
          isSuccess: false,
          isError: false,
          error: null,
          variables: undefined,
        },
        saveScene: fixture.saveScene,
        startSimulation: fixture.startSimulation,
        stopSimulation: fixture.stopSimulation,
        resetSimulation: fixture.resetSimulation,
        switchAndStartSimulation: fixture.switchAndStartSimulation,
        readCachedScene: fixture.readCachedScene,
      };
    },
  };
});
vi.mock("../SimulationEnvironmentBuilder", () => ({
  SimulationEnvironmentBuilder: () => <span>Hub</span>,
}));
vi.mock("../SimulationSceneView", () => ({
  SimulationSceneView: (props: Record<string, unknown>) => {
    fixture.scene = props;
    return <div data-scene />;
  },
}));
vi.mock("../SimulationHubModels", () => ({
  SimulationHubModels: ({ instrument }: { instrument: { id: string } }) => (
    <div data-hub-models={instrument.id} />
  ),
}));

const personalOpenSDLContext = createTestClientModuleHarness({
  installationId: "11111111-1111-4111-8111-111111111111",
  identity: "native-simulation-tab-test",
  fileMediaType: "application/octet-stream",
}).context;

export function SimulationTab(props: ComponentProps<typeof RawSimulationTab>) {
  return (
    <OpenSDLProvider context={personalOpenSDLContext}>
      <RawSimulationTab {...props} />
    </OpenSDLProvider>
  );
}

export function resetFixture() {
  fixture.available = true;
  fixture.roomData = defaultRoom;
  fixture.instruments = [];
  fixture.runtimeState = "stopped";
  fixture.activeSceneId = primaryScene.id;
  fixture.runningSceneId = null;
  fixture.scenes = [primaryScene, secondaryScene];
  fixture.scenesError = false;
  fixture.worldCalls = [];
  fixture.environmentSceneIds = [];
  fixture.worldEntities = [];
  fixture.selectedWorldEntity = null;
  fixture.selectWorldDevice.mockReset();
  fixture.liveTwins = [];
  fixture.showLiveLabTwins = true;
  fixture.setShowLiveLabTwins.mockReset();
  fixture.laboratoryRunning = true;
  fixture.savedConnection = null;
  fixture.connectingLaboratory = false;
  fixture.connectLaboratoryError = false;
  fixture.connectLaboratory.mockReset();
  fixture.liveDevicesError = false;
  fixture.refetchLiveDevices.mockReset();
  fixture.selectScene.mockReset().mockResolvedValue({});
  fixture.createScene.mockReset().mockResolvedValue({});
  fixture.updateScene.mockReset().mockResolvedValue({});
  fixture.deleteScene.mockReset().mockResolvedValue({});
  fixture.mutate.mockReset();
  fixture.readCachedScene.mockReset().mockReturnValue(undefined);
  fixture.saveScene
    .mockReset()
    .mockResolvedValue({ state: "stopped", last_error: null });
  fixture.startSimulation
    .mockReset()
    .mockResolvedValue({ state: "running", last_error: null });
  fixture.stopSimulation
    .mockReset()
    .mockResolvedValue({ state: "stopped", last_error: null });
  fixture.resetSimulation
    .mockReset()
    .mockResolvedValue({ state: "stopped", last_error: null });
  fixture.switchAndStartSimulation
    .mockReset()
    .mockResolvedValue({ state: "running", last_error: null });
}

resetFixture();

export function findButton(container: ParentNode, text: string) {
  return Array.from(container.querySelectorAll("button")).find(
    (element) => element.textContent === text,
  );
}

export function setControlValue(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}
