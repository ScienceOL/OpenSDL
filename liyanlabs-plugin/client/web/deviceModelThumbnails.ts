import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import * as THREE from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import { configureGltfLoader } from "./simulation/gltfAssetPool";
import {
  bundledAssetCacheKey,
  deviceModelCacheKey,
  normalizeRegistryHost,
  resolveBundledDeviceModelAsset,
  type DeviceModelRef,
} from "../shared/core/deviceModels";
import {
  getHubOrigin,
  hubOriginHost,
  hubService,
  subscribeHubOrigin,
  useHubOrigin,
} from "../shared/service/hubService";
import { assetUrl } from "./assets";
import {
  fetchVerifiedGltfBytes,
  fetchVerifiedScenePreview,
} from "./simulation/gltfBinary";
import { disposeAsset } from "./simulation/simulationAssetResources";
import { enhanceGltfMaterials } from "./simulation/studio/gltfMaterialCalibration";
import { resolveStudioPresetConfig } from "./simulation/studio/studioConfig";
import { bakeStudioEnvironment } from "./simulation/studio/studioEnvironment";

const THUMBNAIL_SIZE = 384;
const STUDIO_IDLE_DISPOSE_MS = 5_000;
const MAX_THUMBNAIL_CACHE_ENTRIES = 64;

interface PendingThumbnailRequest {
  readonly promise: Promise<string | null>;
  readonly controller: AbortController;
}

interface ThumbnailCacheEntry {
  readonly url: string;
  readonly entryId: number;
}

interface ThumbnailCacheState {
  readonly revision: number;
  readonly resetGeneration: number;
}

const thumbnailCache = new Map<string, ThumbnailCacheEntry>();
const pendingRequests = new Map<string, PendingThumbnailRequest>();
const cacheListeners = new Set<() => void>();
const EMPTY_THUMBNAIL_MAP: ReadonlyMap<string, string> = new Map();

let nextEntryId = 0;
let lastTouchedKey: string | null = null;
let lastTouchedRevision = -1;
let thumbnailCacheState: ThumbnailCacheState = {
  revision: 0,
  resetGeneration: 0,
};

function notifyThumbnailCacheChange(
  isReset = false,
  mruKey: string | null = null,
) {
  thumbnailCacheState = {
    revision: thumbnailCacheState.revision + 1,
    resetGeneration: isReset
      ? thumbnailCacheState.resetGeneration + 1
      : thumbnailCacheState.resetGeneration,
  };
  lastTouchedKey = mruKey;
  lastTouchedRevision = mruKey !== null ? thumbnailCacheState.revision : -1;
  for (const listener of Array.from(cacheListeners)) {
    listener();
  }
}

function subscribeThumbnailCache(listener: () => void): () => void {
  cacheListeners.add(listener);
  return () => {
    cacheListeners.delete(listener);
  };
}

function getThumbnailCacheState(): ThumbnailCacheState {
  return thumbnailCacheState;
}

function abortPendingRequests() {
  const inflight = Array.from(pendingRequests.values());
  pendingRequests.clear();
  for (const entry of inflight) {
    entry.controller.abort();
  }
}

function isRequestStale(
  controller: AbortController,
  boundSignal: AbortSignal | undefined,
  startHubOrigin: string,
): boolean {
  return (
    controller.signal.aborted ||
    boundSignal !== lifetimeSignal ||
    getHubOrigin() !== startHubOrigin
  );
}

subscribeHubOrigin(() => {
  thumbnailCache.clear();
  abortPendingRequests();
  scheduleStudioIdleDispose();
  notifyThumbnailCacheChange(true);
});

interface StudioRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly envTarget: THREE.WebGLRenderTarget | null;
  readonly onContextLost: () => void;
}

let studioRenderer: StudioRenderer | null = null;
let studioUnavailable = false;
let idleDisposeTimer: ReturnType<typeof setTimeout> | undefined;
let lifetimeSignal: AbortSignal | undefined;

interface StudioResources {
  renderer: THREE.WebGLRenderer | null;
  canvas?: HTMLCanvasElement | null;
  scene: THREE.Scene | null;
  envTarget: THREE.WebGLRenderTarget | null;
  onContextLost: (() => void) | null;
}

