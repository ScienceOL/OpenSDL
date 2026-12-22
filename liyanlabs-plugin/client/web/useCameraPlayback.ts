import { useEffect, useRef, useState } from "react";
import {
  CAMERA_PLAYBACK_STATS_INTERVAL_MS,
  EMPTY_CAMERA_PLAYBACK_METRICS,
  areCameraPlaybackMetricsEqual,
  extractCameraPlaybackMetrics,
  type CameraPlaybackMetrics,
  type CameraPlaybackStatsSample,
} from "../shared/core/cameraPlaybackMetrics";
import { callOpenSDLMediaOffer } from "../shared/core/opensdlClient";
import { useOpenSDL, type OpenSDLContext } from "../shared/runtime";

type CameraPlaybackStatus = "connecting" | "live" | "failed";

interface CameraPlaybackState {
  readonly context: OpenSDLContext;
  readonly sourceId: string;
  readonly revision: number;
  readonly status: CameraPlaybackStatus;
  readonly error: string | null;
  readonly metrics: CameraPlaybackMetrics;
}

function isPlaybackMatch(
  state: CameraPlaybackState | null,
  context: OpenSDLContext,
  sourceId: string | null,
  revision: number,
): state is CameraPlaybackState {
  return (
    sourceId !== null &&
    state !== null &&
    state.context === context &&
    state.sourceId === sourceId &&
    state.revision === revision
  );
}

function createStatsPoller(
  peer: RTCPeerConnection,
  onMetrics: (metrics: CameraPlaybackMetrics) => void,
) {
  let active = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let previousSample: CameraPlaybackStatsSample | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const poll = async () => {
    if (!active || typeof peer.getStats !== "function") {
      return;
    }
    try {
      const stats = await peer.getStats();
      if (!active) return;
      const extracted = extractCameraPlaybackMetrics(stats, previousSample);
      previousSample = extracted.nextSample;
      onMetrics(extracted.metrics);
    } catch {
      previousSample = null;
    } finally {
      if (active) {
        timer = setTimeout(() => {
          void poll();
        }, CAMERA_PLAYBACK_STATS_INTERVAL_MS);
      }
    }
  };

  return {
    start() {
      if (active) return;
      active = true;
      void poll();
    },
    stop() {
      active = false;
      previousSample = null;
      clearTimer();
    },
  };
}

function clearVideoTarget(target: HTMLVideoElement | null) {
  if (!target) return;
  target.onplaying = null;
  const stream = target.srcObject;
  if (typeof MediaStream !== "undefined" && stream instanceof MediaStream) {
    stream.getTracks().forEach((track) => track.stop());
  }
  target.srcObject = null;
}

export function useCameraPlayback(sourceId: string | null, revision: number) {
  const context = useOpenSDL();
  const video = useRef<HTMLVideoElement>(null);
  const [playback, setPlayback] = useState<CameraPlaybackState | null>(null);

  useEffect(() => {
    const target = video.current;
    if (!sourceId) {
      clearVideoTarget(target);
      return;
    }
    const controller = new AbortController();
    const peer = new RTCPeerConnection();
    const statsPoller = createStatsPoller(peer, (nextMetrics) => {
      if (controller.signal.aborted) return;
      setPlayback((current) => {
        if (
          !isPlaybackMatch(current, context, sourceId, revision) ||
          current.status !== "live"
        ) {
          return current;
        }
        if (areCameraPlaybackMetricsEqual(current.metrics, nextMetrics)) {
          return current;
        }
        return { ...current, metrics: nextMetrics };
      });
    });
    const fail = (reason: unknown) => {
      if (controller.signal.aborted) return;
      statsPoller.stop();
      setPlayback({
        context,
        sourceId,
        revision,
        status: "failed",
        error: reason instanceof Error ? reason.message : String(reason),
        metrics: EMPTY_CAMERA_PLAYBACK_METRICS,
      });
    };
    peer.ontrack = (event) => {
      if (controller.signal.aborted || !target) return;
      target.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    };
    peer.onconnectionstatechange = () => {
      if (
        peer.connectionState === "failed" ||
        peer.connectionState === "disconnected"
      ) {
        fail(new Error("Camera connection unavailable"));
      }
    };
    if (target) {
      target.onplaying = () => {
        if (!controller.signal.aborted) {
          setPlayback((current) => {
            if (
              isPlaybackMatch(current, context, sourceId, revision) &&
              current.status === "live"
            ) {
              return current;
            }
            return {
              context,
              sourceId,
              revision,
              status: "live",
              error: null,
              metrics: EMPTY_CAMERA_PLAYBACK_METRICS,
            };
          });
          statsPoller.start();
        }
      };
    }
    void (async () => {
      peer.addTransceiver("video", { direction: "recvonly" });
      await peer.setLocalDescription(await peer.createOffer());
      await new Promise<void>((resolve) => {
        if (peer.iceGatheringState === "complete") {
          resolve();
          return;
        }
        const finish = () => {
          clearTimeout(timer);
          peer.removeEventListener("icegatheringstatechange", changed);
          controller.signal.removeEventListener("abort", finish);
          resolve();
        };
        const changed = () => {
          if (peer.iceGatheringState === "complete") finish();
        };
        const timer = setTimeout(finish, 5000);
        peer.addEventListener("icegatheringstatechange", changed);
        controller.signal.addEventListener("abort", finish, { once: true });
        if (controller.signal.aborted) finish();
      });
      if (controller.signal.aborted) return;
      const answer = await callOpenSDLMediaOffer(
        context,
        sourceId,
        peer.localDescription?.sdp ?? "",
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) {
        await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
      }
    })().catch(fail);
    return () => {
      controller.abort();
      statsPoller.stop();
      peer.ontrack = null;
      peer.onconnectionstatechange = null;
      peer.close();
      clearVideoTarget(target);
      setPlayback(null);
    };
  }, [context, sourceId, revision]);

  const isCurrentPlayback = isPlaybackMatch(
    playback,
    context,
    sourceId,
    revision,
  );
  const status: CameraPlaybackStatus = isCurrentPlayback
    ? playback.status
    : "connecting";
  const error = isCurrentPlayback ? (playback.error ?? "") : "";
  const metrics = isCurrentPlayback
    ? playback.metrics
    : EMPTY_CAMERA_PLAYBACK_METRICS;
  return { video, status, error, metrics };
}
