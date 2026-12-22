// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  createTestPreferences,
  createTestToolAdapter,
} from "../shared/__fixtures__/clientModuleContextFixture";
import { useCameraPlayback } from "./useCameraPlayback";

const runtimeFixture = vi.hoisted(() => {
  const call = vi.fn();
  return {
    call,
  };
});

const mockOpenSDLContext = {
  ...createTestToolAdapter((operation, args, options) =>
    runtimeFixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

vi.mock("../shared/runtime", () => ({
  useOpenSDL: () => mockOpenSDLContext,
}));

interface MockPeerInstance {
  closed: boolean;
  onconnectionstatechange: (() => void) | null;
  connectionState: string;
  addTransceiver: ReturnType<typeof vi.fn>;
  createOffer: ReturnType<typeof vi.fn>;
  setLocalDescription: ReturnType<typeof vi.fn>;
  setRemoteDescription: ReturnType<typeof vi.fn>;
  getStats: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

afterEach(() => {
  vi.useRealTimers();
  runtimeFixture.call.mockReset();
  vi.unstubAllGlobals();
});

function installMockRTCPeerConnection(): MockPeerInstance[] {
  const peers: MockPeerInstance[] = [];
  class MockRTCPeerConnection {
    closed = false;
    iceGatheringState = "complete";
    connectionState = "connected";
    localDescription: RTCSessionDescriptionInit | null = null;
    ontrack: ((event: RTCTrackEvent) => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    addTransceiver = vi.fn();
    createOffer = vi.fn(async () => ({ type: "offer", sdp: "v=0-offer" }));
    setLocalDescription = vi.fn(async (desc: RTCSessionDescriptionInit) => {
      this.localDescription = desc;
    });
    setRemoteDescription = vi.fn(async () => {});
    getStats = vi.fn(async () => new Map<string, unknown>());
    addEventListener = vi.fn();
    removeEventListener = vi.fn();
    close = vi.fn(() => {
      this.closed = true;
    });

    constructor() {
      peers.push(this);
    }
  }
  vi.stubGlobal("RTCPeerConnection", MockRTCPeerConnection);
  return peers;
}

it("closes RTCPeerConnection when sourceId becomes null and reconnects when visible again", async () => {
  const peers = installMockRTCPeerConnection();
  runtimeFixture.call.mockResolvedValue({ sdp: "v=0-answer" });

  function Probe({ sourceId }: { sourceId: string | null }) {
    const { video, status } = useCameraPlayback(sourceId, 0);
    return <video ref={video} data-status={status} />;
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<Probe sourceId={null} />);
    });
    expect(peers).toHaveLength(0);
    expect(runtimeFixture.call).not.toHaveBeenCalled();

    await act(async () => {
      root.render(<Probe sourceId="cam131" />);
    });
    expect(peers).toHaveLength(1);
    expect(peers[0].closed).toBe(false);
    expect(runtimeFixture.call).toHaveBeenCalledTimes(1);
    expect(runtimeFixture.call).toHaveBeenLastCalledWith(
      "camera.offer",
      { source_id: "cam131", sdp: "v=0-offer" },
      { signal: expect.any(AbortSignal) },
    );
    const videoElement = container.querySelector("video")!;
    await act(() => {
      videoElement.onplaying?.(new Event("playing"));
    });
    expect(videoElement.dataset.status).toBe("live");

    await act(async () => {
      root.render(<Probe sourceId={null} />);
    });
    expect(peers).toHaveLength(1);
    expect(peers[0].closed).toBe(true);
    expect(runtimeFixture.call).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<Probe sourceId="cam131" />);
    });
    expect(peers).toHaveLength(2);
    expect(peers[1].closed).toBe(false);
    expect(runtimeFixture.call).toHaveBeenCalledTimes(2);
    expect(videoElement.dataset.status).toBe("connecting");
  } finally {
    await act(() => root.unmount());
  }
  expect(peers[1].closed).toBe(true);
});

it("resets status to connecting when switching A (live or failed) -> B (connecting) -> A", async () => {
  installMockRTCPeerConnection();
  runtimeFixture.call.mockResolvedValue({ sdp: "v=0-answer" });

  function Probe({ sourceId }: { sourceId: string | null }) {
    const { video, status, error } = useCameraPlayback(sourceId, 0);
    return <video ref={video} data-status={status} data-error={error} />;
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<Probe sourceId="cam-a" />);
    });
    const videoElement = container.querySelector("video")!;
    await act(() => {
      videoElement.onplaying?.(new Event("playing"));
    });
    expect(videoElement.dataset.status).toBe("live");

    await act(async () => {
      root.render(<Probe sourceId="cam-b" />);
    });
    expect(videoElement.dataset.status).toBe("connecting");

    await act(async () => {
      root.render(<Probe sourceId="cam-a" />);
    });
    expect(videoElement.dataset.status).toBe("connecting");
    expect(videoElement.dataset.error).toBe("");

    runtimeFixture.call.mockRejectedValueOnce(new Error("stream lost"));
    await act(async () => {
      root.render(<Probe sourceId="cam-c" />);
    });
    expect(videoElement.dataset.status).toBe("failed");
    expect(videoElement.dataset.error).toBe("stream lost");

    await act(async () => {
      root.render(<Probe sourceId="cam-b" />);
    });
    expect(videoElement.dataset.status).toBe("connecting");

    await act(async () => {
      root.render(<Probe sourceId="cam-c" />);
    });
    expect(videoElement.dataset.status).toBe("connecting");
    expect(videoElement.dataset.error).toBe("");
  } finally {
    await act(() => root.unmount());
  }
});

