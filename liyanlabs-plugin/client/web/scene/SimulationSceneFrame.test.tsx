import { SIMULATION_SCENE_VERSION } from "../../shared/core/simulationSceneBridge";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { starterRoom } from "../../shared/core/environmentAsset";
import { buildLiveLabTwinEntities } from "../../shared/core/liveLabSimulation";
import { SimulationSceneFrame } from "./SimulationSceneFrame";
import type { SimulationSceneProps } from "../simulation/SimulationScene";
const fixture = vi.hoisted(() => ({
  scene: null as SimulationSceneProps | null,
  language: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { changeLanguage: fixture.language },
  }),
}));
vi.mock("../simulation/SimulationScene", () => ({
  SimulationScene: (props: SimulationSceneProps) => {
    fixture.scene = props;
    return <div data-scene />;
  },
}));
const entity = {
  id: "sim:one",
  label: "Heater",
  kind: "heater",
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  parent: null,
  conditions: [],
  transition: null,
  online: true,
  running: false,
  temperature: null,
  targetTemperature: null,
  speed: null,
  valveOpen: null,
  modelState: null,
  asset: null,
};
const container = document.createElement("div");
let root = createRoot(container);
afterEach(async () => {
  await act(() => root.unmount());
  root = createRoot(container);
  vi.restoreAllMocks();
  fixture.scene = null;
});
it("handshakes, validates complete display frames and scopes all outbound events", async () => {
  const send = vi.fn();
  await act(() =>
    root.render(<SimulationSceneFrame frameId="one" postMessage={send} />),
  );
  expect(JSON.parse(send.mock.calls[0][0])).toEqual({
    version: SIMULATION_SCENE_VERSION,
    type: "ready",
    frameId: "one",
  });
  expect(fixture.scene).toBeNull();
  const snapshot = {
    version: SIMULATION_SCENE_VERSION,
    type: "snapshot",
    frameId: "one",
    entities: [],
    selectedId: null,
    available: true,
    language: "ja",
    dark: true,
    reducedMotion: true,
    view: "top",
    viewRevision: 2,
    showGrid: true,
  };
  await act(() =>
    window.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(snapshot) }),
    ),
  );
  expect(fixture.scene).toMatchObject({
    entities: [],
    selectedId: null,
    dark: true,
    view: "top",
    showGrid: true,
  });
  expect(fixture.language).toHaveBeenCalledWith("ja");
  await act(() =>
    document.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ ...snapshot, dark: false }),
        origin: "https://other.example",
      }),
    ),
  );
  expect(fixture.scene?.dark).toBe(true);
  const calls = send.mock.calls.length;
  await act(() => fixture.scene?.onSelect("sim:absent"));
  expect(send).toHaveBeenCalledTimes(calls);
  await act(() =>
    document.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          ...snapshot,
          entities: [entity],
          selectedId: "sim:one",
        }),
      }),
    ),
  );
  await act(() => fixture.scene?.onSelect("sim:one"));
  expect(JSON.parse(send.mock.calls.at(-1)![0])).toEqual({
    version: SIMULATION_SCENE_VERSION,
    type: "select",
    frameId: "one",
    deviceId: "sim:one",
  });
  await act(() => fixture.scene?.onError?.("context-lost"));
  expect(JSON.parse(send.mock.calls.at(-1)![0])).toEqual({
    version: SIMULATION_SCENE_VERSION,
    type: "error",
    frameId: "one",
    code: "context-lost",
  });
  await act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ ...snapshot, frameId: "stale", dark: false }),
      }),
    ),
  );
  expect(fixture.scene?.dark).toBe(true);
  await act(() =>
    window.dispatchEvent(
      new MessageEvent("message", { data: '{"type":"command"}' }),
    ),
  );
  expect(container.textContent).toContain("capsule.simulation.sceneInvalid");
  await act(() => root.unmount());
  const before = send.mock.calls.length;
  window.dispatchEvent(
    new MessageEvent("message", { data: JSON.stringify(snapshot) }),
  );
  expect(send).toHaveBeenCalledTimes(before);
  root = createRoot(container);
});

