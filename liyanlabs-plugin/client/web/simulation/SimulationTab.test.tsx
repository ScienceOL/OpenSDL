import {
  HEATER_DIGEST,
  HEATER_MANIFEST,
  STIRRER_DIGEST,
  STIRRER_MANIFEST,
  alertDialogOf,
  clickButton,
  confirmAlertDialog,
  createViewActiveRenderer,
  dispatchDocKey,
  expectReadOnlyInspector,
  findButton,
  fixture,
  hasTestId,
  hubStirrerAsset,
  lifecycleOf,
  makeStatus,
  mockStopToStopped,
  mount,
  primaryScene,
  rerenderTab,
  runningDevice,
  savedHeater,
  secondaryScene,
  setInputValue,
  setRunningPhysical,
  setStoppedWithHeater,
  unmountTab,
} from "./__fixtures__/simulationTabTestHarness";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { defaultRoom, studio516Room } from "../../shared/core/environmentAsset";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import { deriveSimulationViewModel } from "../../shared/core/simulationSelection";
import { projectSimulationDevices } from "../../shared/core/simulationWorld";
import {
  SimulationRevisionConflictError,
  type SimulationEnvironment,
  type SimulationRuntimeStatus,
} from "../../shared/hooks/useSimulationEnvironment";

it("keeps stopped state read-only and starts directly or via switch-running confirmation", async () => {
  setStoppedWithHeater(true);
  const container = await mount();

  expect(lifecycleOf(container)).toBe("stopped");
  expect(fixture.scene?.placement).toBeUndefined();
  expect(fixture.scene?.onMoveLiveTwin).toBeUndefined();
  expect(fixture.scene?.entities).toMatchObject([
    {
      id: "heater",
      position: [0.5, 0.86, -0.36],
      asset: { identity: HEATER_MANIFEST, digest: HEATER_DIGEST },
    },
  ]);

  await act(() => fixture.scene!.onSelect("heater"));
  expectReadOnlyInspector(
    container,
    "capsule.simulation.lifecycle.stoppedReadOnlyHint",
  );

  await clickButton(container, "capsule.simulation.builder.start");
  expect(fixture.startSimulation).toHaveBeenCalledTimes(1);
  expect(fixture.switchAndStartSimulation).not.toHaveBeenCalled();

  fixture.activeScene = secondaryScene;
  fixture.runningSceneId = primaryScene.id;
  await rerenderTab();
  expect(container.textContent).toContain(
    "capsule.simulation.lifecycle.otherLabRunningBanner:Lab 516",
  );
  expect(fixture.worldCalls[fixture.worldCalls.length - 1]?.stopped).toBe(true);

  await clickButton(container, "capsule.simulation.builder.start");
  await confirmAlertDialog(
    container,
    "capsule.simulation.lifecycle.switchRunningConfirm",
    "capsule.simulation.lifecycle.switchRunningTitle",
  );
  expect(fixture.switchAndStartSimulation).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => {
    expect(alertDialogOf(container)).toBeNull();
  });
});

it("runs all Layout Mode edits locally with zero RPCs and saves once without auto-starting", async () => {
  setStoppedWithHeater(true);
  const container = await mount();

  await clickButton(container, "capsule.simulation.lifecycle.enterLayoutMode");
  expect(lifecycleOf(container)).toBe("editing");
  expect(fixture.scene?.placement?.revision).toBe(3);
  expect(fixture.saveScene).not.toHaveBeenCalled();

  await clickButton(container, "capsule.simulation.builder.title");
  expect(fixture.builderProps).not.toBeNull();
  await act(() => {
    fixture.builderProps!.onAdd(hubStirrerAsset);
    fixture.builderProps!.onChangeRoom?.(defaultRoom.ref, "Renamed Lab");
  });
  expect(hasTestId(container, "simulation-unsaved-badge")).toBe(true);
  expect(fixture.scene?.entities).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        asset: {
          identity: STIRRER_MANIFEST,
          digest: STIRRER_DIGEST,
          url: "https://hub.test.liyanlabs.com/previews/stirrer.glb",
        },
      }),
    ]),
  );

  await act(() => fixture.scene!.onSelect("heater"));
  expect(container.textContent).toContain("capsule.simulation.transform.title");
  expect(container.textContent).toContain("capsule.simulation.modelSettings");
  await act(() => {
    findButton(container, "+90°")!.click();
    fixture.scene!.placement!.onMove("heater", [0.8, 0.86, -0.36], 3);
  });

  const axisXInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="capsule.simulation.transform.positionX"]',
  )!;
  await setInputValue(axisXInput, "invalid");
  await act(() => {
    axisXInput.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(axisXInput.value).toBe("0.8");

  await setInputValue(axisXInput, "1.1");
  await act(() => {
    axisXInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });

  await dispatchDocKey("z", { ctrlKey: true });
  expect(fixture.scene?.entities[0]?.position).toEqual([0.8, 0.86, -0.36]);
  await dispatchDocKey("z", { ctrlKey: true, shiftKey: true });
  expect(fixture.scene?.entities[0]?.position).toEqual([1.1, 0.86, -0.36]);

  expect(fixture.saveScene).not.toHaveBeenCalled();
  expect(fixture.startSimulation).not.toHaveBeenCalled();
  expect(alertDialogOf(container)).toBeNull();

  await clickButton(container, "capsule.simulation.lifecycle.saveLayout");
  expect(fixture.saveScene).toHaveBeenCalledTimes(1);
  expect(fixture.saveScene).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Renamed Lab",
      room: defaultRoom.ref,
      instruments: expect.arrayContaining([
        expect.objectContaining({
          id: "heater",
          position: [1.1, 0.86, -0.36],
          rotation: [0, Math.PI / 2, 0],
        }),
      ]),
    }),
  );
  expect(fixture.startSimulation).not.toHaveBeenCalled();
  expect(lifecycleOf(container)).toBe("stopped");
});

