// @vitest-environment jsdom
import {
  SimulationTab,
  defaultHub,
  findButton,
  fixture,
  primaryScene,
  resetFixture,
  savedInstrument,
  secondaryScene,
  setControlValue,
} from "./__tests__/nativeSimulationTabHarness";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { BackHandler, Platform } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { buildLiveLabTwinEntities } from "../shared/core/liveLabSimulation";
import {
  defaultRoom,
  starterRoom,
  studio516Room,
} from "../shared/core/environmentAsset";

let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  resetFixture();
});

it("renders read-only stopped preview, enters Layout Mode to open Hub Builder, and uses savedBadge in device list", async () => {
  fixture.roomData = starterRoom;
  fixture.instruments = [savedInstrument];
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
    ),
  );
  expect(fixture.modelCatalog).not.toHaveBeenCalled();
  const scene = container.querySelector("[data-scene]");
  expect(scene).not.toBeNull();
  expect(fixture.scene?.placementRevision).toBeUndefined();

  await act(() =>
    findButton(container, "capsule.simulation.deviceList")!.click(),
  );
  expect(container.textContent).toContain("capsule.simulation.savedBadge");
  expect(container.textContent).not.toContain(
    "capsule.simulation.savedInstrument",
  );
  await act(() =>
    findButton(container, "capsule.simulation.deviceList")!.click(),
  );

  await act(() =>
    findButton(
      container,
      "capsule.simulation.lifecycle.enterLayoutMode",
    )!.click(),
  );
  expect(fixture.scene?.placementRevision).toBe(1);
  await act(() =>
    findButton(container, "capsule.simulation.builder.title")!.click(),
  );
  expect(
    container.querySelector('[data-testid="simulation-hub"]'),
  ).not.toBeNull();
  expect(container.querySelector("[data-scene]")).toBe(scene);
  const backdrop = container.querySelector<HTMLButtonElement>(
    '[data-testid="simulation-backdrop"]',
  )!;
  await act(() => backdrop.click());
  expect(container.querySelector('[data-testid="simulation-hub"]')).toBeNull();
  expect(container.querySelector("[data-scene]")).toBe(scene);
  expect(fixture.scene).toMatchObject({
    available: true,
    view: "overview",
    showGrid: false,
  });
});

it("keeps device-unavailable feedback visible without starting another device", async () => {
  fixture.available = false;
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
    ),
  );
  expect(fixture.scene?.available).toBe(false);
  expect(container.textContent).toContain("capsule.simulation.loadFailed");
});

it("edits layout locally with zero RPCs until Save Layout and confirms Discard on dirty edits", async () => {
  fixture.roomData = defaultRoom;
  fixture.instruments = [savedInstrument];
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
    ),
  );
  expect(fixture.scene?.room).toEqual(defaultRoom);
  expect(fixture.scene?.placementRevision).toBeUndefined();

  await act(() =>
    findButton(
      container,
      "capsule.simulation.lifecycle.enterLayoutMode",
    )!.click(),
  );
  expect(fixture.scene?.placementRevision).toBe(1);
  const onSelect = fixture.scene?.onSelect as (id: string) => void;
  const onMove = fixture.scene?.onMove as (
    id: string,
    position: [number, number, number],
  ) => void;
  await act(() => onSelect("balance-1"));
  expect(fixture.scene?.selectedId).toBe("balance-1");
  expect(
    container.querySelector('[data-hub-models="balance-1"]'),
  ).not.toBeNull();
  const rotateButton = findButton(container, "capsule.simulation.rotate");
  expect(rotateButton).not.toBeUndefined();
  expect(rotateButton?.disabled).toBe(false);
  await act(() => rotateButton!.click());
  await act(() => onMove("balance-1", [0.6, 0.86, -0.3]));
  expect(fixture.saveScene).not.toHaveBeenCalled();

  await act(() =>
    findButton(
      container,
      "capsule.simulation.lifecycle.discardChanges",
    )!.click(),
  );
  const discardDialog = container.querySelector<HTMLElement>(
    '[data-testid="simulation-confirm-dialog"]',
  );
  expect(discardDialog).not.toBeNull();
  await act(() => findButton(discardDialog!, "common.cancel")!.click());
  expect(
    container.querySelector('[data-testid="simulation-confirm-dialog"]'),
  ).toBeNull();

  await act(async () => {
    findButton(container, "capsule.simulation.lifecycle.saveLayout")!.click();
    await Promise.resolve();
  });
  expect(fixture.saveScene).toHaveBeenCalledTimes(1);
  expect(fixture.saveScene).toHaveBeenCalledWith(
    expect.objectContaining({
      instruments: expect.arrayContaining([
        expect.objectContaining({
          id: "balance-1",
          position: [0.6, 0.86, -0.3],
          rotation: [0, Math.PI / 2, 0],
        }),
      ]),
    }),
  );
  expect(fixture.scene?.placementRevision).toBeUndefined();
});

