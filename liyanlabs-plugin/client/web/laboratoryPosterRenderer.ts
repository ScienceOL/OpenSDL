import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as THREE from "three";
import type {
  OsdlDevice,
  SavedLaboratoryConnection,
  SimulationStatus,
} from "../shared/contract";
import { useOpenSDL } from "../shared/runtime";
import {
  getHubOrigin,
  hubOriginHost,
  subscribeHubOrigin,
  useHubOrigin,
} from "../shared/service/hubService";
import {
  POSTER_HEIGHT,
  POSTER_WIDTH,
  renderLaboratoryPosterSnapshot,
  resolvePosterLiveDevices,
} from "./laboratoryPosterScene";
import type { LaboratoryLiveFeed } from "./laboratoryPresentation";
import {
  bakeStudioEnvironment,
  resolveQualityBudget,
  type StudioPresetConfig,
} from "./simulation/studio";

const MAX_POSTER_CACHE_ENTRIES = 16;
const RENDERER_IDLE_DISPOSE_MS = 5_000;

export type LaboratoryPosterStatus =
  | "idle"
  | "rendering"
  | "ready"
  | "fallback";

export type LaboratoryPosterPriority = "high" | "normal";

export interface LaboratoryPosterResult {
  readonly url: string | null;
  readonly status: LaboratoryPosterStatus;
}

interface PosterCacheEntry {
  readonly url: string | null;
  readonly status: "ready" | "fallback";
}

interface PosterStudio {
  readonly renderer: THREE.WebGLRenderer;
  readonly envTargets: Partial<
    Record<"dark" | "light", THREE.WebGLRenderTarget>
  >;
  readonly onContextLost: () => void;
}

interface QueuedPosterTask {
  readonly cacheKey: string;
  readonly controller: AbortController;
  readonly run: (signal: AbortSignal) => Promise<string | null>;
}

const posterCache = new Map<string, PosterCacheEntry>();
const pendingTasks = new Map<string, QueuedPosterTask>();
const taskQueue: QueuedPosterTask[] = [];
const keyListeners = new Map<string, Set<() => void>>();
const activeSubscribers = new Map<string, number>();

const IDLE_RESULT: LaboratoryPosterResult = { url: null, status: "idle" };
const RENDERING_RESULT: LaboratoryPosterResult = {
  url: null,
  status: "rendering",
};
const FALLBACK_RESULT: PosterCacheEntry = { url: null, status: "fallback" };

let activeQueueWorker = false;
let posterStudio: PosterStudio | null = null;
let posterStudioUnavailable = false;
let idleDisposeTimer: ReturnType<typeof setTimeout> | undefined;
let lifetimeSignal: AbortSignal | undefined;

