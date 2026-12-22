// @vitest-environment jsdom
import { act, type ReactNode } from "react";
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
  resetCameraViewFallbackStore,
} from "../shared/core/cameraViewPreferences";
import { LaboratoryCamera } from "./LaboratoryCamera";

const fixture = vi.hoisted(() => ({
  call: vi.fn(),
  webViewHtml: "" as string,
  webViewOnMessage: null as
    | ((event: { nativeEvent: { data: string } }) => void)
    | null,
}));

const mockContext = {
  identity: "native-lab",
  installationId: "native-lab",
  scopeId: personalScopeId("native-lab"),
  access: createPersonalClientModuleAccess(),
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

vi.mock("../shared/runtime", () => ({
  useOpenSDL: () => mockContext,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      fallback ?? key.split(".").at(-1) ?? key,
  }),
}));

vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove() {} }),
  },
  Text: ({
    children,
    accessibilityRole,
  }: {
    children: ReactNode;
    accessibilityRole?: string;
  }) => <span role={accessibilityRole}>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Image: ({
    source,
    accessibilityLabel,
  }: {
    source: { uri: string };
    accessibilityLabel?: string;
  }) => <img src={source.uri} alt={accessibilityLabel} />,
}));

vi.mock("@liyanlabs/plugin-ui", () => ({
  spacing: { md: 12 },
  useThemeColors: () => ({ colors: { textTertiary: "#888" } }),
  WebView: ({
    source,
    onMessage,
  }: {
    source?: { html?: string };
    onMessage?: (event: { nativeEvent: { data: string } }) => void;
  }) => {
    fixture.webViewHtml = source?.html ?? "";
    fixture.webViewOnMessage = onMessage ?? null;
    return <div data-testid="native-webview" />;
  },
  Button: ({
    children,
    onPress,
    disabled,
    fullWidth = true,
    variant,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    fullWidth?: boolean;
    variant?: string;
    accessibilityLabel?: string;
  }) => (
    <button
      type="button"
      disabled={disabled}
      data-full-width={String(fullWidth)}
      data-variant={variant}
      aria-label={accessibilityLabel}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fixture.call.mockReset();
  fixture.webViewHtml = "";
  fixture.webViewOnMessage = null;
  resetCameraViewFallbackStore();
});

function findButton(root: ParentNode, match: string): HTMLButtonElement {
  const button = [...root.querySelectorAll("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === match ||
      candidate.textContent?.trim() === match,
  );
  expect(button, `button "${match}"`).toBeDefined();
  return button!;
}

it("renders compact panel controls with wrapped buttons, distinct expanded state, and isolated snapshot errors", async () => {
  const settings = createMemoryOpenSDLSettings().cameraViewSettings;
  const depthDevice = {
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
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  let watching = true;
  const render = async () => {
    await act(async () => {
      root.render(
        <CameraViewSettingsProvider settings={settings}>
          <LaboratoryCamera
            sourceId="scienceol:gemini-335"
            device={depthDevice}
            label="Orbbec Gemini 335"
            online
            canSnapshot
            compact
            playback={{
              watching,
              onWatchChange: (next) => {
                watching = next;
              },
            }}
          />
        </CameraViewSettingsProvider>,
      );
    });
  };

  try {
    await render();
    const settingsBtn = findButton(container, "panelSettings");
    expect(settingsBtn.dataset.variant).toBe("secondary");
    expect(
      container.querySelector('[data-testid="native-webview"]'),
    ).not.toBeNull();

    await act(async () => settingsBtn.click());
    expect(settingsBtn.dataset.variant).toBe("primary");

    for (const label of [
      "Snapshot",
      "channel_depth",
      "channel_ir",
      "channel_color",
      "mirrorHorizontal",
      "flipVertical",
      "rotate",
    ]) {
      expect(findButton(container, label).dataset.fullWidth).toBe("false");
    }

    await act(async () => findButton(container, "mirrorHorizontal").click());
    expect(settingsBtn.textContent).toContain("•");
    await act(async () => settingsBtn.click());
    expect(settingsBtn.dataset.variant).toBe("secondary");
    expect(settingsBtn.textContent).toContain("•");

    await act(async () => settingsBtn.click());
    fixture.call.mockRejectedValueOnce(new Error("Camera busy"));
    await act(async () => findButton(container, "Snapshot").click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Camera busy",
    );
    expect(
      container.querySelector('[data-testid="native-webview"]'),
    ).not.toBeNull();
    expect(findButton(container, "Snapshot").disabled).toBe(false);

    let resolvePending!: (value: { data_url: string }) => void;
    fixture.call.mockImplementationOnce(
      () =>
        new Promise<{ data_url: string }>((resolve) => {
          resolvePending = resolve;
        }),
    );
    await act(async () => findButton(container, "Snapshot").click());
    expect(findButton(container, "Snapshot").disabled).toBe(true);

    await act(async () => findButton(container, "channel_ir").click());
    expect(findButton(container, "Snapshot").disabled).toBe(false);

    await act(async () => {
      resolvePending({ data_url: "data:image/jpeg;base64,c3RhbGU=" });
    });
    expect(container.querySelector("img")).toBeNull();

    fixture.call.mockResolvedValueOnce({
      data_url: "data:image/jpeg;base64,fresh-ir",
    });
    await act(async () => findButton(container, "Snapshot").click());
    expect(fixture.call).toHaveBeenLastCalledWith(
      "camera.snapshot",
      { source_id: "scienceol:gemini-335:ir" },
      { signal: expect.any(AbortSignal) },
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/jpeg;base64,fresh-ir",
    );
    await act(async () => findButton(container, "closeSnapshot").click());
    expect(container.querySelector("img")).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
it("auto-plays standalone camera details on mount and lets the user pause and resume", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <LaboratoryCamera
          sourceId="gamma:cam131"
          label="Bench camera"
          online
          canSnapshot
        />,
      );
    });
    expect(
      container.querySelector('[data-testid="native-webview"]'),
    ).not.toBeNull();
    await act(async () => findButton(container, "stopWatching").click());
    expect(
      container.querySelector('[data-testid="native-webview"]'),
    ).toBeNull();
    await act(async () => findButton(container, "watch").click());
    expect(
      container.querySelector('[data-testid="native-webview"]'),
    ).not.toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});

it("renders fps and latency from native WebView stats and resets them when switching channels", async () => {
  const settings = createMemoryOpenSDLSettings().cameraViewSettings;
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
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <CameraViewSettingsProvider settings={settings}>
          <LaboratoryCamera
            sourceId="scienceol:gemini-335"
            device={depthDevice}
            label="Orbbec Gemini 335"
            online
            canSnapshot={false}
          />
        </CameraViewSettingsProvider>,
      );
    });
    expect(fixture.webViewOnMessage).not.toBeNull();
    await act(async () => {
      fixture.webViewOnMessage?.({
        nativeEvent: { data: JSON.stringify({ state: "playing" }) },
      });
    });
    await act(async () => {
      fixture.webViewOnMessage?.({
        nativeEvent: {
          data: JSON.stringify({
            stats: [
              [
                "video-1",
                {
                  id: "video-1",
                  type: "inbound-rtp",
                  kind: "video",
                  timestamp: 1000,
                  framesPerSecond: 24,
                  framesDecoded: 48,
                  jitterBufferDelay: 1.92,
                  jitterBufferEmittedCount: 48,
                  totalDecodeTime: 0.144,
                },
              ],
              [
                "pair-1",
                {
                  id: "pair-1",
                  type: "candidate-pair",
                  state: "succeeded",
                  nominated: true,
                  currentRoundTripTime: 0.02,
                },
              ],
            ],
          }),
        },
      });
    });
    expect(container.textContent).toContain(
      "live · 24 fps · latencyLabel 53 ms",
    );

    await act(async () => findButton(container, "channel_ir").click());
    expect(container.textContent).not.toContain("24 fps");
    expect(container.textContent).not.toContain("53 ms");
  } finally {
    await act(() => root.unmount());
  }
});