it("locks edits while running and supports Stop-to-Edit confirmation on native", async () => {
  fixture.runtimeState = "running";
  fixture.instruments = [savedInstrument];
  const runningEntity = {
    id: "sim:lab:balance-1",
    label: "Balance",
    kind: "generic",
    position: [0, 0, 0] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
    parent: null,
    online: true,
    running: false,
    temperature: null,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    transition: null,
    asset: null,
    device: {
      device_id: "sim:lab:balance-1",
      device_type: "simulation.balance",
      description: "Balance",
      online: true,
      actions: [],
      last_status: null,
    },
    runtime: null,
  };
  fixture.worldEntities = [runningEntity];
  fixture.selectedWorldEntity = runningEntity;
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
    ),
  );
  expect(fixture.scene?.placementRevision).toBeUndefined();
  const onSelect = fixture.scene?.onSelect as (id: string) => void;
  await act(() => onSelect("sim:lab:balance-1"));
  const rotateButton = findButton(container, "capsule.simulation.rotate");
  expect(rotateButton?.disabled).toBe(true);
  expect(fixture.saveScene).not.toHaveBeenCalled();
  expect(
    findButton(container, "capsule.simulation.builder.title"),
  ).toBeUndefined();
  expect(container.querySelector("[data-hub-models]")).toBeNull();

  fixture.stopSimulation.mockRejectedValueOnce(new Error("stop busy"));
  fixture.stopSimulation.mockImplementationOnce(async () => {
    fixture.runtimeState = "stopped";
    return { state: "stopped", last_error: null };
  });
  await act(() =>
    findButton(container, "capsule.simulation.lifecycle.adjustLayout")!.click(),
  );
  const stopDialog = container.querySelector<HTMLElement>(
    '[data-testid="simulation-confirm-dialog"]',
  )!;
  expect(stopDialog).not.toBeNull();
  await act(async () => {
    findButton(
      stopDialog,
      "capsule.simulation.lifecycle.stopToEditConfirm",
    )!.click();
    await Promise.resolve();
  });
  expect(
    container.querySelector('[data-testid="simulation-confirm-dialog"]')
      ?.textContent,
  ).toContain("capsule.simulation.builder.unavailable");
  await act(async () => {
    findButton(
      container.querySelector('[data-testid="simulation-confirm-dialog"]')!,
      "capsule.simulation.lifecycle.stopToEditConfirm",
    )!.click();
    await Promise.resolve();
  });
  expect(fixture.stopSimulation).toHaveBeenCalledTimes(2);
  expect(fixture.scene?.placementRevision).toBe(1);
});

it.each(["error", "stopped"])(
  "keeps %s runtime state editable via Layout Mode with zero RPCs until Save on native",
  async (nonRunningState) => {
    fixture.runtimeState = nonRunningState;
    fixture.instruments = [savedInstrument];
    const container = document.createElement("div");
    root = createRoot(container);
    await act(() =>
      root!.render(
        <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
      ),
    );
    expect(fixture.scene?.placementRevision).toBeUndefined();
    await act(() =>
      findButton(
        container,
        "capsule.simulation.lifecycle.enterLayoutMode",
      )!.click(),
    );
    expect(fixture.scene?.placementRevision).toBe(1);
    const buildButton = findButton(
      container,
      "capsule.simulation.builder.title",
    );
    expect(buildButton?.disabled).toBe(false);
    const onSelect = fixture.scene?.onSelect as (id: string) => void;
    await act(() => onSelect("balance-1"));
    const rotateButton = findButton(container, "capsule.simulation.rotate");
    expect(rotateButton?.disabled).toBe(false);
    await act(() => rotateButton!.click());
    expect(fixture.saveScene).not.toHaveBeenCalled();
    await act(async () => {
      findButton(container, "capsule.simulation.lifecycle.saveLayout")!.click();
      await Promise.resolve();
    });
    expect(fixture.saveScene).toHaveBeenCalledTimes(1);
  },
);