const VALID_PNG_DATA_URL_PATTERN = /^data:image\/png(?:;[^,]*)?,./;

function runIgnoringErrors(action: () => void) {
  try {
    action();
  } catch {
    return;
  }
}

function isRendererContextLost(renderer: THREE.WebGLRenderer | null): boolean {
  try {
    return Boolean(renderer?.getContext?.()?.isContextLost?.());
  } catch {
    return false;
  }
}

function isStudioHealthy(studio: StudioRenderer): boolean {
  if (studioRenderer !== studio) {
    return false;
  }
  if (isRendererContextLost(studio.renderer)) {
    disposeStudioRenderer(true);
    return false;
  }
  return true;
}

function teardownStudioResources(
  resources: Readonly<StudioResources>,
  alreadyLost: boolean,
) {
  if (resources.scene) {
    resources.scene.environment = null;
  }
  const envTarget = resources.envTarget;
  if (envTarget) {
    runIgnoringErrors(() => envTarget.dispose());
  }
  const domElement = resources.renderer?.domElement ?? resources.canvas ?? null;
  const onContextLost = resources.onContextLost;
  if (domElement && onContextLost) {
    runIgnoringErrors(() =>
      domElement.removeEventListener("webglcontextlost", onContextLost),
    );
  }
  const renderer = resources.renderer;
  if (renderer) {
    runIgnoringErrors(() => {
      if (!alreadyLost && !isRendererContextLost(renderer)) {
        renderer.forceContextLoss();
      }
    });
    runIgnoringErrors(() => renderer.dispose());
  }
}

function disposeStudioRenderer(alreadyLost = false) {
  if (idleDisposeTimer !== undefined) {
    clearTimeout(idleDisposeTimer);
    idleDisposeTimer = undefined;
  }
  if (!studioRenderer) return;
  const current = studioRenderer;
  studioRenderer = null;
  teardownStudioResources(current, alreadyLost);
}

function scheduleStudioIdleDispose() {
  if (
    pendingRequests.size > 0 ||
    studioRenderer === null ||
    lifetimeSignal?.aborted
  ) {
    return;
  }
  if (idleDisposeTimer !== undefined) clearTimeout(idleDisposeTimer);
  idleDisposeTimer = setTimeout(() => {
    idleDisposeTimer = undefined;
    if (pendingRequests.size === 0) {
      disposeStudioRenderer();
    }
  }, STUDIO_IDLE_DISPOSE_MS);
}

function resetThumbnailState() {
  abortPendingRequests();
  disposeStudioRenderer();
  thumbnailCache.clear();
  studioUnavailable = false;
  notifyThumbnailCacheChange(true);
}

function touchThumbnailCacheEntry(
  cacheKey: string,
  revision = thumbnailCacheState.revision,
): ThumbnailCacheEntry | undefined {
  const entry = thumbnailCache.get(cacheKey);
  if (entry === undefined) return undefined;
  if (lastTouchedKey === cacheKey && lastTouchedRevision === revision) {
    return entry;
  }
  thumbnailCache.delete(cacheKey);
  thumbnailCache.set(cacheKey, entry);
  lastTouchedKey = cacheKey;
  lastTouchedRevision = thumbnailCacheState.revision;
  return entry;
}

function cacheThumbnail(key: string, url: string) {
  const previous = thumbnailCache.get(key);
  if (previous !== undefined) {
    thumbnailCache.delete(key);
    if (previous.url === url) {
      thumbnailCache.set(key, previous);
      lastTouchedKey = key;
      lastTouchedRevision = thumbnailCacheState.revision;
      return;
    }
  } else if (thumbnailCache.size >= MAX_THUMBNAIL_CACHE_ENTRIES) {
    const oldestKey = thumbnailCache.keys().next().value;
    if (oldestKey !== undefined) {
      thumbnailCache.delete(oldestKey);
    }
  }
  nextEntryId += 1;
  thumbnailCache.set(key, { url, entryId: nextEntryId });
  notifyThumbnailCacheChange(false, key);
}