it("omits standalone lab switcher, hides duplicate heading when embedded, and confirms dirty discard on exit", async () => {
  setStoppedWithHeater();
  const container = await mount({ hasPhysical: false });

  expect(hasTestId(container, "simulation-lab-switcher-slot")).toBe(false);
  expect(container.querySelector("h1")).toBeNull();

  await clickButton(container, "capsule.simulation.lifecycle.enterLayoutMode");
  await clickButton(container, "capsule.simulation.lifecycle.discardChanges");
  expect(alertDialogOf(container)).toBeNull();
  expect(lifecycleOf(container)).toBe("stopped");

  await clickButton(container, "capsule.simulation.lifecycle.enterLayoutMode");
  await act(() => fixture.scene!.onSelect("heater"));
  await dispatchDocKey("Delete");
  expect(fixture.scene?.entities).toHaveLength(0);

  await clickButton(container, "capsule.simulation.lifecycle.discardChanges");
  await confirmAlertDialog(
    container,
    "capsule.simulation.lifecycle.discardConfirm",
    "capsule.simulation.lifecycle.discardTitle",
  );
  expect(fixture.saveScene).not.toHaveBeenCalled();
  expect(lifecycleOf(container)).toBe("stopped");
  expect(fixture.scene?.entities).toHaveLength(1);
  await vi.waitFor(() => {
    expect(alertDialogOf(container)).toBeNull();
  });
});

