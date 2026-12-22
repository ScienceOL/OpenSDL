import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, vi } from "vitest";
import type {
  HubConfigSnapshot,
  OsdlDevice,
  SceneArchiveSummary,
  SimulationStatus,
} from "../../../shared/contract";
import { studio516Room } from "../../../shared/core/environmentAsset";
import type { LiveTwinSceneEntity } from "../../../shared/core/liveLabSimulation";
import { projectSimulationDevices } from "../../../shared/core/simulationWorld";
import { ViewActiveProvider } from "../../../shared/core/viewActive";
import { createTestClientModuleHarness } from "../../../shared/__fixtures__/clientModuleContextFixture";
import { OpenSDLProvider } from "../../../shared/runtime";
import type {
  SceneInstrument,
  SimulationEnvironment,
  SimulationRuntimeStatus,
} from "../../../shared/hooks/useSimulationEnvironment";
import en from "../../../shared/locales/en.json";
import type { HubAssetVersion } from "../../../shared/types/hub";
import { SimulationTab } from "../../SimulationTab";
import type { SimulationEnvironmentBuilderProps } from "../SimulationEnvironmentBuilder";
import type { SimulationSceneProps } from "../SimulationScene";

export const HEATER_MANIFEST = "sha256:" + "a".repeat(64);
export const HEATER_DIGEST = "sha256:" + "b".repeat(64);
export const STIRRER_MANIFEST = "sha256:" + "d".repeat(64);
export const STIRRER_DIGEST = "sha256:" + "e".repeat(64);

export const primaryScene: SceneArchiveSummary = {
  id: "scene-primary",
  name: "Lab 516",
  description: "Primary layout",
  room: studio516Room.ref,
  revision: 3,
  instrument_count: 1,
  created_at_unix: 1700000000,
  updated_at_unix: 1700000000,
};

export const secondaryScene: SceneArchiveSummary = {
  id: "scene-secondary",
  name: "PCR Sandbox",
  description: "Secondary layout",
  room: studio516Room.ref,
  revision: 2,
  instrument_count: 1,
  created_at_unix: 1700000010,
  updated_at_unix: 1700000010,
};

export const defaultHub: HubConfigSnapshot = {
  origin: "https://hub.test.liyanlabs.com",
  default_origin: "https://hub.liyanlabs.com",
  customized: true,
  writable: true,
};

export function makeStatus(
  state: SimulationStatus["state"],
  overrides: Partial<SimulationStatus> = {},
): SimulationStatus {
  return {
    state,
    active_scene_id: overrides.active_scene_id ?? primaryScene.id,
    running_scene_id:
      overrides.running_scene_id !== undefined
        ? overrides.running_scene_id
        : state === "running"
          ? primaryScene.id
          : null,
    scene_revision: overrides.scene_revision ?? 3,
    device_count: overrides.device_count ?? 1,
    error_message: overrides.error_message ?? "",
    last_error: overrides.last_error ?? null,
  };
}

export const runningDevice: OsdlDevice = {
  device_id: "sim:lab:heater",
  device_type: "simulation.heater",
  description: "Heater",
  online: true,
  actions: [],
  last_status: {
    device_id: "sim:lab:heater",
    timestamp: 1,
    properties: { position: [0, 0, 0], rotation: [0, 0, 0] },
  },
};

export const savedHeater: SceneInstrument = {
  id: "heater",
  asset: "hub.liyanlabs.com/lab/heater@" + HEATER_MANIFEST,
  version: "1.0.0",
  position: [0.5, 0.86, -0.36],
  rotation: [0, 0, 0],
  parent: null,
};

export const hubStirrerAsset: HubAssetVersion = {
  namespace: "lab",
  name: "stirrer",
  display_name: "Magnetic Stirrer",
  version: "1.2.0",
  manifest_digest: STIRRER_MANIFEST,
  type: "instrument",
  source_format: "gltf",
  description: "Bench stirrer",
  tags: ["stirrer"],
  capabilities: ["simulation"],
  license_spdx: "MIT",
  preview: {
    digest: STIRRER_DIGEST,
    url: "https://hub.test.liyanlabs.com/previews/stirrer.glb",
    media_type: "model/gltf-binary",
    size: 1024,
  },
  thumbnail: {
    digest: STIRRER_DIGEST,
    url: "https://hub.test.liyanlabs.com/previews/stirrer.png",
    media_type: "image/png",
    size: 512,
  },
  pull_reference: "hub.test.liyanlabs.com/lab/stirrer@" + STIRRER_MANIFEST,
};