export function bindDeviceModelThumbnailLifetime(signal: AbortSignal) {
  if (signal.aborted) {
    lifetimeSignal = signal;
    resetThumbnailState();
    return;
  }
  if (lifetimeSignal === signal) return;
  lifetimeSignal = signal;
  resetThumbnailState();
  signal.addEventListener(
    "abort",
    () => {
      if (lifetimeSignal === signal) resetThumbnailState();
    },
    { once: true },
  );
}

function acquireStudioRenderer(): StudioRenderer | null {
  const boundSignal = lifetimeSignal;
  if (boundSignal?.aborted) return null;
  if (idleDisposeTimer !== undefined) {
    clearTimeout(idleDisposeTimer);
    idleDisposeTimer = undefined;
  }
  if (studioRenderer && isStudioHealthy(studioRenderer)) {
    return studioRenderer;
  }
  if (studioUnavailable) return null;
  if (typeof document === "undefined") {
    studioUnavailable = true;
    return null;
  }
  const resources: StudioResources = {
    renderer: null,
    canvas: null,
    scene: null,
    envTarget: null,
    onContextLost: null,
  };
  let committed = false;
  let setupFailed = false;
  let contextLost = false;
  const isLifetimeInactive = () =>
    Boolean(boundSignal?.aborted) || boundSignal !== lifetimeSignal;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = THUMBNAIL_SIZE;
    canvas.height = THUMBNAIL_SIZE;
    resources.canvas = canvas;
    const onContextLost = () => {
      contextLost = true;
      if (
        resources.renderer !== null &&
        studioRenderer?.renderer === resources.renderer
      ) {
        disposeStudioRenderer(true);
      }
    };
    resources.onContextLost = onContextLost;
    canvas.addEventListener("webglcontextlost", onContextLost);
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    resources.renderer = renderer;
    renderer.setPixelRatio(1);
    renderer.setSize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.12;

    const isSetupInvalid = () =>
      contextLost || isLifetimeInactive() || isRendererContextLost(renderer);
    if (isSetupInvalid()) return null;

    const scene = new THREE.Scene();
    resources.scene = scene;
    try {
      resources.envTarget = bakeStudioEnvironment(
        renderer,
        resolveStudioPresetConfig("cycles", true),
        0.04,
        128,
      );
    } catch {
      resources.envTarget = null;
    }
    if (isSetupInvalid()) return null;
    if (resources.envTarget) {
      scene.environment = resources.envTarget.texture;
      scene.environmentIntensity = 1.2;
    }

    const hemisphereLight = new THREE.HemisphereLight(0xf4f8ff, 0x24344c, 0.72);
    const keyLight = new THREE.DirectionalLight(0xfffaf2, 2.35);
    keyLight.position.set(2.8, 4.2, 3.4);
    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.5);
    rimLight.position.set(-3.2, 2.2, -2.6);
    const fillLight = new THREE.DirectionalLight(0xdbeafe, 1.0);
    fillLight.position.set(-2.0, -1.0, 2.6);
    scene.add(hemisphereLight, keyLight, rimLight, fillLight);

    const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 100);
    if (isSetupInvalid()) return null;
    studioRenderer = {
      renderer,
      scene,
      camera,
      envTarget: resources.envTarget,
      onContextLost,
    };
    committed = true;
    return studioRenderer;
  } catch {
    setupFailed = true;
    return null;
  } finally {
    if (!committed) {
      const lost = contextLost || isRendererContextLost(resources.renderer);
      teardownStudioResources(resources, lost);
      if (setupFailed && !lost && !isLifetimeInactive()) {
        studioUnavailable = true;
      }
    }
  }
}

function configuredHubHost(): string | null {
  return hubOriginHost(getHubOrigin()) || null;
}

export function peekDeviceModelThumbnail(
  model: DeviceModelRef,
  hubHost: string | null = configuredHubHost(),
): string | null {
  return thumbnailCache.get(deviceModelCacheKey(model, hubHost))?.url ?? null;
}

export function peekBundledAssetThumbnail(assetPath: string): string | null {
  return thumbnailCache.get(bundledAssetCacheKey(assetPath))?.url ?? null;
}