it("auto-closes the hub panel when the simulation transitions to running", async () => {
  fixture.runtimeState = "stopped";
  fixture.instruments = [savedInstrument];
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
    ),
  );
  await act(() =>
    findButton(
      container,
      "capsule.simulation.lifecycle.enterLayoutMode",
    )!.click(),
  );
  await act(() =>
    findButton(container, "capsule.simulation.builder.title")!.click(),
  );
  expect(
    container.querySelector('[data-testid="simulation-hub"]'),
  ).not.toBeNull();

  fixture.runtimeState = "running";
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
    ),
  );
  expect(container.querySelector('[data-testid="simulation-hub"]')).toBeNull();
  expect(
    findButton(container, "capsule.simulation.builder.title"),
  ).toBeUndefined();
});

it("prompts for confirmation on Start when another scene archive is running and invokes switchAndStartSimulation", async () => {
  fixture.runtimeState = "running";
  fixture.activeSceneId = secondaryScene.id;
  fixture.runningSceneId = primaryScene.id;
  fixture.instruments = [savedInstrument];
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical={false} profileId="profile-sim" hub={defaultHub} />,
    ),
  );

  expect(fixture.worldCalls.at(-1)?.stopped).toBe(true);
  expect(container.textContent).toContain(
    "capsule.simulation.lifecycle.otherLabRunningBanner",
  );
  const startButton = findButton(
    container,
    "capsule.simulation.builder.start",
  )!;
  expect(startButton).toBeDefined();
  await act(() => startButton.click());

  expect(fixture.startSimulation).not.toHaveBeenCalled();
  const confirmCard = container.querySelector<HTMLElement>(
    '[data-testid="simulation-switch-confirm"]',
  )!;
  expect(confirmCard).not.toBeNull();
  const confirmButton = findButton(
    confirmCard,
    "capsule.simulation.lifecycle.switchRunningConfirm",
  )!;
  await act(async () => {
    confirmButton.click();
    await Promise.resolve();
  });
  expect(fixture.switchAndStartSimulation).toHaveBeenCalledTimes(1);
  expect(
    container.querySelector('[data-testid="simulation-switch-confirm"]'),
  ).toBeNull();
});