it("keeps only the latest native pointer before preview mount and scopes the drop to the initiating drag", async () => {
  const send = vi.fn();
  const receive = (data: object) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          version: SIMULATION_SCENE_VERSION,
          frameId: "touch",
          ...data,
        }),
      }),
    );
  await act(() =>
    root.render(<SimulationSceneFrame frameId="touch" postMessage={send} />),
  );
  const snapshot = {
    type: "snapshot",
    room: starterRoom,
    placementRevision: 4,
    entities: [entity],
    selectedId: null,
    available: true,
    language: "en",
    dark: false,
    reducedMotion: true,
    view: "top",
    viewRevision: 0,
    showGrid: false,
  };
  await act(() => receive(snapshot));
  const room = fixture.scene?.room;
  const pointer = { type: "catalog-pointer", x: 0.2, y: 0.3, drag: 3 };
  const digest = "sha256:" + "a".repeat(64);
  await act(() => {
    receive({
      ...pointer,
      phase: "start",
      asset: { manifest: digest, digest, url: "https://hub/preview.glb" },
    });
    receive({ ...pointer, phase: "move", x: 0.4 });
  });
  const preview = fixture.scene?.catalogGesture;
  if (preview?.kind !== "touch") throw new Error("missing touch preview");
  await act(() =>
    receive({ ...snapshot, entities: [{ ...entity, temperature: 24 }] }),
  );
  expect(fixture.scene?.room).toBe(room);
  expect(fixture.scene?.catalogGesture).toBe(preview);
  const locations = vi.fn();
  const unsubscribe = preview.watch(locations);
  expect(locations).toHaveBeenLastCalledWith(
    expect.objectContaining({ phase: "move", x: 0.4 }),
  );
  await act(() => receive({ ...pointer, phase: "end", drag: 99 }));
  expect(locations).toHaveBeenCalledTimes(1);
  await act(() => receive({ ...pointer, phase: "end", x: 0.6 }));
  expect(locations).toHaveBeenLastCalledWith(
    expect.objectContaining({ phase: "end", x: 0.6 }),
  );
  await act(() => preview.finish([1, 0, 2]));
  await act(() => preview.finish([3, 0, 4]));
  expect(
    send.mock.calls
      .map(([raw]) => JSON.parse(raw))
      .filter((m) => m.type === "catalog-drop"),
  ).toEqual([
    {
      version: SIMULATION_SCENE_VERSION,
      frameId: "touch",
      type: "catalog-drop",
      drag: 3,
      position: [1, 0, 2],
    },
  ]);
  expect(fixture.scene?.catalogGesture).toBeNull();
  await act(() =>
    receive({ ...snapshot, room: { ...starterRoom, ref: "another-room" } }),
  );
  expect(fixture.scene?.room).not.toBe(room);
  unsubscribe();
});

it("makes the host theme authoritative over bootstrap dark mode and retains it for invalid frames", async () => {
  document.documentElement.classList.add("dark");
  const send = vi.fn();
  try {
    await act(() =>
      root.render(<SimulationSceneFrame frameId="theme" postMessage={send} />),
    );
    for (const dark of [false, true, false]) {
      await act(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            data: JSON.stringify({
              version: SIMULATION_SCENE_VERSION,
              type: "snapshot",
              frameId: "theme",
              entities: [],
              selectedId: null,
              available: true,
              language: "en",
              dark,
              reducedMotion: false,
              view: "overview",
              viewRevision: 0,
              showGrid: true,
            }),
          }),
        ),
      );
      expect(document.documentElement.classList.contains("dark")).toBe(dark);
      expect(fixture.scene?.dark).toBe(dark);
    }
    await act(() =>
      window.dispatchEvent(new MessageEvent("message", { data: "{}" })),
    );
    expect(container.textContent).toContain("capsule.simulation.sceneInvalid");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  } finally {
    document.documentElement.classList.remove("dark");
  }
});