function notifyKey(cacheKey: string) {
  const listeners = keyListeners.get(cacheKey);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

function notifyAllKeys() {
  for (const listeners of keyListeners.values()) {
    for (const listener of listeners) {
      listener();
    }
  }
}

function subscribePosterKey(
  cacheKey: string,
  listener: () => void,
): () => void {
  let listeners = keyListeners.get(cacheKey);
  if (!listeners) {
    listeners = new Set();
    keyListeners.set(cacheKey, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = keyListeners.get(cacheKey);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      keyListeners.delete(cacheKey);
    }
  };
}

function getPosterSnapshot(cacheKey: string): LaboratoryPosterResult {
  const cached = posterCache.get(cacheKey);
  if (cached) return cached;
  if (pendingTasks.has(cacheKey)) return RENDERING_RESULT;
  return IDLE_RESULT;
}

function disposePosterStudio(alreadyLost = false) {
  if (idleDisposeTimer !== undefined) {
    clearTimeout(idleDisposeTimer);
    idleDisposeTimer = undefined;
  }
  if (!posterStudio) return;
  const current = posterStudio;
  posterStudio = null;
  for (const envTarget of Object.values(current.envTargets)) {
    envTarget?.dispose();
  }
  current.renderer.domElement.removeEventListener(
    "webglcontextlost",
    current.onContextLost,
  );
  if (!alreadyLost) {
    current.renderer.forceContextLoss();
  }
  current.renderer.dispose();
}

function scheduleIdleDispose() {
  if (idleDisposeTimer !== undefined) clearTimeout(idleDisposeTimer);
  idleDisposeTimer = setTimeout(() => {
    idleDisposeTimer = undefined;
    if (pendingTasks.size === 0 && taskQueue.length === 0) {
      disposePosterStudio();
    }
  }, RENDERER_IDLE_DISPOSE_MS);
}

function abortAllPendingTasks() {
  taskQueue.length = 0;
  const active = Array.from(pendingTasks.values());
  pendingTasks.clear();
  for (const task of active) {
    task.controller.abort();
  }
}

function resetPosterRendererState() {
  abortAllPendingTasks();
  disposePosterStudio();
  posterCache.clear();
  posterStudioUnavailable = false;
  notifyAllKeys();
}

subscribeHubOrigin(() => {
  abortAllPendingTasks();
  posterCache.clear();
  if (posterStudio && !lifetimeSignal?.aborted) {
    scheduleIdleDispose();
  }
  notifyAllKeys();
});

export function bindLaboratoryPosterLifetime(signal: AbortSignal): void {
  if (signal.aborted) {
    lifetimeSignal = signal;
    resetPosterRendererState();
    return;
  }
  if (lifetimeSignal === signal) return;
  lifetimeSignal = signal;
  resetPosterRendererState();
  signal.addEventListener(
    "abort",
    () => {
      if (lifetimeSignal === signal) {
        resetPosterRendererState();
      }
    },
    { once: true },
  );
}

export function resetLaboratoryPosterCacheForTests(): void {
  lifetimeSignal = undefined;
  activeSubscribers.clear();
  resetPosterRendererState();
}

export function laboratoryPosterCacheKey({
  identity,
  connection,
  isActiveConnected = false,
  simulationStatus = null,
  dark,
  hubHost,
  liveDevices,
}: {
  readonly identity: string;
  readonly connection: Pick<
    SavedLaboratoryConnection,
    "id" | "has_physical"
  >;
  readonly isActiveConnected?: boolean;
  readonly simulationStatus?: Pick<
    SimulationStatus,
    "active_scene_id" | "scene_revision"
  > | null;
  readonly dark: boolean;
  readonly hubHost: string;
  readonly liveDevices?: readonly Pick<
    OsdlDevice,
    "device_id" | "device_type"
  >[];
}): string {
  const parts = [
    identity,
    connection.id,
    connection.has_physical ? "physical" : "virtual",
    isActiveConnected ? "active" : "idle",
    dark ? "dark" : "light",
    hubHost,
  ];
  if (isActiveConnected && simulationStatus) {
    parts.push(
      `scene=${simulationStatus.active_scene_id}:${simulationStatus.scene_revision}`,
    );
  }
  const effectiveLiveDevices = resolvePosterLiveDevices(
    connection,
    liveDevices,
  );
  if (effectiveLiveDevices) {
    const liveSignature = effectiveLiveDevices
      .map((device) => `${device.device_id}:${device.device_type}`)
      .sort()
      .join(",");
    parts.push(`live=${liveSignature}`);
  }
  return parts.join("::");
}

function writePosterCache(cacheKey: string, entry: PosterCacheEntry) {
  let evictedKey: string | undefined;
  if (posterCache.has(cacheKey)) {
    posterCache.delete(cacheKey);
  } else if (posterCache.size >= MAX_POSTER_CACHE_ENTRIES) {
    evictedKey = posterCache.keys().next().value;
    if (evictedKey !== undefined) {
      posterCache.delete(evictedKey);
    }
  }
  posterCache.set(cacheKey, entry);
  if (evictedKey !== undefined) {
    notifyKey(evictedKey);
  }
  notifyKey(cacheKey);
}

function resolveStudioEnvTarget(
  studio: PosterStudio,
  dark: boolean,
  config: StudioPresetConfig,
): THREE.WebGLRenderTarget {
  const themeKey = dark ? "dark" : "light";
  const cached = studio.envTargets[themeKey];
  if (cached) return cached;
  const baked = bakeStudioEnvironment(
    studio.renderer,
    config,
    0.04,
    resolveQualityBudget("high").envMapSize,
  );
  studio.envTargets[themeKey] = baked;
  return baked;
}

function acquirePosterStudio(): PosterStudio | null {
  if (idleDisposeTimer !== undefined) {
    clearTimeout(idleDisposeTimer);
    idleDisposeTimer = undefined;
  }
  if (posterStudio) return posterStudio;
  if (posterStudioUnavailable) return null;
  if (typeof document === "undefined") {
    posterStudioUnavailable = true;
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = POSTER_WIDTH;
    canvas.height = POSTER_HEIGHT;
    const onContextLost = () => {
      disposePosterStudio(true);
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(1);
    renderer.setSize(POSTER_WIDTH, POSTER_HEIGHT, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    posterStudio = { renderer, envTargets: {}, onContextLost };
    return posterStudio;
  } catch {
    posterStudioUnavailable = true;
    return null;
  }
}

async function drainPosterQueue() {
  if (activeQueueWorker) return;
  activeQueueWorker = true;
  try {
    while (taskQueue.length > 0) {
      const task = taskQueue.shift()!;
      if (task.controller.signal.aborted) {
        if (pendingTasks.get(task.cacheKey) === task) {
          pendingTasks.delete(task.cacheKey);
        }
        continue;
      }
      const boundSignal = lifetimeSignal;
      const startHubOrigin = getHubOrigin();
      let url: string | null = null;
      try {
        url = await task.run(task.controller.signal);
      } catch {
        url = null;
      }
      const isCurrentTask = pendingTasks.get(task.cacheKey) === task;
      if (isCurrentTask) {
        pendingTasks.delete(task.cacheKey);
      }
      const stale =
        task.controller.signal.aborted ||
        boundSignal !== lifetimeSignal ||
        getHubOrigin() !== startHubOrigin;
      if (!stale) {
        writePosterCache(
          task.cacheKey,
          url ? { url, status: "ready" } : FALLBACK_RESULT,
        );
      } else if (isCurrentTask) {
        notifyKey(task.cacheKey);
      }
    }
  } finally {
    activeQueueWorker = false;
    if (pendingTasks.size === 0 && taskQueue.length === 0) {
      scheduleIdleDispose();
    }
  }
}

function enqueuePosterRender(
  cacheKey: string,
  run: (signal: AbortSignal) => Promise<string | null>,
  priority: LaboratoryPosterPriority = "normal",
) {
  if (posterCache.has(cacheKey)) {
    return;
  }
  const existing = pendingTasks.get(cacheKey);
  if (existing) {
    if (priority === "high") {
      const queuedIndex = taskQueue.indexOf(existing);
      if (queuedIndex > 0) {
        taskQueue.splice(queuedIndex, 1);
        taskQueue.unshift(existing);
      }
    }
    return;
  }
  const controller = new AbortController();
  const task: QueuedPosterTask = { cacheKey, controller, run };
  pendingTasks.set(cacheKey, task);
  if (priority === "high") {
    taskQueue.unshift(task);
  } else {
    taskQueue.push(task);
  }
  notifyKey(cacheKey);
  void drainPosterQueue();
}

function cancelPendingPosterRender(cacheKey: string) {
  const task = pendingTasks.get(cacheKey);
  if (!task) return;
  pendingTasks.delete(cacheKey);
  const queuedIndex = taskQueue.indexOf(task);
  if (queuedIndex >= 0) {
    taskQueue.splice(queuedIndex, 1);
  }
  task.controller.abort();
  notifyKey(cacheKey);
}

export function useLaboratoryPoster({
  connection,
  isActiveConnected = false,
  simulationStatus = null,
  dark,
  visible,
  priority = "normal",
  liveFeed,
}: {
  readonly connection: SavedLaboratoryConnection;
  readonly isActiveConnected?: boolean;
  readonly simulationStatus?: Pick<
    SimulationStatus,
    "active_scene_id" | "scene_revision"
  > | null;
  readonly dark: boolean;
  readonly visible: boolean;
  readonly priority?: LaboratoryPosterPriority;
  readonly liveFeed?: LaboratoryLiveFeed;
}): LaboratoryPosterResult {
  const context = useOpenSDL();
  const queryClient = useQueryClient();
  const hubOrigin = useHubOrigin();
  const hubHost = hubOriginHost(hubOrigin) || "";
  const activeSceneId =
    isActiveConnected && simulationStatus?.active_scene_id
      ? simulationStatus.active_scene_id
      : null;
  const expectedSceneRevision =
    isActiveConnected && simulationStatus
      ? simulationStatus.scene_revision
      : undefined;
  const effectiveLiveDevices = resolvePosterLiveDevices(
    connection,
    liveFeed?.status === "ready" ? liveFeed.devices : undefined,
  );
  const waitingForLiveDevices =
    connection.has_physical && liveFeed?.status === "loading";
  const cacheKey = laboratoryPosterCacheKey({
    identity: context.identity,
    connection,
    isActiveConnected,
    simulationStatus: isActiveConnected ? simulationStatus : null,
    dark,
    hubHost,
    liveDevices: effectiveLiveDevices,
  });

  const subscribe = useCallback(
    (listener: () => void) => subscribePosterKey(cacheKey, listener),
    [cacheKey],
  );
  const readSnapshot = useCallback(
    () => getPosterSnapshot(cacheKey),
    [cacheKey],
  );

  const snapshot = useSyncExternalStore(subscribe, readSnapshot, readSnapshot);

  useEffect(() => {
    if (!visible || waitingForLiveDevices) return;
    activeSubscribers.set(cacheKey, (activeSubscribers.get(cacheKey) ?? 0) + 1);
    return () => {
      const remaining = (activeSubscribers.get(cacheKey) ?? 1) - 1;
      if (remaining <= 0) {
        activeSubscribers.delete(cacheKey);
        cancelPendingPosterRender(cacheKey);
      } else {
        activeSubscribers.set(cacheKey, remaining);
      }
    };
  }, [cacheKey, visible, waitingForLiveDevices]);

  useEffect(() => {
    if (!visible || waitingForLiveDevices) return;
    if (posterCache.has(cacheKey)) return;
    const capturedLiveDevices = effectiveLiveDevices
      ? [...effectiveLiveDevices]
      : undefined;
    enqueuePosterRender(
      cacheKey,
      async (signal) => {
        const studio = acquirePosterStudio();
        if (!studio || signal.aborted) return null;
        return renderLaboratoryPosterSnapshot({
          renderer: studio.renderer,
          getEnvTarget: (config) =>
            resolveStudioEnvTarget(studio, dark, config),
          context,
          queryClient,
          connection,
          isActiveConnected,
          activeSceneId,
          expectedSceneRevision,
          dark,
          liveDevices: capturedLiveDevices,
          signal,
        });
      },
      priority,
    );
  }, [
    activeSceneId,
    cacheKey,
    connection,
    context,
    dark,
    effectiveLiveDevices,
    expectedSceneRevision,
    isActiveConnected,
    priority,
    queryClient,
    visible,
    waitingForLiveDevices,
  ]);

  return waitingForLiveDevices ? RENDERING_RESULT : snapshot;
}