it("exposes scene archive management when stopped, locks controls when running, and supports simulation.reset", async () => {
  fixture.runtimeState = "stopped";
  fixture.instruments = [savedInstrument];
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
    ),
  );

  expect(fixture.environmentSceneIds).toContain(primaryScene.id);
  const sceneControls = container.querySelector<HTMLElement>(
    '[data-testid="scene-archive-controls"]',
  )!;
  expect(sceneControls).not.toBeNull();
  const selectControl = sceneControls.querySelector<HTMLSelectElement>(
    'select[aria-label="capsule.simulation.scenes.label"]',
  )!;
  expect(selectControl.disabled).toBe(false);
  await act(async () => {
    setControlValue(selectControl, secondaryScene.id);
    await Promise.resolve();
  });
  expect(fixture.selectScene).toHaveBeenCalledWith(secondaryScene.id);

  await act(() =>
    findButton(sceneControls, "capsule.simulation.scenes.createAction")!.click(),
  );
  const createDialog = container.querySelector<HTMLElement>(
    '[data-testid="scene-archive-dialog"]',
  )!;
  expect(createDialog).not.toBeNull();
  const nameInput = createDialog.querySelector<HTMLInputElement>(
    'input[aria-label="capsule.simulation.scenes.nameLabel"]',
  )!;
  await act(() => setControlValue(nameInput, "Synthesis Bench"));
  await act(async () => {
    findButton(
      createDialog,
      "capsule.simulation.scenes.submitCreate",
    )!.click();
    await Promise.resolve();
  });
  expect(fixture.createScene).toHaveBeenCalledWith({
    name: "Synthesis Bench",
    description: null,
    room: studio516Room.ref,
    clone_from_scene_id: null,
  });

  await act(() =>
    findButton(sceneControls, "capsule.simulation.scenes.editAction")!.click(),
  );
  const editDialog = container.querySelector<HTMLElement>(
    '[data-testid="scene-archive-dialog"]',
  )!;
  await act(async () => {
    findButton(editDialog, "capsule.simulation.scenes.submitSave")!.click();
    await Promise.resolve();
  });
  expect(fixture.updateScene).toHaveBeenCalledWith({
    scene_id: primaryScene.id,
    expected_revision: primaryScene.revision,
    name: primaryScene.name,
    description: primaryScene.description,
  });

  await act(() =>
    findButton(sceneControls, "capsule.simulation.scenes.deleteAction")!.click(),
  );
  const deleteDialog = container.querySelector<HTMLElement>(
    '[data-testid="scene-archive-delete-dialog"]',
  )!;
  await act(async () => {
    findButton(
      deleteDialog,
      "capsule.simulation.scenes.deleteConfirm",
    )!.click();
    await Promise.resolve();
  });
  expect(fixture.deleteScene).toHaveBeenCalledWith(primaryScene.id);

  fixture.runtimeState = "running";
  fixture.runningSceneId = primaryScene.id;
  await act(() =>
    root!.render(
      <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
    ),
  );
  expect(
    container.querySelector<HTMLSelectElement>(
      'select[aria-label="capsule.simulation.scenes.label"]',
    )?.disabled,
  ).toBe(true);
  expect(container.textContent).toContain(
    "capsule.simulation.scenes.runningDisabledHint",
  );
  const resetButton = container.querySelector<HTMLButtonElement>(
    '[data-testid="simulation-reset-button"]',
  )!;
  expect(resetButton).not.toBeNull();
  await act(async () => {
    resetButton.click();
    await Promise.resolve();
  });
  expect(fixture.resetSimulation).toHaveBeenCalledTimes(1);
});

it("renders dedicated scene load error banner and lets NativeModalShell own Android back dismissal for scene archive modals", async () => {
  resetFixture();
  fixture.scenesError = true;
  const previousPlatformOs = Platform.OS;
  (Platform as { OS: string }).OS = "android";
  const addListenerMock = vi.mocked(BackHandler.addEventListener);
  addListenerMock.mockClear();
  const container = document.createElement("div");
  root = createRoot(container);
  try {
    await act(() =>
      root!.render(
        <SimulationTab hasPhysical profileId="profile-1" hub={defaultHub} />,
      ),
    );
    const errorBanner = container.querySelector<HTMLElement>(
      '[data-testid="simulation-scenes-error"]',
    );
    expect(errorBanner).not.toBeNull();
    expect(errorBanner?.textContent).toContain(
      "capsule.simulation.scenes.loadError",
    );

    addListenerMock.mockClear();
    const sceneControls = container.querySelector<HTMLElement>(
      '[data-testid="scene-archive-controls"]',
    )!;
    await act(() =>
      findButton(
        sceneControls,
        "capsule.simulation.scenes.createAction",
      )!.click(),
    );
    expect(
      container.querySelector('[data-testid="scene-archive-dialog"]'),
    ).not.toBeNull();
    expect(addListenerMock).toHaveBeenCalledTimes(1);

    const backPressHandler = addListenerMock.mock.calls[0]?.[1];
    expect(typeof backPressHandler).toBe("function");
    await act(() => {
      expect(backPressHandler?.()).toBe(true);
    });
    expect(
      container.querySelector('[data-testid="scene-archive-dialog"]'),
    ).toBeNull();
  } finally {
    (Platform as { OS: string }).OS = previousPlatformOs;
  }
});

