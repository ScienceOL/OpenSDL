// @vitest-environment jsdom
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../shared/__fixtures__/clientModuleContextFixture";
import { createMemoryOpenSDLSettings } from "../shared/core/openSDLDashboardSettings";
import {
  CameraViewSettingsProvider,
  laboratoryCameraViewKey,
  resetCameraViewFallbackStore,
  resolveDepthCameraChannels,
} from "../shared/core/cameraViewPreferences";
import { CameraPlayback } from "./CameraPlayback";
import { CameraTile } from "./CameraTile";
const fixture = vi.hoisted(() => ({ call: vi.fn() }));
const playbackSpy = vi.hoisted(() => vi.fn());
const playbackState = vi.hoisted(() => ({
  status: "ready" as "connecting" | "live" | "failed" | "ready",
  error: "",
  metrics: { fps: null as number | null, latencyMs: null as number | null },
}));
type MockButtonProps = ComponentProps<"button"> & {
  state?: string;
  loadingText?: string;
  successText?: string;
  errorText?: string;
  icon?: ReactNode;
};
const mockOpenSDLContext = {
  installationId: "inst-camera",
  scopeId: personalScopeId("inst-camera"),
  access: createPersonalClientModuleAccess(),
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};
vi.mock("../shared/runtime", () => ({
  useOpenSDL: () => mockOpenSDLContext,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback: string) => fallback || key.split(".").at(-1),
  }),
}));
vi.mock("./useCameraPlayback", () => ({
  useCameraPlayback: (sourceId: string) => {
    playbackSpy(sourceId);
    return {
      video: { current: null },
      status: playbackState.status,
      error: playbackState.error,
      metrics: playbackState.metrics,
    };
  },
}));
vi.mock("@liyanlabs/plugin-ui", () => ({
  Button: ({ children, ...props }: MockButtonProps) => (
    <button {...props}>{children}</button>
  ),
  StatefulButton: ({
    children,
    state,
    loadingText: _loading,
    successText: _success,
    errorText: _error,
    icon: _icon,
    ...props
  }: MockButtonProps) => (
    <button data-state={state} {...props}>
      {children}
    </button>
  ),
}));
afterEach(() => {
  resetCameraViewFallbackStore();
  playbackSpy.mockReset();
  playbackState.status = "ready";
  playbackState.error = "";
  playbackState.metrics = { fps: null, latencyMs: null };
});

const controls = ["up", "zoom_in", "zoom_out"];
it.each(controls)("%s sends one nudge and shows errors", async (direction) => {
  fixture.call.mockReset().mockResolvedValue({
    status: "failed",
    command_id: "chosen",
    device_id: "camera",
    error: { kind: "timeout", message: "Device command timed out" },
  });
  const container = document.createElement("div"),
    root = createRoot(container);
  try {
    await act(() =>
      root.render(
        <CameraTile
          camera={{ id: "camera", description: "Camera" }}
          actions={["ptz_move"]}
        />,
      ),
    );
    const control = [...container.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === direction,
    )!;
    await act(async () => control.click());
    expect(fixture.call).toHaveBeenCalledWith(
      "camera.nudge",
      { source_id: "camera", direction },
      { signal: expect.any(AbortSignal) },
    );
    expect(control.dataset.state).toBe("error");
    expect(fixture.call).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Device command timed out",
    );
  } finally {
    await act(() => root.unmount());
  }
});

it("defaults depth cameras to depth colormap and switches between depth, infrared, and color channels", async () => {
  const settings = createMemoryOpenSDLSettings().cameraViewSettings;
  fixture.call
    .mockReset()
    .mockResolvedValue({ data_url: "data:image/jpeg;base64,ZGVwdGg=" });

  const container = document.createElement("div");
  const root = createRoot(container);
  const findButton = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === label,
    )!;

  try {
    await act(() =>
      root.render(
        <CameraTile
          camera={{
            id: "scienceol:gemini-335",
            description: "Orbbec Gemini 335",
          }}
          device={{
            device_id: "scienceol:gemini-335",
            device_type: "v4l2.depth_camera",
            description: "Orbbec Gemini 335",
            online: true,
            actions: [{ name: "snapshot", description: "Snapshot" }],
            last_status: {
              device_id: "scienceol:gemini-335",
              timestamp: 1000,
              properties: {
                depth_available: true,
                ir_available: true,
                color_available: true,
              },
            },
          }}
          actions={["snapshot"]}
          settings={settings}
        />,
      ),
    );
    const viewport = container.querySelector<HTMLElement>(
      '[data-slot="camera-viewport"]',
    )!;
    expect(viewport.dataset.cameraChannel).toBe("depth");
    expect(playbackSpy).toHaveBeenLastCalledWith("scienceol:gemini-335:depth");

    await act(async () => findButton("channel_ir").click());
    expect(viewport.dataset.cameraChannel).toBe("ir");
    expect(playbackSpy).toHaveBeenLastCalledWith("scienceol:gemini-335:ir");

    await act(async () => findButton("snapshot").click());
    expect(fixture.call).toHaveBeenCalledWith(
      "camera.snapshot",
      { source_id: "scienceol:gemini-335:ir" },
      { signal: expect.any(AbortSignal) },
    );
  } finally {
    await act(() => root.unmount());
  }
});