export async function fetchVerifiedDeviceModelGltf(
  model: DeviceModelRef,
  signal: AbortSignal,
): Promise<ArrayBuffer | null> {
  const triedPinnedPreview = Boolean(
    model.manifestDigest && model.previewDigest,
  );
  if (model.manifestDigest && model.previewDigest) {
    try {
      return await fetchVerifiedScenePreview(
        model.manifestDigest,
        model.previewDigest,
        signal,
      );
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  if (model.registry !== undefined) {
    const requestedHost = normalizeRegistryHost(model.registry);
    if (!requestedHost) {
      return null;
    }
  }
  if (!configuredHubHost()) {
    return null;
  }
  const hubVersion = await hubService.version(
    model.namespace,
    model.name,
    model.version,
    signal,
  );
  if (
    model.manifestDigest &&
    hubVersion.manifest_digest !== model.manifestDigest
  ) {
    throw new Error("Model manifest digest mismatch");
  }
  if (
    model.previewDigest &&
    hubVersion.preview?.digest !== model.previewDigest
  ) {
    throw new Error("Model preview digest mismatch");
  }
  const manifestDigest = model.manifestDigest ?? hubVersion.manifest_digest;
  const previewDigest = model.previewDigest ?? hubVersion.preview?.digest;
  if (!triedPinnedPreview && manifestDigest && previewDigest) {
    try {
      return await fetchVerifiedScenePreview(
        manifestDigest,
        previewDigest,
        signal,
      );
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  const previewUrl = hubVersion.preview?.url;
  if (!previewUrl) throw new Error("Missing OpenSDL-Hub preview model URL");
  if (!previewDigest) throw new Error("Missing OpenSDL-Hub preview digest");
  return await fetchVerifiedGltfBytes(previewUrl, previewDigest, signal);
}

async function parseGltfBinary(bytes: ArrayBuffer): Promise<GLTF> {
  const loader = configureGltfLoader(new GLTFLoader());
  return await loader.parseAsync(bytes, "");
}

function renderModelToDataUrl(
  studio: StudioRenderer,
  gltf: GLTF,
): string | null {
  const wrapper = new THREE.Group();
  wrapper.add(gltf.scene);
  wrapper.updateMatrixWorld(true);

  const bounds = new THREE.Box3().setFromObject(wrapper);
  if (bounds.isEmpty()) return null;
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  if (
    ![center.x, center.y, center.z, size.x, size.y, size.z].every(
      Number.isFinite,
    )
  ) {
    return null;
  }
  const maxExtent = Math.max(size.x, size.y, size.z, 0.001);
  const scale = 1.48 / maxExtent;

  gltf.scene.position.sub(center);
  wrapper.scale.setScalar(scale);
  wrapper.updateMatrixWorld(true);

  const scaledBounds = new THREE.Box3().setFromObject(wrapper);
  const sphere = scaledBounds.getBoundingSphere(new THREE.Sphere());
  const halfFov = THREE.MathUtils.degToRad(studio.camera.fov * 0.5);
  const distance = Math.max(sphere.radius / Math.sin(halfFov), 1.6) * 1.12;
  const direction = new THREE.Vector3(0.86, 0.62, 1.0).normalize();

  studio.camera.position.copy(direction.multiplyScalar(distance));
  studio.camera.lookAt(0, 0, 0);
  studio.camera.updateProjectionMatrix();

  enhanceGltfMaterials(gltf.scene);
  studio.scene.add(wrapper);
  try {
    if (!isStudioHealthy(studio)) return null;
    studio.renderer.clear();
    if (!isStudioHealthy(studio)) return null;
    studio.renderer.render(studio.scene, studio.camera);
    if (!isStudioHealthy(studio)) return null;
    const dataUrl = studio.renderer.domElement.toDataURL("image/png");
    if (!isStudioHealthy(studio)) return null;
    return typeof dataUrl === "string" &&
      VALID_PNG_DATA_URL_PATTERN.test(dataUrl)
      ? dataUrl
      : null;
  } catch {
    isStudioHealthy(studio);
    return null;
  } finally {
    studio.scene.remove(wrapper);
  }
}

function runCachedThumbnailRequest(
  key: string,
  loader: (
    signal: AbortSignal,
    isStale: () => boolean,
  ) => Promise<string | null>,
): Promise<string | null> {
  const boundSignal = lifetimeSignal;
  if (boundSignal?.aborted) return Promise.resolve(null);
  const startHubOrigin = getHubOrigin();
  const cached = touchThumbnailCacheEntry(key);
  if (cached) {
    return Promise.resolve(cached.url);
  }
  const existing = pendingRequests.get(key);
  if (existing) return existing.promise;
  let settled = false;
  const controller = new AbortController();
  const isStale = () => isRequestStale(controller, boundSignal, startHubOrigin);
  const promise: Promise<string | null> = (async () => {
    const abort = () => controller.abort();
    boundSignal?.addEventListener("abort", abort, { once: true });
    try {
      const url = await loader(controller.signal, isStale);
      if (!url || isStale()) {
        return null;
      }
      cacheThumbnail(key, url);
      return url;
    } catch {
      return null;
    } finally {
      settled = true;
      boundSignal?.removeEventListener("abort", abort);
      const removedPending =
        pendingRequests.get(key)?.controller === controller;
      if (removedPending) {
        pendingRequests.delete(key);
      }
      if (removedPending || !isStale()) {
        scheduleStudioIdleDispose();
      }
    }
  })();

  if (!settled) {
    if (isStale()) {
      controller.abort();
    } else {
      pendingRequests.set(key, { promise, controller });
    }
  }
  return promise;
}

export function requestBundledAssetThumbnail(
  assetPath: string,
): Promise<string | null> {
  const key = bundledAssetCacheKey(assetPath);
  return runCachedThumbnailRequest(key, (signal) =>
    assetUrl(assetPath, signal),
  );
}

export function requestDeviceModelThumbnail(
  model: DeviceModelRef,
): Promise<string | null> {
  const bundledPath = resolveBundledDeviceModelAsset(model);
  if (bundledPath) {
    return requestBundledAssetThumbnail(bundledPath);
  }
  const key = deviceModelCacheKey(model, configuredHubHost());
  return runCachedThumbnailRequest(key, async (signal, isStale) => {
    let loaded: GLTF | undefined;
    try {
      const bytes = await fetchVerifiedDeviceModelGltf(model, signal);
      if (!bytes || isStale()) {
        return null;
      }
      loaded = await parseGltfBinary(bytes);
      if (isStale()) {
        return null;
      }
      const studio = acquireStudioRenderer();
      return studio && loaded ? renderModelToDataUrl(studio, loaded) : null;
    } finally {
      if (loaded) disposeAsset(...loaded.scenes);
    }
  });
}

function resolveThumbnailCacheKey(
  request: DeviceThumbnailRequest,
  activeHubHost: string | null,
): string {
  if (request.assetPath !== undefined) {
    return bundledAssetCacheKey(request.assetPath);
  }
  return deviceModelCacheKey(request.model, activeHubHost);
}

function buildThumbnailSignature(
  requests: readonly DeviceThumbnailRequest[],
  activeHubHost: string | null,
): string {
  const parts: string[] = [];
  for (const request of requests) {
    const cacheKey = resolveThumbnailCacheKey(request, activeHubHost);
    const entry = thumbnailCache.get(cacheKey);
    if (entry !== undefined) {
      parts.push(
        `${request.id.length}:${request.id}${cacheKey.length}:${cacheKey}${entry.entryId};`,
      );
    }
  }
  return parts.join("");
}

function buildThumbnailMapFromSignature(
  signature: string,
): ReadonlyMap<string, string> {
  if (!signature) {
    return EMPTY_THUMBNAIL_MAP;
  }
  const next = new Map<string, string>();
  let offset = 0;
  while (offset < signature.length) {
    const idLengthEnd = signature.indexOf(":", offset);
    if (idLengthEnd < 0) break;
    const idLength = Number(signature.slice(offset, idLengthEnd));
    const idStart = idLengthEnd + 1;
    const idEnd = idStart + idLength;
    const requestId = signature.slice(idStart, idEnd);

    const keyLengthEnd = signature.indexOf(":", idEnd);
    if (keyLengthEnd < 0) break;
    const keyLength = Number(signature.slice(idEnd, keyLengthEnd));
    const keyStart = keyLengthEnd + 1;
    const keyEnd = keyStart + keyLength;
    const cacheKey = signature.slice(keyStart, keyEnd);

    const entryEnd = signature.indexOf(";", keyEnd);
    if (entryEnd < 0) break;
    offset = entryEnd + 1;

    const entry = thumbnailCache.get(cacheKey);
    if (entry !== undefined) {
      next.set(requestId, entry.url);
    }
  }
  return next;
}

export interface DeviceModelThumbnailRequest {
  readonly id: string;
  readonly model: DeviceModelRef;
  readonly assetPath?: never;
}

export interface BundledAssetThumbnailRequest {
  readonly id: string;
  readonly assetPath: string;
  readonly model?: never;
}

export type DeviceThumbnailRequest =
  | DeviceModelThumbnailRequest
  | BundledAssetThumbnailRequest;

export interface UseDeviceModelThumbnailsOptions {
  readonly fetchEnabled?: boolean;
  readonly retainCache?: boolean;
}

export function useDeviceModelThumbnails(
  requests: readonly DeviceThumbnailRequest[],
  options: UseDeviceModelThumbnailsOptions = {},
): ReadonlyMap<string, string> {
  const fetchEnabled = options.fetchEnabled ?? true;
  const retainCache = options.retainCache ?? true;
  const activeHubOrigin = useHubOrigin();
  const activeHubHost = hubOriginHost(activeHubOrigin) || null;
  const cacheState = useSyncExternalStore(
    subscribeThumbnailCache,
    getThumbnailCacheState,
    getThumbnailCacheState,
  );

  const thumbnailSignature =
    retainCache && requests.length > 0
      ? buildThumbnailSignature(requests, activeHubHost)
      : "";

  const thumbnails = useMemo(
    () => buildThumbnailMapFromSignature(thumbnailSignature),
    [thumbnailSignature],
  );

  const mountedRef = useRef(false);
  const generationRef = useRef("");
  const failedKeysRef = useRef<Set<string>>(new Set());
  const activeFetchKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeFetchKeysRef.current = new Set();
    };
  }, []);

  const attemptGeneration = `${cacheState.resetGeneration}:${activeHubOrigin}:${fetchEnabled ? "1" : "0"}`;

  useEffect(() => {
    if (generationRef.current !== attemptGeneration) {
      generationRef.current = attemptGeneration;
      failedKeysRef.current = new Set();
      activeFetchKeysRef.current = new Set();
    }
    if (!retainCache || requests.length === 0) {
      return;
    }
    const currentGeneration = attemptGeneration;
    const failedKeys = failedKeysRef.current;
    const activeFetchKeys = activeFetchKeysRef.current;
    for (const request of requests) {
      const cacheKey = resolveThumbnailCacheKey(request, activeHubHost);
      if (
        touchThumbnailCacheEntry(cacheKey, cacheState.revision) !== undefined
      ) {
        continue;
      }
      if (
        !fetchEnabled ||
        activeFetchKeys.has(cacheKey) ||
        failedKeys.has(cacheKey)
      ) {
        continue;
      }
      const pending =
        request.assetPath !== undefined
          ? requestBundledAssetThumbnail(request.assetPath)
          : requestDeviceModelThumbnail(request.model);
      activeFetchKeys.add(cacheKey);
      void pending
        .then(
          (url) => url,
          () => null,
        )
        .then((url) => {
          if (activeFetchKeysRef.current === activeFetchKeys) {
            activeFetchKeys.delete(cacheKey);
          }
          if (
            !mountedRef.current ||
            generationRef.current !== currentGeneration ||
            failedKeysRef.current !== failedKeys
          ) {
            return;
          }
          if (!url) {
            failedKeys.add(cacheKey);
          }
        });
    }
  }, [
    requests,
    activeHubHost,
    retainCache,
    fetchEnabled,
    attemptGeneration,
    cacheState.revision,
  ]);

  return thumbnails;
}
