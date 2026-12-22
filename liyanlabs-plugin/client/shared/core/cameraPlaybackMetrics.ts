export const CAMERA_PLAYBACK_STATS_INTERVAL_MS = 1000;
export const CAMERA_PLAYBACK_BRIDGE_STATS_LIMIT = 64;
const MIN_FPS_WINDOW_MS = 250;
const INBOUND_ACTIVITY_FIELDS = [
  "framesDecoded",
  "bytesReceived",
  "packetsReceived",
] as const;

export interface CameraPlaybackMetrics {
  readonly fps: number | null;
  readonly latencyMs: number | null;
}

export const EMPTY_CAMERA_PLAYBACK_METRICS: CameraPlaybackMetrics =
  Object.freeze({
    fps: null,
    latencyMs: null,
  });

export interface CameraPlaybackStatsSample {
  readonly inboundId: string;
  readonly timestampMs: number;
  readonly framesDecoded: number | null;
  readonly jitterBufferDelaySeconds: number | null;
  readonly jitterBufferEmittedCount: number | null;
  readonly totalDecodeTimeSeconds: number | null;
}

export interface CameraPlaybackMetricsExtraction {
  readonly metrics: CameraPlaybackMetrics;
  readonly nextSample: CameraPlaybackStatsSample | null;
}

export interface FormattedCameraPlaybackMetrics {
  readonly fps: string | null;
  readonly latency: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function finiteNonNegative(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) {
    return null;
  }
  return value;
}

function isVideoReport(report: Record<string, unknown>): boolean {
  return report.kind === "video" || report.mediaType === "video";
}

function compareInboundActivity(
  candidate: Record<string, unknown>,
  current: Record<string, unknown>,
): number {
  for (const field of INBOUND_ACTIVITY_FIELDS) {
    const candidateValue = finiteNonNegative(candidate[field]) ?? -1;
    const currentValue = finiteNonNegative(current[field]) ?? -1;
    if (candidateValue !== currentValue) {
      return candidateValue - currentValue;
    }
  }
  return 0;
}

function readCandidatePairRtt(
  report: Record<string, unknown> | null,
): number | null {
  if (!report || report.type !== "candidate-pair") {
    return null;
  }
  return finiteNonNegative(report.currentRoundTripTime);
}

function readLinkedRemoteRtt(
  stats: ReadonlyMap<string, unknown>,
  activeInbound: Record<string, unknown> | null,
): number | null {
  const remoteId = nonEmptyString(activeInbound?.remoteId);
  if (remoteId === null) {
    return null;
  }
  const remoteReport = asRecord(stats.get(remoteId));
  if (!remoteReport || remoteReport.type !== "remote-outbound-rtp") {
    return null;
  }
  return finiteNonNegative(remoteReport.roundTripTime);
}

interface ScannedPlaybackStats {
  readonly activeInbound: Record<string, unknown> | null;
  readonly activeInboundKey: string | null;
  readonly roundTripTimeSeconds: number | null;
}

function scanCameraPlaybackStats(
  stats: ReadonlyMap<string, unknown>,
): ScannedPlaybackStats {
  let activeInbound: Record<string, unknown> | null = null;
  let activeInboundKey: string | null = null;
  let selectedRtt: number | null = null;
  let nominatedRtt: number | null = null;
  let succeededRtt: number | null = null;
  let fallbackRemoteRtt: number | null = null;

  for (const [entryId, entry] of stats.entries()) {
    const report = asRecord(entry);
    if (!report) continue;

    if (report.type === "inbound-rtp" && isVideoReport(report)) {
      if (
        activeInbound === null ||
        compareInboundActivity(report, activeInbound) > 0
      ) {
        activeInbound = report;
        activeInboundKey = nonEmptyString(entryId);
      }
      continue;
    }

    if (report.type === "transport") {
      if (selectedRtt !== null) continue;
      const pairId = nonEmptyString(report.selectedCandidatePairId);
      if (pairId !== null) {
        selectedRtt = readCandidatePairRtt(asRecord(stats.get(pairId)));
      }
      continue;
    }

    if (report.type === "candidate-pair") {
      if (report.state !== "succeeded") continue;
      const candidateRtt = finiteNonNegative(report.currentRoundTripTime);
      if (candidateRtt === null) continue;
      if (report.nominated === true) {
        if (nominatedRtt === null) {
          nominatedRtt = candidateRtt;
        }
      } else if (succeededRtt === null) {
        succeededRtt = candidateRtt;
      }
      continue;
    }

    if (
      report.type === "remote-outbound-rtp" &&
      isVideoReport(report) &&
      fallbackRemoteRtt === null
    ) {
      fallbackRemoteRtt = finiteNonNegative(report.roundTripTime);
    }
  }

  const roundTripTimeSeconds =
    selectedRtt ??
    nominatedRtt ??
    succeededRtt ??
    readLinkedRemoteRtt(stats, activeInbound) ??
    fallbackRemoteRtt;

  return {
    activeInbound,
    activeInboundKey,
    roundTripTimeSeconds,
  };
}

export function parseCameraPlaybackStatsEntries(
  input: unknown,
): ReadonlyMap<string, unknown> | null {
  if (!Array.isArray(input) || input.length === 0) {
    return null;
  }
  const stats = new Map<string, unknown>();
  const limit = Math.min(input.length, CAMERA_PLAYBACK_BRIDGE_STATS_LIMIT);
  for (let index = 0; index < limit; index += 1) {
    const entry = input[index];
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const id = nonEmptyString(entry[0]);
    const report = asRecord(entry[1]);
    if (id !== null && report !== null) {
      stats.set(id, report);
    }
  }
  return stats.size > 0 ? stats : null;
}