it("persists mirror, flip, rotation, fit, and alignment guides across remounts and applies them to snapshots", async () => {
  const settings = createMemoryOpenSDLSettings().cameraViewSettings;
  fixture.call
    .mockReset()
    .mockResolvedValue({ data_url: "data:image/jpeg;base64,YWJj" });

  const container = document.createElement("div");
  let root = createRoot(container);
  const findButton = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === label,
    )!;

  try {
    await act(() =>
      root.render(
        <CameraTile
          camera={{ id: "gamma:cam131", description: "Bench camera" }}
          actions={["snapshot"]}
          settings={settings}
        />,
      ),
    );
    expect(findButton("resetView").disabled).toBe(true);

    await act(async () => findButton("mirrorHorizontal").click());
    await act(async () => findButton("flipVertical").click());
    await act(async () => findButton("rotate").click());
    await act(async () => findButton("toggleFit").click());
    await act(async () => findButton("toggleGuide").click());
    await act(async () => findButton("snapshot").click());

    const viewport = container.querySelector<HTMLElement>(
      '[data-slot="camera-viewport"]',
    )!;
    const video = viewport.querySelector("video")!;
    expect(viewport.dataset.cameraMirrorX).toBe("true");
    expect(viewport.dataset.cameraFlipY).toBe("true");
    expect(viewport.dataset.cameraRotation).toBe("90");
    expect(viewport.dataset.cameraFit).toBe("cover");
    expect(viewport.dataset.cameraGuide).toBe("grid");
    expect(video.style.transform).toBe("scale(-1, -1) rotate(90deg)");
    expect(video.className).toContain("osdl:object-cover");
    expect(
      viewport
        .querySelector('[data-slot="camera-guide-overlay"]')
        ?.getAttribute("data-guide-mode"),
    ).toBe("grid");

    const snapshotImg = container.querySelector<HTMLImageElement>(
      '[data-slot="camera-snapshot-viewport"] img',
    )!;
    expect(snapshotImg.style.transform).toBe("scale(-1, -1) rotate(90deg)");
    expect(snapshotImg.className).toContain("osdl:object-cover");

    await act(() => root.unmount());
    root = createRoot(container);
    await act(() =>
      root.render(
        <CameraTile
          camera={{ id: "gamma:cam131", description: "Bench camera" }}
          actions={["snapshot"]}
          settings={settings}
        />,
      ),
    );

    const remountedViewport = container.querySelector<HTMLElement>(
      '[data-slot="camera-viewport"]',
    )!;
    expect(remountedViewport.dataset.cameraMirrorX).toBe("true");
    expect(remountedViewport.dataset.cameraFlipY).toBe("true");
    expect(remountedViewport.dataset.cameraRotation).toBe("90");
    expect(remountedViewport.dataset.cameraFit).toBe("cover");
    expect(remountedViewport.dataset.cameraGuide).toBe("grid");
    expect(findButton("resetView").disabled).toBe(false);

    await act(async () => findButton("resetView").click());
    expect(remountedViewport.dataset.cameraMirrorX).toBe("false");
    expect(remountedViewport.dataset.cameraFlipY).toBe("false");
    expect(remountedViewport.dataset.cameraRotation).toBe("0");
    expect(remountedViewport.dataset.cameraFit).toBe("contain");
    expect(remountedViewport.dataset.cameraGuide).toBe("none");
    expect(findButton("resetView").disabled).toBe(true);
  } finally {
    await act(() => root.unmount());
  }
});

it("resolves saved depth channel sourceId in CameraPlayback", async () => {
  const settings = createMemoryOpenSDLSettings().cameraViewSettings;
  const scopeKey = laboratoryCameraViewKey("inst-camera");
  const depthDevice = {
    device_id: "scienceol:gemini-335",
    device_type: "v4l2.depth_camera",
    description: "Orbbec Gemini 335",
    online: true,
    actions: [],
    last_status: {
      device_id: "scienceol:gemini-335",
      timestamp: 1000,
      properties: {
        depth_available: true,
        ir_available: true,
        color_available: true,
      },
    },
  };

  settings.write(scopeKey, "scienceol:gemini-335", { channel: "depth" });

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(
        <CameraViewSettingsProvider settings={settings}>
          <CameraPlayback
            sourceId="scienceol:gemini-335"
            label="Orbbec Gemini 335"
            device={depthDevice}
          />
        </CameraViewSettingsProvider>,
      ),
    );
    const viewport = container.querySelector<HTMLElement>(
      '[data-slot="camera-playback-viewport"]',
    )!;
    expect(viewport.dataset.cameraChannel).toBe("depth");
    expect(playbackSpy).toHaveBeenLastCalledWith("scienceol:gemini-335:depth");

    await act(() => {
      settings.write(scopeKey, "scienceol:gemini-335", { channel: "color" });
    });
    await act(() =>
      root.render(
        <CameraViewSettingsProvider settings={settings}>
          <CameraPlayback
            sourceId="scienceol:gemini-335"
            label="Orbbec Gemini 335"
            device={{ ...depthDevice }}
          />
        </CameraViewSettingsProvider>,
      ),
    );
    expect(viewport.dataset.cameraChannel).toBe("color");
    expect(playbackSpy).toHaveBeenLastCalledWith("scienceol:gemini-335:color");
  } finally {
    await act(() => root.unmount());
  }
});

