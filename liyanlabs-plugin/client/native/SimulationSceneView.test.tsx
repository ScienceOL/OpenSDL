// @vitest-environment jsdom
import { SIMULATION_SCENE_VERSION } from "../shared/core/simulationSceneBridge";
import { buildLiveLabTwinEntities } from "../shared/core/liveLabSimulation";
import "./__tests__/simulationTestSupport";
import React, { act, forwardRef, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Linking } from "react-native";
import { createOnShouldStartLoadWithRequest } from "react-native-webview/src/WebViewShared";
import type { WebViewProps } from "react-native-webview";
import { createTestPreferences } from "../shared/__fixtures__/clientModuleContextFixture";
import {
  SimulationSceneView,
  type SimulationSceneViewProps,
} from "./SimulationSceneView";
const fixture = vi.hoisted(() => ({
  props: null as WebViewProps | null,
  post: vi.fn(),
}));
vi.mock("react-native-webview", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    WebView: forwardRef(function MockWebView(props: WebViewProps, ref) {
      fixture.props = props;
      useImperativeHandle(ref, () => ({ postMessage: fixture.post }));
      return <div data-webview />;
    }),
  };
});
const toolCall = vi.hoisted(() =>
  vi.fn(async () => ({
    content: [
      {
        type: "json" as const,
        json: {
          data_base64: "AQID",
          total_size: 3,
          next_offset: 3,
          eof: true,
        },
      },
    ],
    isError: false,
  })),
);
const fileRead = vi.hoisted(() =>
  vi.fn(async () => ({
    bytes: new TextEncoder().encode(""),
    mediaType: "text/javascript",
  })),
);
const context = {
  identity: "installation-a",
  tools: {
    call: toolCall,
    callAction: toolCall,
  },
  files: {
    read: fileRead,
  },
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};
vi.mock("../shared/runtime", () => ({ useOpenSDL: () => context }));
let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
const entity = {
  id: "sim:one",
  label: "Heater",
  kind: "heater" as const,
  position: [0, 0, 0] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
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
let props: SimulationSceneViewProps;
beforeEach(() => {
  vi.useFakeTimers();
  fixture.post.mockClear();
  container = document.createElement("div");
  root = createRoot(container);
  props = {
    ownerId: "runner-a",
    entities: [entity],
    selectedId: null,
    available: true,
    language: "en",
    dark: false,
    reducedMotion: true,
    view: "overview",
    viewRevision: 0,
    showGrid: false,
    onSelect: vi.fn(),
    onModelAction: vi.fn(),
  };
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.useRealTimers();
});
function id() {
  return JSON.parse(
    (fixture.props!.source as { html: string }).html.match(
      /window\.__frameId=("[^;]+");/,
    )![1],
  );
}
function message(
  type: string,
  extra: object = {},
  callback = fixture.props!.onMessage!,
) {
  callback({
    nativeEvent: {
      data: JSON.stringify({
        version: SIMULATION_SCENE_VERSION,
        frameId: id(),
        type,
        ...extra,
      }),
    },
  } as Parameters<typeof callback>[0]);
}
it("sends only the latest complete snapshot after ready, and validates selection", async () => {
  await act(() => root.render(<SimulationSceneView {...props} />));
  expect(fixture.post).not.toHaveBeenCalled();
  await act(() =>
    root.render(<SimulationSceneView {...props} selectedId="sim:one" />),
  );
  await act(() => message("ready"));
  expect(JSON.parse(fixture.post.mock.calls.at(-1)![0])).toMatchObject({
    selectedId: "sim:one",
    version: SIMULATION_SCENE_VERSION,
    entities: [entity],
  });
  await act(() => message("select", { deviceId: "missing" }));
  expect(props.onSelect).not.toHaveBeenCalled();
  await act(() => message("select", { deviceId: "sim:one" }));
  expect(props.onSelect).toHaveBeenCalledWith("sim:one");
});
it("rejects navigation and stale callbacks after switching owners with identical device ids", async () => {
  await act(() => root.render(<SimulationSceneView {...props} />));
  const old = fixture.props!.onMessage!;
  const oldId = id();
  const navigate = fixture.props!.onShouldStartLoadWithRequest!;
  expect(
    navigate({ url: "https://evil.test/simulation-scene" } as Parameters<
      typeof navigate
    >[0]),
  ).toBe(false);
  await act(() =>
    root.render(<SimulationSceneView {...props} ownerId="runner-b" />),
  );
  expect(id()).not.toBe(oldId);
  await act(() => {
    old({
      nativeEvent: {
        data: JSON.stringify({
          version: SIMULATION_SCENE_VERSION,
          type: "select",
          frameId: oldId,
          deviceId: "sim:one",
        }),
      },
    } as Parameters<typeof old>[0]);
    message("select", { deviceId: "sim:one" });
  });
  expect(props.onSelect).not.toHaveBeenCalled();
  await act(() => message("ready"));
  await act(() => message("select", { deviceId: "sim:one" }));
  expect(props.onSelect).toHaveBeenCalledOnce();
});
it("times out, unmounts failed renderer and retries with a fresh handshake", async () => {
  await act(() => root.render(<SimulationSceneView {...props} />));
  const previous = id();
  await act(() => vi.advanceTimersByTime(15000));
  expect(container.textContent).toContain("capsule.simulation.sceneTimeout");
  expect(container.querySelector("[data-webview]")).toBeNull();
  await act(() => container.querySelector("button")!.click());
  expect(id()).not.toBe(previous);
  expect(fixture.post).not.toHaveBeenCalled();
  await act(() => message("ready"));
  expect(fixture.post).toHaveBeenCalledOnce();
  await act(() => vi.advanceTimersByTime(20000));
  expect(container.querySelector("[data-webview]")).not.toBeNull();
  await act(() => message("error", { code: "context-lost" }));
  expect(container.textContent).toContain("capsule.simulation.sceneLost");
});
it("clears ready state on navigation/reload and rejects stale generation messages", async () => {
  await act(() => root.render(<SimulationSceneView {...props} />));
  await act(() => message("ready"));
  const oldId = id();
  await act(() =>
    fixture.props!.onLoadStart?.({
      nativeEvent: { url: (fixture.props!.source as { uri: string }).uri },
    } as Parameters<NonNullable<WebViewProps["onLoadStart"]>>[0]),
  );
  expect(id()).not.toBe(oldId);
  const before = fixture.post.mock.calls.length;
  await act(() => message("ready", { frameId: oldId }));
  expect(fixture.post).toHaveBeenCalledTimes(before);
  await act(() => message("ready"));
  expect(fixture.post).toHaveBeenCalledTimes(before + 1);
});

it("cannot extend the load deadline with fresh telemetry", async () => {
  await act(() => root.render(<SimulationSceneView {...props} />));
  await act(() => vi.advanceTimersByTime(10000));
  await act(() =>
    root.render(
      <SimulationSceneView
        {...props}
        entities={[{ ...entity, temperature: 25 }]}
      />,
    ),
  );
  await act(() => vi.advanceTimersByTime(5000));
  expect(container.textContent).toContain("capsule.simulation.sceneTimeout");
});
it("routes external schemes through the strict predicate instead of OS Linking", async () => {
  await act(() => root.render(<SimulationSceneView {...props} />));
  const loadRequest = vi.fn();
  const navigate = createOnShouldStartLoadWithRequest(
    loadRequest,
    fixture.props!.originWhitelist!,
    fixture.props!.onShouldStartLoadWithRequest,
  );
  for (const url of [
    "mailto:outside@example.com",
    "intent://other",
    "https://evil.test",
  ]) {
    navigate({ nativeEvent: { url, lockIdentifier: 1 } } as Parameters<
      typeof navigate
    >[0]);
    expect(loadRequest).toHaveBeenLastCalledWith(false, url, 1);
  }
  await Promise.resolve();
  expect(Linking.canOpenURL).not.toHaveBeenCalled();
  expect(Linking.openURL).not.toHaveBeenCalled();
});

it("rejects a retired v3 ready handshake without enabling the host", async () => {
  await act(() => root.render(<SimulationSceneView {...props} />));
  await act(() => message("ready", { version: 3 }));
  expect(fixture.post).not.toHaveBeenCalled();
  await act(() => message("select", { deviceId: "sim:one" }));
  expect(props.onSelect).not.toHaveBeenCalled();
  await act(() => message("ready"));
  expect(fixture.post).toHaveBeenCalledOnce();
});

it("keeps oversized snapshot validation distinct and retries with a fresh host after correction", async () => {
  props.entities = Array.from({ length: 65 }, (_, i) => ({
    ...entity,
    id: `sim:${i}`,
  }));
  await act(() => root.render(<SimulationSceneView {...props} />));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "capsule.simulation.sceneInvalid",
  );
  expect(container.querySelector("[data-webview]")).toBeNull();
  expect(fixture.post).not.toHaveBeenCalled();
  props.entities = [entity];
  await act(() => root.render(<SimulationSceneView {...props} />));
  await act(() => container.querySelector("button")!.click());
  await act(() => message("ready"));
  expect(fixture.post).toHaveBeenCalledOnce();
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("preserves finite overflow for renderer validation and recovers from its localized failure", async () => {
  props.entities = [{ ...entity, position: [Number.MAX_VALUE, 0, 0] }];
  await act(() => root.render(<SimulationSceneView {...props} />));
  await act(() => message("ready"));
  expect(
    JSON.parse(fixture.post.mock.calls.at(-1)![0]).entities[0].position[0],
  ).toBe(Number.MAX_VALUE);
  await act(() => message("error", { code: "render-failed" }));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "capsule.simulation.sceneUnavailable",
  );
  expect(container.querySelector("[data-webview]")).toBeNull();
  props.entities = [entity];
  await act(() => root.render(<SimulationSceneView {...props} />));
  await act(() => container.querySelector("button")!.click());
  await act(() => message("ready"));
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("forwards model component commands only from the selected available device in the current frame", async () => {
  props.entities = [
    {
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
    },
  ];
  props.selectedId = entity.id;
  await act(() => root.render(<SimulationSceneView {...props} />));
  await act(() => message("ready"));
  const command = { action: "tare", params: {} };
  await act(() => message("model-action", { deviceId: entity.id, command }));
  expect(props.onModelAction).toHaveBeenCalledWith(entity.id, command);
  await act(() =>
    root.render(<SimulationSceneView {...props} available={false} />),
  );
  await act(() => message("model-action", { deviceId: entity.id, command }));
  expect(props.onModelAction).toHaveBeenCalledOnce();
});

it("relays a scene GLB range from its installation into the active frame", async () => {
  await act(() => root.render(<SimulationSceneView {...props} />));
  const args = {
    manifest: "room-manifest",
    preview: "preview-digest",
    offset: 0,
  };
  await act(() => message("preview-range", { id: 12, ...args }));
  expect(context.tools.call).toHaveBeenCalledWith(
    {
      capabilityKey: "opensdl",
      toolName: "simulation.preview",
      arguments: args,
    },
    { signal: expect.any(AbortSignal) },
  );
  expect(JSON.parse(fixture.post.mock.calls.at(-1)![0])).toEqual({
    type: "asset-result",
    id: 12,
    data: "AQID",
    mediaType: "model/gltf-binary",
    totalSize: 3,
    nextOffset: 3,
    eof: true,
  });
});

it("drops a delayed instrument move when the saved revision has advanced", async () => {
  const onMove = vi.fn();
  await act(() =>
    root.render(
      <SimulationSceneView {...props} placementRevision={5} onMove={onMove} />,
    ),
  );
  await act(() => message("ready"));
  await act(() =>
    root.render(
      <SimulationSceneView {...props} placementRevision={6} onMove={onMove} />,
    ),
  );
  const move = { deviceId: entity.id, position: [1, 2, 3] };
  await act(() => message("move", move));
  await act(() => message("move", { ...move, revision: 5 }));
  expect(onMove).not.toHaveBeenCalled();
  await act(() => message("move", { ...move, revision: 6 }));
  expect(onMove).toHaveBeenCalledExactlyOnceWith(entity.id, [1, 2, 3], 6);
});

it("serializes liveTwins, allows selecting them, and blocks move and model-action events for live twins", async () => {
  const onMove = vi.fn();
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
    root.render(
      <SimulationSceneView
        {...props}
        liveTwins={liveTwins}
        selectedId="gamma:elite-es66"
        placementRevision={4}
        room={undefined}
        onMove={onMove}
      />,
    ),
  );
  await act(() => message("ready"));
  const posted = JSON.parse(fixture.post.mock.calls.at(-1)![0]);
  expect(posted.liveTwins).toEqual(liveTwins);
  expect("room" in posted).toBe(false);

  await act(() => message("select", { deviceId: "gamma:elite-es66" }));
  expect(props.onSelect).toHaveBeenCalledWith("gamma:elite-es66");

  await act(() =>
    message("move", {
      deviceId: "gamma:elite-es66",
      position: [1, 0.86, -0.3],
      revision: 4,
    }),
  );
  await act(() =>
    message("model-action", {
      deviceId: "gamma:elite-es66",
      command: { action: "tare", params: {} },
    }),
  );
  expect(onMove).not.toHaveBeenCalled();
  expect(props.onModelAction).not.toHaveBeenCalled();
});

it("keeps native scene healthy when liveTwins share a bare ID, exceed 64 devices, or overflow frame bytes", async () => {
  const collidingTwins = buildLiveLabTwinEntities(
    Array.from({ length: 68 }, (_, index) => ({
      device_id: index === 0 ? "sim:one" : `gamma:sensor-${index}`,
      device_type: "custom.sensor",
      description: `Sensor ${index} ${"a".repeat(1600)}`,
      online: true,
      actions: [],
      last_status: null,
    })),
  );
  await act(() =>
    root.render(
      <SimulationSceneView
        {...props}
        liveTwins={collidingTwins}
        selectedId="sim:one"
      />,
    ),
  );
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector("[data-webview]")).not.toBeNull();
  await act(() => message("ready"));
  expect(fixture.post).toHaveBeenCalledOnce();
  const posted = JSON.parse(fixture.post.mock.calls.at(-1)![0]);
  expect(posted.entities).toEqual([entity]);
  expect(posted.selectedId).toBe("sim:one");
  expect(posted.liveTwins.length).toBeGreaterThan(0);
  expect(posted.liveTwins.length).toBeLessThanOrEqual(64);
});

it("forwards explicit select source and blocks model-action when a colliding live twin is selected", async () => {
  const collidingTwins = buildLiveLabTwinEntities([
    {
      device_id: "sim:one",
      device_type: "jialeme.qpcr",
      description: "Colliding Live Twin",
      online: true,
      actions: [],
      last_status: null,
    },
  ]);
  const command = { action: "tare", params: {} };
  await act(() =>
    root.render(
      <SimulationSceneView
        {...props}
        liveTwins={collidingTwins}
        selectedId="sim:one"
        selectedSource="live-twin"
      />,
    ),
  );
  await act(() => message("ready"));
  await act(() =>
    message("select", { deviceId: "sim:one", source: "live-twin" }),
  );
  expect(props.onSelect).toHaveBeenLastCalledWith("sim:one", "live-twin");

  await act(() => message("model-action", { deviceId: "sim:one", command }));
  expect(props.onModelAction).not.toHaveBeenCalled();

  await act(() =>
    root.render(
      <SimulationSceneView
        {...props}
        liveTwins={collidingTwins}
        selectedId="sim:one"
        selectedSource="simulation"
      />,
    ),
  );
  await act(() => message("model-action", { deviceId: "sim:one", command }));
  expect(props.onModelAction).toHaveBeenCalledWith("sim:one", command);
});