function normalizeFps(rawFps: number): number {
  if (rawFps >= 1) {
    return Math.round(rawFps);
  }
  if (rawFps > 0) {
    return Math.round(rawFps * 10) / 10;
  }
  return 0;
}

function windowedAverageSeconds(
  currentTotal: number | null,
  previousTotal: number | null,
  currentCount: number | null,
  previousCount: number | null,
  sameStream: boolean,
): number | null {
  if (currentTotal === null || currentCount === null) {
    return null;
  }
  if (sameStream && previousTotal !== null && previousCount !== null) {
    const deltaCount = currentCount - previousCount;
    const deltaTotal = currentTotal - previousTotal;
    if (deltaCount > 0 && deltaTotal >= 0) {
      return deltaTotal / deltaCount;
    }
  }
  return currentCount > 0 ? currentTotal / currentCount : null;
}

function resolveFps(
  framesPerSecond: number | null,
  framesDecoded: number | null,
  timestampMs: number | null,
  previous: CameraPlaybackStatsSample | null,
  sameStream: boolean,
): number | null {
  const deltaMs =
    sameStream && previous !== null && timestampMs !== null
      ? timestampMs - previous.timestampMs
      : null;
  const deltaFrames =
    sameStream &&
    previous !== null &&
    framesDecoded !== null &&
    previous.framesDecoded !== null &&
    framesDecoded >= previous.framesDecoded
      ? framesDecoded - previous.framesDecoded
      : null;

  let rawFps: number | null = null;
  if (
    deltaFrames !== null &&
    deltaMs !== null &&
    deltaMs >= MIN_FPS_WINDOW_MS
  ) {
    rawFps =
      framesPerSecond !== null && (framesPerSecond > 0 || deltaFrames === 0)
        ? framesPerSecond
        : (deltaFrames * 1000) / deltaMs;
  } else if (framesPerSecond !== null && framesPerSecond > 0) {
    rawFps = framesPerSecond;
  }

  return rawFps !== null ? normalizeFps(rawFps) : null;
}

export function extractCameraPlaybackMetrics(
  stats: ReadonlyMap<string, unknown>,
  previous: CameraPlaybackStatsSample | null,
): CameraPlaybackMetricsExtraction {
  const { activeInbound, activeInboundKey, roundTripTimeSeconds } =
    scanCameraPlaybackStats(stats);
  if (activeInbound === null && roundTripTimeSeconds === null) {
    return {
      metrics: EMPTY_CAMERA_PLAYBACK_METRICS,
      nextSample: null,
    };
  }

  const inboundId = nonEmptyString(activeInbound?.id) ?? activeInboundKey;
  const timestampMs = finiteNonNegative(activeInbound?.timestamp);
  const framesPerSecond = finiteNonNegative(activeInbound?.framesPerSecond);
  const framesDecoded = finiteNonNegative(activeInbound?.framesDecoded);
  const jitterBufferDelaySeconds = finiteNonNegative(
    activeInbound?.jitterBufferDelay,
  );
  const jitterBufferEmittedCount = finiteNonNegative(
    activeInbound?.jitterBufferEmittedCount,
  );
  const totalDecodeTimeSeconds = finiteNonNegative(
    activeInbound?.totalDecodeTime,
  );

  const sameStream =
    previous !== null &&
    inboundId !== null &&
    timestampMs !== null &&
    previous.inboundId === inboundId &&
    timestampMs > previous.timestampMs;

  const fps = resolveFps(
    framesPerSecond,
    framesDecoded,
    timestampMs,
    previous,
    sameStream,
  );

  const oneWayNetworkSeconds =
    roundTripTimeSeconds !== null ? roundTripTimeSeconds / 2 : null;
  const jitterBufferSeconds = windowedAverageSeconds(
    jitterBufferDelaySeconds,
    previous?.jitterBufferDelaySeconds ?? null,
    jitterBufferEmittedCount,
    previous?.jitterBufferEmittedCount ?? null,
    sameStream,
  );
  const decodeSeconds = windowedAverageSeconds(
    totalDecodeTimeSeconds,
    previous?.totalDecodeTimeSeconds ?? null,
    framesDecoded,
    previous?.framesDecoded ?? null,
    sameStream,
  );

  const latencyMs =
    oneWayNetworkSeconds !== null || jitterBufferSeconds !== null
      ? Math.round(
          ((oneWayNetworkSeconds ?? 0) +
            (jitterBufferSeconds ?? 0) +
            (decodeSeconds ?? 0)) *
            1000,
        )
      : null;

  const nextSample: CameraPlaybackStatsSample | null =
    inboundId !== null && timestampMs !== null
      ? {
          inboundId,
          timestampMs,
          framesDecoded,
          jitterBufferDelaySeconds,
          jitterBufferEmittedCount,
          totalDecodeTimeSeconds,
        }
      : null;

  return {
    metrics: {
      fps,
      latencyMs,
    },
    nextSample,
  };
}

export function areCameraPlaybackMetricsEqual(
  first: CameraPlaybackMetrics,
  second: CameraPlaybackMetrics,
): boolean {
  return first.fps === second.fps && first.latencyMs === second.latencyMs;
}

export function formatCameraPlaybackMetrics(
  metrics: CameraPlaybackMetrics,
  latencyLabel: string,
): FormattedCameraPlaybackMetrics | null {
  if (metrics.fps === null && metrics.latencyMs === null) {
    return null;
  }
  return {
    fps: metrics.fps !== null ? `${metrics.fps} fps` : null,
    latency:
      metrics.latencyMs !== null
        ? `${latencyLabel} ${metrics.latencyMs} ms`
        : null,
  };
}