it("handles non-object device properties in resolveDepthCameraChannels without throwing", () => {
  for (const badProps of [null, "text", 123, ["a"]]) {
    expect(
      resolveDepthCameraChannels({
        device_type: "v4l2.depth_camera",
        last_status: {
          properties: badProps as unknown as Record<string, unknown>,
        },
      }),
    ).toEqual(["depth", "ir", "color"]);
    expect(
      resolveDepthCameraChannels({
        device_type: "onvif_camera_ptz",
        last_status: {
          properties: badProps as unknown as Record<string, unknown>,
        },
      }),
    ).toEqual([]);
  }
});

it("propagates external camera view subscription updates and isolates separate providers", async () => {
  const firstSettings = createMemoryOpenSDLSettings().cameraViewSettings;
  const secondSettings = createMemoryOpenSDLSettings().cameraViewSettings;
  const scopeKey = laboratoryCameraViewKey("inst-camera");
  firstSettings.write(scopeKey, "cam1", { rotation: 90 });
  secondSettings.write(scopeKey, "cam1", { rotation: 270 });

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(
        <>
          <CameraViewSettingsProvider settings={firstSettings}>
            <div data-provider="first">
              <CameraPlayback sourceId="cam1" label="Cam 1" />
            </div>
          </CameraViewSettingsProvider>
          <CameraViewSettingsProvider settings={secondSettings}>
            <div data-provider="second">
              <CameraPlayback sourceId="cam1" label="Cam 1" />
            </div>
          </CameraViewSettingsProvider>
        </>,
      ),
    );
    const firstViewport = container.querySelector<HTMLElement>(
      '[data-provider="first"] [data-slot="camera-playback-viewport"]',
    )!;
    const secondViewport = container.querySelector<HTMLElement>(
      '[data-provider="second"] [data-slot="camera-playback-viewport"]',
    )!;
    expect(firstViewport.dataset.cameraRotation).toBe("90");
    expect(secondViewport.dataset.cameraRotation).toBe("270");

    await act(() => {
      firstSettings.write(scopeKey, "cam1", { rotation: 180 });
    });
    expect(firstViewport.dataset.cameraRotation).toBe("180");
    expect(secondViewport.dataset.cameraRotation).toBe("270");
  } finally {
    await act(() => root.unmount());
  }
});

it("renders fps and latency in CameraPlayback overlay and CameraTile header only when live with available metrics", async () => {
  playbackState.status = "live";
  playbackState.metrics = { fps: 25, latencyMs: 42 };

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(
        <>
          <CameraPlayback sourceId="cam10" label="Cam 10" />
          <CameraTile camera={{ id: "cam10", description: "Cam 10" }} />
        </>,
      ),
    );
    const metricsNodes = container.querySelectorAll(
      '[data-slot="camera-playback-metrics"]',
    );
    expect(metricsNodes).toHaveLength(2);
    for (const node of metricsNodes) {
      expect(
        node.querySelector('[data-slot="camera-playback-fps"]')?.textContent,
      ).toBe("25 fps");
      expect(
        node.querySelector('[data-slot="camera-playback-latency"]')
          ?.textContent,
      ).toBe("latencyLabel 42 ms");
    }

    playbackState.metrics = { fps: null, latencyMs: 55 };
    await act(() =>
      root.render(<CameraPlayback sourceId="cam10" label="Cam 10" />),
    );
    expect(
      container.querySelector('[data-slot="camera-playback-fps"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-slot="camera-playback-latency"]')
        ?.textContent,
    ).toBe("latencyLabel 55 ms");

    playbackState.metrics = { fps: null, latencyMs: null };
    await act(() =>
      root.render(<CameraPlayback sourceId="cam10" label="Cam 10" />),
    );
    expect(
      container.querySelector('[data-slot="camera-playback-metrics"]'),
    ).toBeNull();

    playbackState.status = "connecting";
    playbackState.metrics = { fps: 25, latencyMs: 42 };
    await act(() =>
      root.render(<CameraPlayback sourceId="cam10" label="Cam 10" />),
    );
    expect(
      container.querySelector('[data-slot="camera-playback-metrics"]'),
    ).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