function createBaseState() {
  return {
    scene: null as SimulationSceneProps | null,
    builderProps: null as SimulationEnvironmentBuilderProps | null,
    worldCalls: [] as Array<{ enabled: boolean; stopped: boolean }>,
    hasPhysical: true,
    activeScene: null as SceneArchiveSummary | null,
    scenes: [] as SceneArchiveSummary[],
    runningSceneId: null as string | null,
    runtimeState: "running" as SimulationRuntimeStatus["state"],
    mutationError: null as unknown,
    scenesError: null as unknown,
    inventory: undefined as OsdlDevice[] | undefined,
    selected: undefined as string | undefined,
    revision: 3,
    online: true,
    empty: false,
    saved: [] as SceneInstrument[],
    previews: {} as Record<string, string>,
    liveTwins: [] as LiveTwinSceneEntity[],
    showLiveLabTwins: true,
  };
}

export const fixture = {
  baseState: createBaseState,
  modelCatalog: vi.fn(() => ({
    data: { items: [] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })),
  select: vi.fn(),
  dispatch: vi.fn(),
  saveScene:
    vi.fn<
      (nextScene: SimulationEnvironment) => Promise<SimulationRuntimeStatus>
    >(),
  startSimulation: vi.fn<() => Promise<SimulationRuntimeStatus>>(),
  stopSimulation: vi.fn<() => Promise<SimulationRuntimeStatus>>(),
  resetSimulation: vi.fn<() => Promise<SimulationRuntimeStatus>>(),
  switchAndStartSimulation: vi.fn<() => Promise<SimulationRuntimeStatus>>(),
  readCachedScene:
    vi.fn<(sceneId?: string | null) => SimulationEnvironment | undefined>(),
  selectScene: vi.fn<(sceneId: string) => Promise<unknown>>(),
  createScene: vi.fn<(input: unknown) => Promise<unknown>>(),
  updateScene: vi.fn<(input: unknown) => Promise<unknown>>(),
  deleteScene: vi.fn<(sceneId: string) => Promise<unknown>>(),
  moveTwin: vi.fn(),
  importLiveLabToHubScene: vi.fn(),
  refetchEnvironment: vi.fn(),
  refetchScenes: vi.fn(),
  ...createBaseState(),
};

const idleQuery = () => ({
  isSuccess: true,
  isPending: false,
  isLoading: false,
  isFetching: false,
  isError: false,
  refetch: vi.fn(),
});

vi.mock("../../../shared/hooks/usePlacementCatalog", () => ({
  useEnvironmentChoices: () => ({ rooms: [] }),
}));

vi.mock("../../../shared/hooks/useScenes", () => ({
  useScenes: () => ({
    query: {
      ...idleQuery(),
      isSuccess: !fixture.scenesError,
      isError: Boolean(fixture.scenesError),
      error: fixture.scenesError,
      refetch: fixture.refetchScenes,
    },
    scenes: fixture.scenes,
    activeSceneId: fixture.activeScene?.id ?? null,
    activeScene: fixture.activeScene,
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

vi.mock(
  "../../../shared/hooks/useSimulationEnvironment",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../shared/hooks/useSimulationEnvironment")
    >()),
    useSimulationEnvironment: () => ({
      room: {
        data: studio516Room,
        isError: false,
      },
      status: {
        data: {
          state: fixture.runtimeState,
          active_scene_id: fixture.activeScene?.id ?? primaryScene.id,
          running_scene_id: fixture.runningSceneId,
          scene_revision: fixture.revision,
          device_count: fixture.saved.length,
          error_message: "",
          last_error: null,
        },
        ...idleQuery(),
      },
      environment: {
        data: {
          scene_id: fixture.activeScene?.id ?? primaryScene.id,
          name: fixture.activeScene?.name ?? "Lab",
          revision: fixture.revision,
          room: studio516Room.ref,
          instruments: fixture.saved,
        },
        ...idleQuery(),
        refetch: fixture.refetchEnvironment,
      },
      previews: fixture.previews,
      saveScene: fixture.saveScene,
      startSimulation: fixture.startSimulation,
      stopSimulation: fixture.stopSimulation,
      resetSimulation: fixture.resetSimulation,
      switchAndStartSimulation: fixture.switchAndStartSimulation,
      readCachedScene: fixture.readCachedScene,
      mutation: {
        error: fixture.mutationError,
        isPending: false,
        isSuccess: false,
        variables: undefined,
        reset: vi.fn(() => {
          fixture.mutationError = null;
        }),
        mutate: vi.fn(),
        mutateAsync: vi.fn(),
      },
    }),
  }),
);

vi.mock("../../../shared/hooks/useLiveLabTwins", () => ({
  useLiveLabTwins: () => ({
    laboratoryState: "running",
    laboratoryRunning: true,
    runtimeInspectLoaded: true,
    savedConnection: null,
    connectingLaboratory: false,
    connectLaboratoryError: false,
    connectLaboratory: vi.fn(async () => true),
    liveDevices: [],
    devicesQuery: idleQuery(),
    twins: fixture.liveTwins,
    showLiveLabTwins: fixture.showLiveLabTwins,
    setShowLiveLabTwins: (next: boolean) => {
      fixture.showLiveLabTwins = next;
    },
    hasPoseOverrides: false,
    moveTwin: fixture.moveTwin,
    rotateTwin: vi.fn(),
    setTwinPose: vi.fn(),
    resetTwinLayout: vi.fn(),
    importLiveLabToHubScene: fixture.importLiveLabToHubScene,
  }),
}));

vi.mock("../../../shared/service/hubService", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../shared/service/hubService")>();
  return { ...actual, useHubOrigin: () => "https://hub.test.liyanlabs.com" };
});

vi.mock("../../../shared/hooks/useSimulationWorld", () => ({
  useSimulationWorld: (enabled = true, stopped = false) => {
    fixture.worldCalls.push({ enabled, stopped });
    const devices =
      stopped || fixture.empty ? [] : (fixture.inventory ?? [runningDevice]);
    const entities = projectSimulationDevices(devices);
    return {
      installationId: "installation",
      available: fixture.online,
      devicesQuery: {
        ...idleQuery(),
        isSuccess: fixture.online,
        isError: !fixture.online,
      },
      devices,
      entities,
      selectedEntity:
        entities.find((item) => item.id === fixture.selected) ?? null,
      selectDevice: fixture.select,
      selectedActionName: "",
      selectAction: vi.fn(),
      dispatchAction: fixture.dispatch,
      command: { isPending: false },
      feedback: { status: "idle" },
    };
  },
}));

vi.mock("../../../shared/hooks/queries/useHubQueries", () => ({
  useHubAssets: (...args: unknown[]) =>
    fixture.modelCatalog(...(args as [])),
}));

vi.mock("../SimulationEnvironmentBuilder", () => ({
  SimulationEnvironmentBuilder: (props: SimulationEnvironmentBuilderProps) => {
    fixture.builderProps = props;
    return <div data-hub>Hub</div>;
  },
}));

vi.mock("../SimulationScene", () => ({
  SimulationScene: (props: SimulationSceneProps) => {
    fixture.scene = props;
    return <div data-scene />;
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "en", resolvedLanguage: "en" },
    t: (
      key: string,
      variables?: { deviceCenter?: string; skipped?: string; name?: string },
    ) => {
      if (key === "capsule.simulation.emptyHint") {
        return en.capsule.simulation.emptyHint.replace(
          "{{deviceCenter}}",
          variables?.deviceCenter ?? "",
        );
      }
      const suffix = variables?.skipped ?? variables?.name;
      return suffix ? `${key}:${suffix}` : key;
    },
  }),
}));