it("polls WebRTC stats while live, updates fps and latency, and stops polling on disconnect or switch", async () => {
  vi.useFakeTimers();
  const peers = installMockRTCPeerConnection();
  runtimeFixture.call.mockResolvedValue({ sdp: "v=0-answer" });

  function Probe({ sourceId }: { sourceId: string | null }) {
    const { video, status, metrics } = useCameraPlayback(sourceId, 0);
    return (
      <video
        ref={video}
        data-status={status}
        data-fps={metrics.fps === null ? "" : String(metrics.fps)}
        data-latency={
          metrics.latencyMs === null ? "" : String(metrics.latencyMs)
        }
      />
    );
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<Probe sourceId="cam10" />);
    });
    expect(peers[0].getStats).not.toHaveBeenCalled();

    peers[0].getStats
      .mockResolvedValueOnce(
        new Map<string, unknown>([
          [
            "video-1",
            {
              id: "video-1",
              type: "inbound-rtp",
              kind: "video",
              timestamp: 1000,
              framesPerSecond: 25,
              framesDecoded: 50,
              jitterBufferDelay: 1.5,
              jitterBufferEmittedCount: 50,
              totalDecodeTime: 0.25,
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
        ]),
      )
      .mockResolvedValueOnce(
        new Map<string, unknown>([
          [
            "video-1",
            {
              id: "video-1",
              type: "inbound-rtp",
              kind: "video",
              timestamp: 2000,
              framesPerSecond: 30,
              framesDecoded: 80,
              jitterBufferDelay: 3.3,
              jitterBufferEmittedCount: 80,
              totalDecodeTime: 0.4,
            },
          ],
          [
            "pair-1",
            {
              id: "pair-1",
              type: "candidate-pair",
              state: "succeeded",
              nominated: true,
              currentRoundTripTime: 0.03,
            },
          ],
        ]),
      );

    const videoElement = container.querySelector("video")!;
    await act(async () => {
      videoElement.onplaying?.(new Event("playing"));
      await Promise.resolve();
    });
    expect(videoElement.dataset.status).toBe("live");
    expect(videoElement.dataset.fps).toBe("25");
    expect(videoElement.dataset.latency).toBe("45");
    expect(peers[0].getStats).toHaveBeenCalledTimes(1);

    await act(async () => {
      videoElement.onplaying?.(new Event("playing"));
      await Promise.resolve();
    });
    expect(peers[0].getStats).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(peers[0].getStats).toHaveBeenCalledTimes(2);
    expect(videoElement.dataset.fps).toBe("30");
    expect(videoElement.dataset.latency).toBe("80");

    await act(async () => {
      peers[0].connectionState = "disconnected";
      peers[0].onconnectionstatechange?.();
    });
    expect(videoElement.dataset.status).toBe("failed");
    expect(videoElement.dataset.fps).toBe("");
    expect(videoElement.dataset.latency).toBe("");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(peers[0].getStats).toHaveBeenCalledTimes(2);
  } finally {
    await act(() => root.unmount());
  }
});

it("does not reschedule stats polling when the peer fails while getStats is in flight", async () => {
  vi.useFakeTimers();
  const peers = installMockRTCPeerConnection();
  runtimeFixture.call.mockResolvedValue({ sdp: "v=0-answer" });

  let resolveInFlightStats!: (value: Map<string, unknown>) => void;

  function Probe() {
    const { video, status, metrics } = useCameraPlayback("cam53", 0);
    return (
      <video
        ref={video}
        data-status={status}
        data-fps={metrics.fps === null ? "" : String(metrics.fps)}
      />
    );
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<Probe />);
    });
    peers[0].getStats.mockImplementationOnce(
      () =>
        new Promise<Map<string, unknown>>((resolve) => {
          resolveInFlightStats = resolve;
        }),
    );
    const videoElement = container.querySelector("video")!;
    await act(async () => {
      videoElement.onplaying?.(new Event("playing"));
    });
    expect(peers[0].getStats).toHaveBeenCalledTimes(1);

    await act(async () => {
      peers[0].connectionState = "failed";
      peers[0].onconnectionstatechange?.();
    });
    await act(async () => {
      resolveInFlightStats(
        new Map<string, unknown>([
          [
            "video-1",
            {
              id: "video-1",
              type: "inbound-rtp",
              kind: "video",
              timestamp: 1000,
              framesPerSecond: 25,
            },
          ],
        ]),
      );
      await Promise.resolve();
    });
    expect(videoElement.dataset.status).toBe("failed");
    expect(videoElement.dataset.fps).toBe("");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(peers[0].getStats).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});