it("locks layout in running state, supports runtime actions, and stops to enter Layout Mode after confirmation", async () => {
  const clearAction = {
    name: "clear_asset",
    description: "Clear runtime preview",
    params_schema: { type: "object", properties: {} },
  };
  setRunningPhysical();
  fixture.saved = [savedHeater];
  fixture.inventory = [{ ...runningDevice, actions: [clearAction] }];
  fixture.selected = runningDevice.device_id;
  mockStopToStopped();

  const container = await mount();
  expect(lifecycleOf(container)).toBe("running");
  expect(fixture.scene?.placement).toBeUndefined();
  expect(fixture.scene?.onMoveLiveTwin).toBeUndefined();
  expect(fixture.modelCatalog).not.toHaveBeenCalled();

  await act(() => fixture.scene!.onSelect(runningDevice.device_id));
  expect(fixture.select).toHaveBeenCalledWith(runningDevice.device_id);
  expectReadOnlyInspector(
    container,
    "capsule.simulation.lifecycle.runningReadOnlyHint",
  );

  const form = container.querySelector("form");
  expect(form).not.toBeNull();
  await act(() => {
    form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith(clearAction, {});

  await clickButton(container, "capsule.simulation.lifecycle.adjustLayout");
  await confirmAlertDialog(
    container,
    "capsule.simulation.lifecycle.stopToEditConfirm",
    "capsule.simulation.lifecycle.stopToEditTitle",
  );
  expect(fixture.stopSimulation).toHaveBeenCalledTimes(1);
  expect(lifecycleOf(container)).toBe("editing");
  expect(fixture.scene?.placement?.revision).toBe(3);
});

it("gates live twins strictly to labs with a physical plane and imports them into the local draft without RPCs", async () => {
  const armTwin: LiveTwinSceneEntity = {
    id: "gamma:elite_es66",
    label: "Elite ES66 Arm",
    kind: "generic",
    position: [1.675, 0.874, -0.33],
    rotation: [0, 0, 0],
    parent: null,
    online: true,
    running: true,
    temperature: null,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    transition: null,
    asset: null,
    source: "live-twin",
    hardwareModelId: "elite-es66-robot",
    liveDeviceIds: ["gamma:elite_es66"],
    deviceType: "elite.es66",
    workerId: "gamma-worker",
    telemetry: {
      online: true,
      running: true,
      statusText: "Moving",
      jointsRad: [0, -Math.PI / 2, Math.PI / 4, 0, 0, 0],
      gripperRatio: 0.75,
    },
    hubModelHint: {
      namespace: "opensdl",
      name: "elite-es66-robot",
      version: "1.0.0",
    },
  };
  fixture.runtimeState = "stopped";
  fixture.empty = true;
  fixture.liveTwins = [armTwin];
  fixture.hasPhysical = false;
  const container = await mount();

  expect(fixture.scene?.liveTwins).toEqual([]);
  expect(hasTestId(container, "live-twin-badge")).toBe(false);

  fixture.hasPhysical = true;
  fixture.importLiveLabToHubScene.mockResolvedValueOnce({
    importedCount: 1,
    skippedNames: ["Alpha", "Beta"],
    nextScene: {
      revision: 3,
      name: "Lab 516",
      room: studio516Room.ref,
      instruments: [savedHeater],
    },
  });
  await rerenderTab();
  expect(fixture.scene?.liveTwins).toEqual([armTwin]);
  expect(hasTestId(container, "live-twin-badge")).toBe(true);
  expect(fixture.scene?.onMoveLiveTwin).toBeUndefined();

  await clickButton(container, "capsule.simulation.lifecycle.enterLayoutMode");
  expect(fixture.scene?.onMoveLiveTwin).toBe(fixture.moveTwin);

  await clickButton(container, "capsule.simulation.liveTwins.importButton");
  expect(fixture.importLiveLabToHubScene).toHaveBeenCalledTimes(1);
  expect(fixture.saveScene).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Alpha, Beta");
  expect(fixture.scene?.entities).toHaveLength(1);
});

it("reports unavailable or empty running worlds and detaches unfocused split-pane shortcuts", async () => {
  fixture.online = false;
  const container = await mount();
  expect(fixture.scene?.available).toBe(false);
  expect(container.textContent).toContain("capsule.simulation.loadFailed");

  fixture.online = true;
  fixture.empty = true;
  await rerenderTab();
  expect(container.textContent).toContain("capsule.simulation.noWorld");
  expect(container.textContent).toContain(
    "Open Device Center to view physical devices.",
  );
  await unmountTab();

  fixture.empty = false;
  const addListenerSpy = vi.spyOn(document, "addEventListener");
  const renderWithActive = createViewActiveRenderer();
  try {
    await renderWithActive(false);
    const keydownCount = () =>
      addListenerSpy.mock.calls.filter(([eventType]) => eventType === "keydown")
        .length;
    expect(keydownCount()).toBe(0);
    await dispatchDocKey("g");
    expect(fixture.scene?.showGrid).toBe(false);

    await renderWithActive(true);
    expect(keydownCount()).toBe(1);
    await dispatchDocKey("g");
    expect(fixture.scene?.showGrid).toBe(true);
  } finally {
    addListenerSpy.mockRestore();
  }
});

it("aborts stop-to-edit when activeScene changes mid-stop and reads the fresh cached scene when staying on the same scene", async () => {
  setRunningPhysical();
  fixture.saved = [savedHeater];
  let resolveStop!: (status: SimulationRuntimeStatus) => void;
  fixture.stopSimulation.mockImplementationOnce(
    () =>
      new Promise<SimulationRuntimeStatus>((resolve) => {
        resolveStop = resolve;
      }),
  );

  const container = await mount();
  await clickButton(container, "capsule.simulation.lifecycle.adjustLayout");
  await confirmAlertDialog(
    container,
    "capsule.simulation.lifecycle.stopToEditConfirm",
  );

  fixture.activeScene = secondaryScene;
  fixture.runtimeState = "stopped";
  fixture.runningSceneId = null;
  await rerenderTab();
  await act(async () => {
    resolveStop(makeStatus("stopped"));
    await Promise.resolve();
  });
  expect(lifecycleOf(container)).toBe("stopped");
  expect(fixture.scene?.placement).toBeUndefined();

  setRunningPhysical();
  fixture.readCachedScene.mockReturnValue({
    name: "Fresh Cached Scene",
    revision: 9,
    room: studio516Room.ref,
    instruments: [savedHeater],
  });
  mockStopToStopped();
  await rerenderTab();
  await clickButton(container, "capsule.simulation.lifecycle.adjustLayout");
  await confirmAlertDialog(
    container,
    "capsule.simulation.lifecycle.stopToEditConfirm",
  );
  expect(lifecycleOf(container)).toBe("editing");
  expect(fixture.scene?.placement?.revision).toBe(9);
});

it("recovers from revision conflicts via reloadLatest and disables runtime actions when mutationPending is true", async () => {
  setStoppedWithHeater();
  const latestScene: SimulationEnvironment = {
    name: "Server Updated Lab",
    revision: 8,
    room: studio516Room.ref,
    instruments: [savedHeater],
  };
  fixture.refetchEnvironment.mockResolvedValue({ data: latestScene });
  const container = await mount();

  await clickButton(container, "capsule.simulation.lifecycle.enterLayoutMode");
  await clickButton(container, "capsule.simulation.builder.title");
  fixture.mutationError = new SimulationRevisionConflictError(8);
  await rerenderTab();

  expect(hasTestId(container, "simulation-revision-conflict-banner")).toBe(
    true,
  );
  expect(fixture.builderProps?.error).toBe("");
  expect(
    findButton(container, "capsule.simulation.lifecycle.saveLayout")?.disabled,
  ).toBe(true);
  await clickButton(container, "capsule.simulation.lifecycle.reloadLatest");
  expect(fixture.refetchEnvironment).toHaveBeenCalledTimes(1);
  expect(fixture.scene?.placement?.revision).toBe(8);
  expect(hasTestId(container, "simulation-revision-conflict-banner")).toBe(
    false,
  );

  const runningEntities = projectSimulationDevices([runningDevice]);
  expect(
    deriveSimulationViewModel({
      runtimeState: "running",
      editing: false,
      scene: latestScene,
      mutationPending: true,
      roomError: false,
      worldAvailable: true,
      worldEntities: runningEntities,
      selectedWorldEntity: runningEntities[0] ?? null,
      commandPending: false,
      devicesPending: false,
      devicesSuccess: true,
      devicesError: false,
      selectedSceneId: null,
    }).actionDisabled,
  ).toBe(true);
});

it("renders the scenes error banner and retries the scenes query", async () => {
  setStoppedWithHeater();
  fixture.scenesError = new Error("scenes unavailable");
  const container = await mount();

  const banner = container.querySelector<HTMLElement>(
    '[data-testid="simulation-directory-error"]',
  );
  expect(banner).not.toBeNull();
  expect(banner?.getAttribute("role")).toBe("alert");

  const retryButton = banner?.querySelector<HTMLButtonElement>("button");
  expect(retryButton).not.toBeNull();
  await act(async () => {
    retryButton!.click();
    await Promise.resolve();
  });
  expect(fixture.refetchScenes).toHaveBeenCalledTimes(1);
});

it("manages scene archives when stopped, disables controls while running, and triggers simulation.reset", async () => {
  setStoppedWithHeater();
  const container = await mount();
  expect(hasTestId(container, "scene-archive-controls")).toBe(true);

  const createButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="capsule.simulation.scenes.createAction"]',
  )!;
  expect(createButton.disabled).toBe(false);
  await act(() => createButton.click());
  const createDialog = container.querySelector<HTMLElement>(
    '[data-slot="scene-archive-dialog"]',
  )!;
  expect(createDialog).not.toBeNull();
  await setInputValue(
    createDialog.querySelector<HTMLInputElement>("input")!,
    "Titration Cell",
  );
  await act(async () => {
    createDialog
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
  expect(fixture.createScene).toHaveBeenCalledWith({
    name: "Titration Cell",
    description: null,
    room: studio516Room.ref,
    clone_from_scene_id: null,
  });

  const editButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="capsule.simulation.scenes.editAction"]',
  )!;
  await act(() => editButton.click());
  const editDialog = container.querySelector<HTMLElement>(
    '[data-slot="scene-archive-dialog"]',
  )!;
  await act(async () => {
    editDialog
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
  expect(fixture.updateScene).toHaveBeenCalledWith({
    scene_id: primaryScene.id,
    expected_revision: primaryScene.revision,
    name: primaryScene.name,
    description: primaryScene.description,
  });

  const deleteButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="capsule.simulation.scenes.deleteAction"]',
  )!;
  await act(() => deleteButton.click());
  const deleteDialog = container.querySelector<HTMLElement>(
    '[data-slot="scene-archive-delete-dialog"]',
  )!;
  expect(deleteDialog).not.toBeNull();
  await clickButton(deleteDialog, "capsule.simulation.scenes.deleteConfirm");
  expect(fixture.deleteScene).toHaveBeenCalledWith(primaryScene.id);

  setRunningPhysical();
  await rerenderTab();
  expect(
    container.querySelector<HTMLButtonElement>(
      'button[aria-label="capsule.simulation.scenes.createAction"]',
    )?.disabled,
  ).toBe(true);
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