let root: ReturnType<typeof createRoot> | undefined;
const personalTestContext = createTestClientModuleHarness({
  installationId: "11111111-1111-4111-8111-111111111111",
  identity: "simulation-tab-test",
}).context;

export function resetFixture() {
  vi.clearAllMocks();
  Object.assign(fixture, fixture.baseState(), {
    hasPhysical: true,
    activeScene: primaryScene,
    scenes: [primaryScene, secondaryScene],
  });
  fixture.saveScene
    .mockReset()
    .mockResolvedValue(makeStatus("stopped", { scene_revision: 4 }));
  fixture.startSimulation
    .mockReset()
    .mockResolvedValue(makeStatus("running"));
  fixture.switchAndStartSimulation
    .mockReset()
    .mockResolvedValue(makeStatus("running"));
  fixture.stopSimulation
    .mockReset()
    .mockResolvedValue(makeStatus("stopped"));
  fixture.resetSimulation
    .mockReset()
    .mockResolvedValue(makeStatus("stopped"));
  fixture.readCachedScene.mockReset().mockReturnValue(undefined);
  fixture.selectScene.mockReset().mockResolvedValue({});
  fixture.createScene.mockReset().mockResolvedValue({});
  fixture.updateScene.mockReset().mockResolvedValue({});
  fixture.deleteScene.mockReset().mockResolvedValue({});
  fixture.importLiveLabToHubScene.mockReset();
  fixture.refetchEnvironment.mockReset().mockResolvedValue({ data: undefined });
  fixture.refetchScenes.mockReset().mockResolvedValue({ data: undefined });
}