it("forwards liveTwins, allows selecting a live twin, and blocks model-action for live twins", async () => {
  const send = vi.fn();
  const liveTwins = buildLiveLabTwinEntities([
    {
      device_id: "gamma:elite-es66",
      device_type: "elite.es66",
      description: "Elite ES66",
      online: true,
      actions: [],
      last_status: null,
    },
  ]);
  await act(() =>
    root.render(<SimulationSceneFrame frameId="twins" postMessage={send} />),
  );
  await act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          version: SIMULATION_SCENE_VERSION,
          type: "snapshot",
          frameId: "twins",
          entities: [entity],
          liveTwins,
          selectedId: "gamma:elite-es66",
          available: true,
          language: "en",
          dark: false,
          reducedMotion: false,
          view: "overview",
          viewRevision: 0,
          showGrid: false,
        }),
      }),
    ),
  );
  expect(fixture.scene?.liveTwins).toEqual(liveTwins);

  await act(() => fixture.scene?.onSelect("gamma:elite-es66"));
  expect(JSON.parse(send.mock.calls.at(-1)![0])).toEqual({
    version: SIMULATION_SCENE_VERSION,
    type: "select",
    frameId: "twins",
    deviceId: "gamma:elite-es66",
  });

  const callsBeforeAction = send.mock.calls.length;
  await act(() =>
    fixture.scene?.onModelAction?.("gamma:elite-es66", {
      action: "tare",
      params: {},
    }),
  );
  expect(send).toHaveBeenCalledTimes(callsBeforeAction);
});

it("preserves source on colliding select events and blocks model-action when the selected source is live-twin", async () => {
  const send = vi.fn();
  const collidingTwins = buildLiveLabTwinEntities([
    {
      device_id: "sim:one",
      device_type: "jialeme.qpcr",
      description: "Colliding Twin",
      online: true,
      actions: [],
      last_status: null,
    },
  ]);
  const entityWithModel = {
    ...entity,
    modelState: {
      schema_version: 2,
      model_id: "ax240",
      run_id: "one",
      revision: 1,
      time_s: 0,
      motion: {},
      values: { mass_g: null },
    },
  };
  await act(() =>
    root.render(<SimulationSceneFrame frameId="collide" postMessage={send} />),
  );
  const sendSnapshot = (selectedSource: "simulation" | "live-twin") =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          version: SIMULATION_SCENE_VERSION,
          type: "snapshot",
          frameId: "collide",
          entities: [entityWithModel],
          liveTwins: collidingTwins,
          selectedId: "sim:one",
          selectedSource,
          available: true,
          language: "en",
          dark: false,
          reducedMotion: false,
          view: "overview",
          viewRevision: 0,
          showGrid: false,
        }),
      }),
    );

  await act(() => sendSnapshot("live-twin"));
  expect(fixture.scene?.selectedSource).toBe("live-twin");
  await act(() => fixture.scene?.onSelect("sim:one", "live-twin"));
  expect(JSON.parse(send.mock.calls.at(-1)![0])).toEqual({
    version: SIMULATION_SCENE_VERSION,
    type: "select",
    frameId: "collide",
    deviceId: "sim:one",
    source: "live-twin",
  });

  const beforeBlocked = send.mock.calls.length;
  await act(() =>
    fixture.scene?.onModelAction?.("sim:one", { action: "tare", params: {} }),
  );
  expect(send).toHaveBeenCalledTimes(beforeBlocked);

  await act(() => sendSnapshot("simulation"));
  await act(() =>
    fixture.scene?.onModelAction?.("sim:one", { action: "tare", params: {} }),
  );
  expect(JSON.parse(send.mock.calls.at(-1)![0])).toEqual({
    version: SIMULATION_SCENE_VERSION,
    type: "model-action",
    frameId: "collide",
    deviceId: "sim:one",
    command: { action: "tare", params: {} },
  });
});
