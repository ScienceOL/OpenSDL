import { describe, expect, it } from "vitest";
import {
  EMPTY_CAMERA_PLAYBACK_METRICS,
  areCameraPlaybackMetricsEqual,
  extractCameraPlaybackMetrics,
  formatCameraPlaybackMetrics,
  parseCameraPlaybackStatsEntries,
} from "./cameraPlaybackMetrics";

function statsMap(entries: Record<string, Record<string, unknown>>) {
  return new Map<string, unknown>(Object.entries(entries));
}

describe("cameraPlaybackMetrics", () => {
  it("computes fps and windowed latency from active video inbound-rtp and selected candidate pair", () => {
    const firstReport = statsMap({
      "audio-in": {
        id: "audio-in",
        type: "inbound-rtp",
        kind: "audio",
        timestamp: 1000,
        framesDecoded: 999,
      },
      "video-inactive": {
        id: "video-inactive",
        type: "inbound-rtp",
        kind: "video",
        timestamp: 1000,
        framesDecoded: 0,
        bytesReceived: 0,
      },
      "video-active": {
        id: "video-active",
        type: "inbound-rtp",
        kind: "video",
        timestamp: 1000,
        framesPerSecond: 24.6,
        framesDecoded: 100,
        jitterBufferDelay: 4.0,
        jitterBufferEmittedCount: 100,
        totalDecodeTime: 0.5,
      },
      "transport-0": {
        id: "transport-0",
        type: "transport",
        selectedCandidatePairId: "pair-selected",
      },
      "pair-other": {
        id: "pair-other",
        type: "candidate-pair",
        state: "succeeded",
        nominated: true,
        currentRoundTripTime: 0.2,
      },
      "pair-selected": {
        id: "pair-selected",
        type: "candidate-pair",
        state: "succeeded",
        nominated: true,
        currentRoundTripTime: 0.024,
      },
    });

    const first = extractCameraPlaybackMetrics(firstReport, null);
    expect(first.metrics).toEqual({
      fps: 25,
      latencyMs: 57,
    });

    const secondReport = statsMap({
      "video-active": {
        id: "video-active",
        type: "inbound-rtp",
        kind: "video",
        timestamp: 2000,
        framesPerSecond: 25,
        framesDecoded: 125,
        jitterBufferDelay: 6.5,
        jitterBufferEmittedCount: 125,
        totalDecodeTime: 0.75,
      },
      "transport-0": {
        id: "transport-0",
        type: "transport",
        selectedCandidatePairId: "pair-selected",
      },
      "pair-selected": {
        id: "pair-selected",
        type: "candidate-pair",
        state: "succeeded",
        nominated: true,
        currentRoundTripTime: 0.02,
      },
    });

    const second = extractCameraPlaybackMetrics(secondReport, first.nextSample);
    expect(second.metrics).toEqual({
      fps: 25,
      latencyMs: 120,
    });
  });

  it("derives fps from framesDecoded delta when framesPerSecond is absent or transiently zero at startup", () => {
    const baseline = extractCameraPlaybackMetrics(
      statsMap({
        "video-1": {
          id: "video-1",
          type: "inbound-rtp",
          kind: "video",
          timestamp: 1000,
          framesPerSecond: 0,
          framesDecoded: 10,
        },
      }),
      null,
    );
    expect(baseline.metrics).toEqual(EMPTY_CAMERA_PLAYBACK_METRICS);

    const activeStartup = extractCameraPlaybackMetrics(
      statsMap({
        "video-1": {
          id: "video-1",
          type: "inbound-rtp",
          kind: "video",
          timestamp: 2000,
          framesPerSecond: 0,
          framesDecoded: 28,
        },
      }),
      baseline.nextSample,
    );
    expect(activeStartup.metrics).toEqual({ fps: 18, latencyMs: null });

    const missingFpsField = extractCameraPlaybackMetrics(
      statsMap({
        "video-1": {
          id: "video-1",
          type: "inbound-rtp",
          kind: "video",
          timestamp: 4000,
          framesDecoded: 29,
        },
      }),
      activeStartup.nextSample,
    );
    expect(missingFpsField.metrics).toEqual({ fps: 0.5, latencyMs: null });

    const stalled = extractCameraPlaybackMetrics(
      statsMap({
        "video-1": {
          id: "video-1",
          type: "inbound-rtp",
          kind: "video",
          timestamp: 5000,
          framesPerSecond: 0,
          framesDecoded: 29,
        },
      }),
      missingFpsField.nextSample,
    );
    expect(stalled.metrics).toEqual({ fps: 0, latencyMs: null });
  });

  it("falls back to nominated/succeeded candidate pair or remote-outbound-rtp and preserves unavailable latency", () => {
    const nominatedFallback = extractCameraPlaybackMetrics(
      statsMap({
        "pair-failed": {
          id: "pair-failed",
          type: "candidate-pair",
          state: "failed",
          nominated: true,
          currentRoundTripTime: 0.5,
        },
        "pair-succeeded": {
          id: "pair-succeeded",
          type: "candidate-pair",
          state: "succeeded",
          nominated: false,
          currentRoundTripTime: 0.08,
        },
        "pair-nominated": {
          id: "pair-nominated",
          type: "candidate-pair",
          state: "succeeded",
          nominated: true,
          currentRoundTripTime: 0.036,
        },
      }),
      null,
    );
    expect(nominatedFallback.metrics).toEqual({ fps: null, latencyMs: 18 });

    const remoteFallback = extractCameraPlaybackMetrics(
      statsMap({
        "video-1": {
          id: "video-1",
          type: "inbound-rtp",
          mediaType: "video",
          remoteId: "remote-1",
          timestamp: 1000,
          framesPerSecond: 15,
          framesDecoded: 15,
          totalDecodeTime: 0.03,
        },
        "remote-1": {
          id: "remote-1",
          type: "remote-outbound-rtp",
          kind: "video",
          roundTripTime: 0.04,
        },
      }),
      null,
    );
    expect(remoteFallback.metrics).toEqual({ fps: 15, latencyMs: 22 });

    const decodeOnly = extractCameraPlaybackMetrics(
      statsMap({
        "video-1": {
          id: "video-1",
          type: "inbound-rtp",
          kind: "video",
          timestamp: 1000,
          framesPerSecond: 30,
          framesDecoded: 30,
          totalDecodeTime: 0.06,
        },
      }),
      null,
    );
    expect(decodeOnly.metrics).toEqual({ fps: 30, latencyMs: null });
  });

  it("handles counter resets and parses bounded bridge stats entries safely", () => {
    const first = extractCameraPlaybackMetrics(
      statsMap({
        "video-1": {
          id: "video-1",
          type: "inbound-rtp",
          kind: "video",
          timestamp: 1000,
          framesDecoded: 200,
          jitterBufferDelay: 10,
          jitterBufferEmittedCount: 200,
        },
      }),
      null,
    );
    const resetStream = extractCameraPlaybackMetrics(
      statsMap({
        "video-1": {
          id: "video-1",
          type: "inbound-rtp",
          kind: "video",
          timestamp: 2000,
          framesPerSecond: 20,
          framesDecoded: 10,
          jitterBufferDelay: 0.3,
          jitterBufferEmittedCount: 10,
        },
      }),
      first.nextSample,
    );
    expect(resetStream.metrics).toEqual({ fps: 20, latencyMs: 30 });

    expect(parseCameraPlaybackStatsEntries(null)).toBeNull();
    expect(parseCameraPlaybackStatsEntries([])).toBeNull();
    expect(
      parseCameraPlaybackStatsEntries([
        ["", {}],
        ["bad", null],
      ]),
    ).toBeNull();
    const parsed = parseCameraPlaybackStatsEntries([
      ["video-1", { id: "video-1", type: "inbound-rtp", kind: "video" }],
    ]);
    expect(parsed?.size).toBe(1);
    expect(
      areCameraPlaybackMetricsEqual(
        { fps: 25, latencyMs: 42 },
        { fps: 25, latencyMs: 42 },
      ),
    ).toBe(true);
    expect(
      formatCameraPlaybackMetrics(EMPTY_CAMERA_PLAYBACK_METRICS, "延迟"),
    ).toBeNull();
    expect(
      formatCameraPlaybackMetrics({ fps: 25, latencyMs: 42 }, "延迟"),
    ).toEqual({
      fps: "25 fps",
      latency: "延迟 42 ms",
    });
  });
});