resetFixture();

afterEach(async () => {
  await unmountTab();
  resetFixture();
});

export async function unmountTab() {
  await act(() => root?.unmount());
  root = undefined;
}

export async function mount(
  props?: Partial<React.ComponentProps<typeof SimulationTab>>,
) {
  const container = document.createElement("div");
  root = createRoot(container);
  const hasPhysical = props?.hasPhysical ?? fixture.hasPhysical;
  const profileId = props?.profileId ?? "profile-1";
  const hub = props && "hub" in props ? props.hub : defaultHub;
  await act(() =>
    root!.render(
      <OpenSDLProvider context={personalTestContext}>
        <SimulationTab
          hasPhysical={hasPhysical}
          profileId={profileId}
          hub={hub}
        />
      </OpenSDLProvider>,
    ),
  );
  return container;
}

export async function rerenderTab(hasPhysical = fixture.hasPhysical) {
  await act(() =>
    root!.render(
      <OpenSDLProvider context={personalTestContext}>
        <SimulationTab
          hasPhysical={hasPhysical}
          profileId="profile-1"
          hub={defaultHub}
        />
      </OpenSDLProvider>,
    ),
  );
}

export function createViewActiveRenderer() {
  root = createRoot(document.createElement("div"));
  return (active: boolean) =>
    act(() =>
      root!.render(
        <OpenSDLProvider context={personalTestContext}>
          <ViewActiveProvider visible={true} active={active}>
            <SimulationTab hasPhysical={fixture.hasPhysical} hub={defaultHub} />
          </ViewActiveProvider>
        </OpenSDLProvider>,
      ),
    );
}

export function setRunningPhysical() {
  fixture.hasPhysical = true;
  fixture.activeScene = primaryScene;
  fixture.runtimeState = "running";
  fixture.runningSceneId = primaryScene.id;
}

export function setStoppedWithHeater(withPreview = false) {
  fixture.runtimeState = "stopped";
  fixture.empty = true;
  fixture.saved = [savedHeater];
  if (withPreview) {
    fixture.previews = { [HEATER_MANIFEST]: HEATER_DIGEST };
  }
}

export function mockStopToStopped() {
  fixture.stopSimulation.mockImplementationOnce(async () => {
    fixture.runtimeState = "stopped";
    fixture.runningSceneId = null;
    return makeStatus("stopped");
  });
}

export function findButton(container: HTMLElement, text: string) {
  return Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(text),
  );
}

export function lifecycleOf(container: HTMLElement) {
  return container
    .querySelector('[data-testid="simulation-tab"]')
    ?.getAttribute("data-lifecycle-state");
}

export function hasTestId(container: HTMLElement, testId: string) {
  return container.querySelector(`[data-testid="${testId}"]`) !== null;
}

export function alertDialogOf(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[role="alertdialog"]');
}

export function expectReadOnlyInspector(
  container: HTMLElement,
  hintKey: string,
) {
  expect(container.textContent).toContain(hintKey);
  expect(
    container.querySelector(
      'input[aria-label="capsule.simulation.transform.positionX"]',
    ),
  ).toBeNull();
  expect(findButton(container, "+90°")).toBeUndefined();
  expect(container.textContent).not.toContain(
    "capsule.simulation.modelSettings",
  );
}

export async function clickButton(container: HTMLElement, text: string) {
  await act(async () => {
    findButton(container, text)!.click();
    await Promise.resolve();
  });
}

export async function confirmAlertDialog(
  container: HTMLElement,
  buttonText: string,
  expectedTitle?: string,
) {
  const dialog = alertDialogOf(container);
  expect(dialog).not.toBeNull();
  if (expectedTitle) {
    expect(dialog?.textContent).toContain(expectedTitle);
  }
  await clickButton(dialog!, buttonText);
}

export async function dispatchDocKey(
  key: string,
  init: KeyboardEventInit = {},
) {
  await act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key, ...init }));
  });
}

export async function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  await act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