it("renders physical lab live twins in native SimulationTab, inspects them read-only, and isolates virtual labs", async () => {
  fixture.instruments = [savedInstrument];
  fixture.liveTwins = buildLiveLabTwinEntities([
    {
      device_id: "gamma:jlm-qpcr",
      device_type: "jialeme.qpcr",
      description: "JLM QX96M qPCR",
      online: true,
      actions: [],
      last_status: {
        device_id: "gamma:jlm-qpcr",
        timestamp: 100,
        properties: {
          block_temperature: 64.2,
          status: "Heating",
        },
      },
    },
  ]);

  const container = document.createElement("div");
  root = createRoot(container);
  await act(() => root!.render(<SimulationTab hasPhysical={true} />));

  expect(fixture.scene?.liveTwins).toEqual(fixture.liveTwins);
  expect(container.textContent).toContain("capsule.simulation.liveTwins.badge");

  await act(() =>
    findButton(container, "capsule.simulation.deviceList")!.click(),
  );
  expect(container.textContent).toContain(
    "capsule.simulation.outliner.liveTwins",
  );
  expect(container.textContent).toContain(
    "capsule.simulation.outliner.hubInstruments",
  );

  const twinButton = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes("JLM QX96M qPCR"),
  );
  expect(twinButton).toBeDefined();
  await act(() => twinButton!.click());

  const liveInspector = container.querySelector(
    '[data-testid="simulation-live-twin-inspector"]',
  );
  expect(liveInspector).not.toBeNull();
  expect(liveInspector?.textContent).toContain("JLM QX96M qPCR");
  expect(liveInspector?.textContent).toContain("64.2 °C");
  expect(liveInspector?.textContent).toContain("gamma:jlm-qpcr");
  expect(findButton(container, "capsule.simulation.rotate")).toBeUndefined();
  expect(findButton(container, "capsule.simulation.remove")).toBeUndefined();

  await act(() => root!.render(<SimulationTab hasPhysical={false} />));
  expect(fixture.scene?.liveTwins).toEqual([]);
  expect(container.textContent).not.toContain(
    "capsule.simulation.liveTwins.badge",
  );
});

it("clears world selection when selecting a live twin during a running simulation and switches back cleanly", async () => {
  fixture.runtimeState = "running";
  fixture.runningSceneId = primaryScene.id;
  fixture.instruments = [savedInstrument];
  const runningEntity = {
    id: "sim:lab:balance-1",
    label: "Balance",
    kind: "generic",
    position: [0, 0, 0] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
    parent: null,
    online: true,
    running: false,
    temperature: null,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    transition: null,
    asset: null,
    device: {
      device_id: "sim:lab:balance-1",
      device_type: "simulation.balance",
      description: "Balance",
      online: true,
      actions: [],
      last_status: null,
    },
    runtime: null,
  };
  fixture.worldEntities = [runningEntity];
  fixture.selectedWorldEntity = runningEntity;
  fixture.liveTwins = buildLiveLabTwinEntities([
    {
      device_id: "gamma:elite-es66",
      device_type: "elite.es66",
      description: "Elite ES66",
      online: true,
      actions: [],
      last_status: null,
    },
  ]);

  const container = document.createElement("div");
  root = createRoot(container);
  await act(() => root!.render(<SimulationTab hasPhysical={true} />));

  const onSelect = fixture.scene?.onSelect as (id: string) => void;
  await act(() => onSelect("gamma:elite-es66"));
  expect(fixture.selectWorldDevice).toHaveBeenCalledWith(null);
  expect(fixture.scene?.selectedId).toBe("gamma:elite-es66");
  expect(
    container.querySelector('[data-testid="simulation-live-twin-inspector"]'),
  ).not.toBeNull();

  await act(() => onSelect("sim:lab:balance-1"));
  expect(fixture.selectWorldDevice).toHaveBeenLastCalledWith(
    "sim:lab:balance-1",
  );
  expect(fixture.scene?.selectedId).toBe("sim:lab:balance-1");
  expect(
    container.querySelector('[data-testid="simulation-live-twin-inspector"]'),
  ).toBeNull();
});