it("executes the embedded native WebView player script to filter WebRTC stats and stop polling on pagehide", async () => {
  vi.useFakeTimers();
  const posted: string[] = [];
  const videoNode = document.createElement("video");
  document.body.appendChild(videoNode);
  const getStats = vi.fn(async () => {
    const stats = new Map<string, unknown>();
    for (let index = 0; index < 70; index += 1) {
      stats.set(`failed-pair-${index}`, {
        id: `failed-pair-${index}`,
        type: "candidate-pair",
        state: "failed",
      });
    }
    stats.set("audio-in", {
      id: "audio-in",
      type: "inbound-rtp",
      kind: "audio",
      timestamp: 1000,
      framesDecoded: 500,
    });
    stats.set("video-in", {
      id: "video-in",
      type: "inbound-rtp",
      kind: "video",
      timestamp: 1000,
      framesPerSecond: 25,
      framesDecoded: 50,
      jitterBufferDelay: 1.5,
      jitterBufferEmittedCount: 50,
    });
    stats.set("pair-active", {
      id: "pair-active",
      type: "candidate-pair",
      state: "succeeded",
      nominated: true,
      currentRoundTripTime: 0.02,
    });
    return stats;
  });
  class MockPeerConnection {
    iceGatheringState = "complete";
    connectionState = "connected";
    localDescription: RTCSessionDescriptionInit | null = null;
    ontrack: ((event: RTCTrackEvent) => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    addTransceiver = vi.fn();
    createOffer = vi.fn(async () => ({ type: "offer", sdp: "v=0-native" }));
    setLocalDescription = vi.fn(async (desc: RTCSessionDescriptionInit) => {
      this.localDescription = desc;
    });
    setRemoteDescription = vi.fn(async () => {});
    getStats = getStats;
    close = vi.fn();
  }
  vi.stubGlobal("RTCPeerConnection", MockPeerConnection);
  const nativeWindow = window as unknown as {
    ReactNativeWebView?: { postMessage: (message: string) => void };
  };
  nativeWindow.ReactNativeWebView = {
    postMessage: (message: string) => {
      posted.push(message);
      fixture.webViewOnMessage?.({ nativeEvent: { data: message } });
    },
  };
  fixture.call.mockResolvedValue({ sdp: "v=0-answer" });

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <LaboratoryCamera
          sourceId="gamma:cam10"
          label="Cam 10"
          online
          canSnapshot={false}
        />,
      );
    });
    const scriptMatch = fixture.webViewHtml.match(
      /<script>([\s\S]*)<\/script>/,
    );
    expect(scriptMatch).not.toBeNull();
    await act(async () => {
      new Function(scriptMatch![1])();
      await Promise.resolve();
    });
    expect(getStats).not.toHaveBeenCalled();

    await act(async () => {
      videoNode.onplaying?.(new Event("playing"));
      await Promise.resolve();
    });
    expect(getStats).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain(
      "live · 25 fps · latencyLabel 40 ms",
    );
    const statsMessage = posted
      .map((entry) => JSON.parse(entry) as Record<string, unknown>)
      .find((entry) => "stats" in entry);
    expect(Array.isArray(statsMessage?.stats)).toBe(true);
    expect((statsMessage?.stats as unknown[]).length).toBe(2);

    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(getStats).toHaveBeenCalledTimes(1);
  } finally {
    delete nativeWindow.ReactNativeWebView;
    videoNode.remove();
    await act(() => root.unmount());
  }
});