it("refetches live twin inventory from the refresh control when physical lab queries fail", async () => {
  fixture.liveDevicesError = true;
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() => root!.render(<SimulationTab hasPhysical={true} />));

  const refreshButton = findButton(container, "capsule.simulation.refresh");
  expect(refreshButton).toBeDefined();
  await act(() => refreshButton!.click());
  expect(fixture.refetchLiveDevices).toHaveBeenCalledTimes(1);
});

it("exposes live-lab connect and twin visibility toggle controls on mobile for physical labs", async () => {
  fixture.laboratoryRunning = false;
  fixture.savedConnection = { id: "lab-native", mode: "remote" };
  fixture.liveTwins = buildLiveLabTwinEntities([
    {
      device_id: "gamma:jlm-qpcr",
      device_type: "jialeme.qpcr",
      description: "JLM QX96M qPCR",
      online: true,
      actions: [],
      last_status: null,
    },
  ]);

  const container = document.createElement("div");
  root = createRoot(container);
  await act(() => root!.render(<SimulationTab hasPhysical={true} />));

  const connectButton = findButton(
    container,
    "capsule.simulation.liveTwins.connectLiveLab",
  );
  expect(connectButton).toBeDefined();
  await act(() => connectButton!.click());
  expect(fixture.connectLaboratory).toHaveBeenCalledTimes(1);

  const hideButton = findButton(
    container,
    "capsule.simulation.liveTwins.toggleHide",
  );
  expect(hideButton).toBeDefined();
  await act(() => hideButton!.click());
  expect(fixture.setShowLiveLabTwins).toHaveBeenCalledWith(false);

  await act(() => root!.render(<SimulationTab hasPhysical={false} />));
  expect(
    findButton(container, "capsule.simulation.liveTwins.connectLiveLab"),
  ).toBeUndefined();
  expect(
    findButton(container, "capsule.simulation.liveTwins.toggleHide"),
  ).toBeUndefined();
});

it("disambiguates colliding Hub instrument and live twin IDs in native outliner and scene selection, and keeps the header count badge when twins are hidden", async () => {
  fixture.instruments = [savedInstrument];
  fixture.liveTwins = buildLiveLabTwinEntities([
    {
      device_id: "balance-1",
      device_type: "jialeme.qpcr",
      description: "Live Twin Colliding Balance",
      online: true,
      actions: [],
      last_status: null,
    },
  ]);

  const container = document.createElement("div");
  root = createRoot(container);
  await act(() => root!.render(<SimulationTab hasPhysical={true} />));

  await act(() =>
    findButton(container, "capsule.simulation.deviceList")!.click(),
  );
  const hubRow = Array.from(container.querySelectorAll("button")).find(
    (button) =>
      button.textContent?.includes("capsule.simulation.savedBadge") &&
      !button.textContent?.includes("Live Twin Colliding Balance"),
  );
  const twinRow = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes("Live Twin Colliding Balance"),
  );
  expect(hubRow).toBeDefined();
  expect(twinRow).toBeDefined();

  await act(() => hubRow!.click());
  expect(fixture.scene?.selectedId).toBe("balance-1");
  expect(fixture.scene?.selectedSource).toBe("simulation");
  expect(
    container.querySelector('[data-testid="simulation-live-twin-inspector"]'),
  ).toBeNull();
  expect(findButton(container, "capsule.simulation.rotate")).toBeDefined();

  await act(() =>
    findButton(container, "capsule.simulation.backToDevices")!.click(),
  );
  const twinRowAgain = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes("Live Twin Colliding Balance"),
  );
  await act(() => twinRowAgain!.click());
  expect(fixture.scene?.selectedId).toBe("balance-1");
  expect(fixture.scene?.selectedSource).toBe("live-twin");
  expect(
    container.querySelector('[data-testid="simulation-live-twin-inspector"]'),
  ).not.toBeNull();
  expect(findButton(container, "capsule.simulation.rotate")).toBeUndefined();

  fixture.showLiveLabTwins = false;
  await act(() => root!.render(<SimulationTab hasPhysical={true} />));
  expect(fixture.scene?.liveTwins).toEqual([]);
  expect(container.textContent).toContain("capsule.simulation.liveTwins.badge");
  expect(
    findButton(container, "capsule.simulation.liveTwins.toggleShow"),
  ).toBeDefined();
});
