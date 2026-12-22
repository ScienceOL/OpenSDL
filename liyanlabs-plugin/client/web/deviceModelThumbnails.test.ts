// @vitest-environment node
import { createHash, webcrypto } from "node:crypto";
import * as THREE from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import type { DeviceModelRef } from "../shared/core/deviceModels";
import {
  setActiveHubOrigin,
  setHubOrigin,
  hubService,
} from "../shared/service/hubService";
import * as assets from "./assets";
import {
  bindDeviceModelThumbnailLifetime,
  fetchVerifiedDeviceModelGltf,
  peekBundledAssetThumbnail,
  peekDeviceModelThumbnail,
  requestBundledAssetThumbnail,
  requestDeviceModelThumbnail,
} from "./deviceModelThumbnails";
import { fetchVerifiedGltfBytes } from "./simulation/gltfBinary";
import * as studioEnvironment from "./simulation/studio/studioEnvironment";

const { configureAssets } = assets;

const webglRendererSpies = vi.hoisted(() => ({
  constructed: vi.fn(),
  forceContextLoss: vi.fn(),
  dispose: vi.fn(),
  clear: vi.fn(),
  render: vi.fn(),
  isContextLost: vi.fn(() => false),
  lastRenderer: null as {
    toneMapping: number;
    toneMappingExposure: number;
    outputColorSpace: string;
  } | null,
}));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  class MockWebGLRenderer {
    readonly domElement: HTMLCanvasElement;
    outputColorSpace = "";
    toneMapping = 0;
    toneMappingExposure = 1;
    constructor(params?: { canvas?: HTMLCanvasElement }) {
      webglRendererSpies.constructed(params);
      this.domElement = params?.canvas as HTMLCanvasElement;
      webglRendererSpies.lastRenderer = this;
    }
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    clear() {
      webglRendererSpies.clear();
    }
    getContext() {
      return { isContextLost: () => webglRendererSpies.isContextLost() };
    }
    render(scene: THREE.Scene, camera: THREE.Camera) {
      webglRendererSpies.render(scene, camera);
    }
    forceContextLoss() {
      webglRendererSpies.forceContextLoss();
    }
    dispose() {
      webglRendererSpies.dispose();
    }
  }
  return { ...actual, WebGLRenderer: MockWebGLRenderer };
});

const previousSubtle = globalThis.crypto.subtle;
const PROD_HUB = "https://hub.liyanlabs.com";
const TEST_HUB = "https://hub.test.liyanlabs.com";
const PREVIEW_URL = `${PROD_HUB}/previews/custom-robot.glb`;
const CONTEXT_LOST_EVENT = "webglcontextlost";
const UBUNTU_ASSET = "models/worker-host-ubuntu.png";
type PngAsset = { bytes: Uint8Array; mediaType: string };
type HubVersionResult = Awaited<ReturnType<typeof hubService.version>>;
type FakeStudioCanvas = ReturnType<typeof createFakeStudioCanvas>;
interface FakeEnvTarget {
  readonly envTexture: THREE.Texture;
  readonly envDispose: ReturnType<typeof vi.fn>;
  readonly envTarget: THREE.WebGLRenderTarget;
}
type BakeStudioSpy = MockInstance<
  typeof studioEnvironment.bakeStudioEnvironment
>;

function sha256Digest(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function makePng(bytes: readonly number[]): PngAsset {
  return { bytes: new Uint8Array(bytes), mediaType: "image/png" };
}

function pngUrl(tag: string): string {
  return `data:image/png;base64,${tag}`;
}

function makeModel(
  name: string,
  overrides: Partial<DeviceModelRef> = {},
): DeviceModelRef {
  return {
    namespace: "opensdl",
    name,
    version: "1.0.0",
    format: "glb",
    ...overrides,
  };
}

function makePinnedModel(
  name: string,
  manifestChar: string,
  bytes: Uint8Array,
  overrides: Partial<DeviceModelRef> = {},
): DeviceModelRef {
  return makeModel(name, {
    manifestDigest: `sha256:${manifestChar.repeat(64)}`,
    previewDigest: sha256Digest(bytes),
    ...overrides,
  });
}

function deferred<TValue>() {
  let resolve!: (value: TValue) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<TValue>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

const unusedAssetRead = async () => {
  throw new Error("unused");
};

function configurePreviewBytes(signal: AbortSignal, bytes: Uint8Array) {
  configureAssets(unusedAssetRead, signal, async () => bytes);
}

function stubHubVersion(
  bytes: Uint8Array | null,
  manifestChar: string,
  hubOrigin = PROD_HUB,
) {
  const url = `${hubOrigin}/previews/custom-robot.glb`;
  return vi.spyOn(hubService, "version").mockResolvedValue({
    namespace: "opensdl",
    name: "custom-robot",
    version: "1.0.0",
    manifest_digest: `sha256:${manifestChar.repeat(64)}`,
    preview: bytes ? { url, digest: sha256Digest(bytes) } : { url },
  } as HubVersionResult);
}

function stubFetchBytes(bytes: Uint8Array) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: true,
    arrayBuffer: async () => bytes.buffer.slice(0),
  } as Response);
}

async function withFakeDocument(
  fakeDocument: unknown,
  run: () => Promise<void>,
): Promise<void> {
  const hadDocument = "document" in globalThis;
  const previousDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = fakeDocument;
  try {
    await run();
  } finally {
    if (hadDocument) {
      (globalThis as { document?: unknown }).document = previousDocument;
    } else {
      delete (globalThis as { document?: unknown }).document;
    }
  }
}

async function withLifetime(
  run: (lifetime: AbortController) => Promise<void>,
  hubOrigin?: string,
): Promise<void> {
  const lifetime = new AbortController();
  try {
    if (hubOrigin !== undefined) setHubOrigin(hubOrigin, lifetime.signal);
    await run(lifetime);
  } finally {
    lifetime.abort();
  }
}

async function withBoundLifetime(
  run: (lifetime: AbortController) => Promise<void>,
  hubOrigin?: string,
): Promise<void> {
  await withLifetime(async (lifetime) => {
    bindDeviceModelThumbnailLifetime(lifetime.signal);
    await run(lifetime);
  }, hubOrigin);
}

async function withStudioCanvases(
  canvases: readonly FakeStudioCanvas[],
  run: (lifetime: AbortController) => Promise<void>,
  previewBytes?: Uint8Array,
): Promise<void> {
  let index = 0;
  const createElement = vi.fn(
    () => canvases[Math.min(index++, canvases.length - 1)],
  );
  await withFakeDocument({ createElement }, () =>
    withLifetime(async (lifetime) => {
      if (previewBytes) {
        bindDeviceModelThumbnailLifetime(lifetime.signal);
        configurePreviewBytes(lifetime.signal, previewBytes);
        stubBoxGltfParse();
      }
      await run(lifetime);
    }),
  );
}

async function withStudioEnvs(
  bytes: Uint8Array,
  canvases: readonly FakeStudioCanvas[],
  run: (
    envs: readonly FakeEnvTarget[],
    bakeSpy: BakeStudioSpy,
    lifetime: AbortController,
  ) => Promise<void>,
): Promise<void> {
  const envs: FakeEnvTarget[] = canvases.map(() => {
    const envTexture = new THREE.Texture();
    const envDispose = vi.fn();
    const envTarget = {
      texture: envTexture,
      dispose: envDispose,
    } as unknown as THREE.WebGLRenderTarget;
    return { envTexture, envDispose, envTarget };
  });
  let envIndex = 0;
  const bakeSpy = vi
    .spyOn(studioEnvironment, "bakeStudioEnvironment")
    .mockImplementation(
      () => envs[Math.min(envIndex++, envs.length - 1)].envTarget,
    );
  try {
    await withStudioCanvases(
      canvases,
      (lifetime) => run(envs, bakeSpy, lifetime),
      bytes,
    );
  } finally {
    for (const env of envs) env.envTexture.dispose();
  }
}

function expectContextLostListenerRemoved(canvas: FakeStudioCanvas) {
  const contextLostCall = canvas.addEventListener.mock.calls.find(
    ([eventName]) => eventName === CONTEXT_LOST_EVENT,
  );
  expect(contextLostCall?.[1]).toBeTypeOf("function");
  expect(canvas.removeEventListener).toHaveBeenCalledWith(
    CONTEXT_LOST_EVENT,
    contextLostCall?.[1],
  );
}

async function expectStudioMiss(
  model: DeviceModelRef,
  canvas: FakeStudioCanvas,
  env: FakeEnvTarget | null,
  forceLoss: number,
  dispose: number,
  expectNoReadback = false,
) {
  expect(await requestDeviceModelThumbnail(model)).toBeNull();
  expect(peekDeviceModelThumbnail(model)).toBeNull();
  if (expectNoReadback) expect(canvas.toDataURL).not.toHaveBeenCalled();
  if (env) expect(env.envDispose).toHaveBeenCalledTimes(1);
  expect(webglRendererSpies.forceContextLoss).toHaveBeenCalledTimes(forceLoss);
  expect(webglRendererSpies.dispose).toHaveBeenCalledTimes(dispose);
  expectContextLostListenerRemoved(canvas);
}

function createFakeStudioCanvas(
  toDataUrl: string | (() => string) = pngUrl("studio"),
) {
  const contextLostListeners = new Set<() => void>();
  return {
    width: 0,
    height: 0,
    addEventListener: vi.fn((eventName: string, listener: () => void) => {
      if (eventName === CONTEXT_LOST_EVENT) contextLostListeners.add(listener);
    }),
    removeEventListener: vi.fn((eventName: string, listener: () => void) => {
      if (eventName === CONTEXT_LOST_EVENT)
        contextLostListeners.delete(listener);
    }),
    toDataURL: vi.fn(
      typeof toDataUrl === "string" ? () => toDataUrl : toDataUrl,
    ),
    dispatchContextLost() {
      for (const listener of Array.from(contextLostListeners)) listener();
    },
  };
}

function makeBoxGltf(material: THREE.Material = new THREE.MeshBasicMaterial()) {
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));
  return { scene, scenes: [scene] } as unknown as GLTF;
}

function stubBoxGltfParse() {
  return vi
    .spyOn(GLTFLoader.prototype, "parseAsync")
    .mockImplementation(async () => makeBoxGltf());
}

function resetWebglSpies() {
  webglRendererSpies.constructed.mockReset();
  webglRendererSpies.forceContextLoss.mockReset();
  webglRendererSpies.dispose.mockReset();
  webglRendererSpies.clear.mockReset();
  webglRendererSpies.render.mockReset();
  webglRendererSpies.isContextLost.mockReset();
  webglRendererSpies.isContextLost.mockReturnValue(false);
  webglRendererSpies.lastRenderer = null;
}

beforeEach(() => {
  resetWebglSpies();
  if (!globalThis.crypto.subtle) {
    (globalThis.crypto as { subtle?: SubtleCrypto }).subtle =
      webcrypto.subtle as unknown as SubtleCrypto;
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (!previousSubtle) {
    delete (globalThis.crypto as { subtle?: SubtleCrypto }).subtle;
  }
});

describe("fetchVerifiedDeviceModelGltf", () => {
  it.each([
    ["hub.custom.example", [5, 6, 7, 8], "f"],
    ["HUB.LIYANLABS.COM", [9, 8, 7, 6], "b"],
  ] as const)(
    "resolves from the active Hub origin for model.registry=%s",
    async (registry, rawBytes, manifestChar) => {
      await withLifetime(async (lifetime) => {
        const bytes = new Uint8Array(rawBytes);
        const versionSpy = stubHubVersion(bytes, manifestChar);
        stubFetchBytes(bytes);
        const result = await fetchVerifiedDeviceModelGltf(
          makeModel("custom-robot", { registry }),
          lifetime.signal,
        );
        expect(versionSpy).toHaveBeenCalledOnce();
        expect(new Uint8Array(result!)).toEqual(bytes);
      }, PROD_HUB);
    },
  );

  it("fails closed when no active Hub origin is configured", async () => {
    await withLifetime(async (lifetime) => {
      const versionSpy = vi.spyOn(hubService, "version");
      const result = await fetchVerifiedDeviceModelGltf(
        makeModel("custom-robot", { registry: "hub.liyanlabs.com" }),
        lifetime.signal,
      );
      expect(result).toBeNull();
      expect(versionSpy).not.toHaveBeenCalled();
    }, "");
  });

  it("still returns a digest-pinned runner preview even when model.registry differs from the configured Hub", async () => {
    await withLifetime(async (lifetime) => {
      const bytes = new Uint8Array([1, 2, 3, 4]);
      configurePreviewBytes(lifetime.signal, bytes);
      const versionSpy = vi.spyOn(hubService, "version");
      const result = await fetchVerifiedDeviceModelGltf(
        makePinnedModel("custom-robot", "a", bytes, {
          registry: "hub.custom.example",
        }),
        lifetime.signal,
      );
      expect(new Uint8Array(result!)).toEqual(bytes);
      expect(versionSpy).not.toHaveBeenCalled();
    }, PROD_HUB);
  });

  it("fails closed without fetching or parsing GLB bytes when Hub returns a preview without a digest", async () => {
    await withBoundLifetime(async (lifetime) => {
      stubHubVersion(null, "c");
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const parseSpy = vi.spyOn(GLTFLoader.prototype, "parseAsync");
      const model = makeModel("custom-robot");
      await expect(
        fetchVerifiedDeviceModelGltf(model, lifetime.signal),
      ).rejects.toThrow("Missing OpenSDL-Hub preview digest");
      expect(await requestDeviceModelThumbnail(model)).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(parseSpy).not.toHaveBeenCalled();
      await expect(
        fetchVerifiedGltfBytes(PREVIEW_URL, "", lifetime.signal),
      ).rejects.toThrow("Missing GLTF SHA-256 digest");
      expect(fetchSpy).not.toHaveBeenCalled();
    }, PROD_HUB);
  });

  it("clears cached thumbnails and re-fetches when the active Hub origin switches", async () => {
    const glbBytes = new Uint8Array([31, 32, 33, 34]);
    let renderedIndex = 0;
    const fakeCanvas = createFakeStudioCanvas(() =>
      pngUrl(`hub-thumb-${++renderedIndex}`),
    );
    await withStudioCanvases([fakeCanvas], async (lifetime) => {
      bindDeviceModelThumbnailLifetime(lifetime.signal);
      setHubOrigin(TEST_HUB, lifetime.signal);
      const versionSpy = stubHubVersion(glbBytes, "1", TEST_HUB);
      stubFetchBytes(glbBytes);
      stubBoxGltfParse();

      const model = makeModel("custom-robot");
      const firstThumb = await requestDeviceModelThumbnail(model);
      expect(firstThumb).toBe(pngUrl("hub-thumb-1"));
      expect(await requestDeviceModelThumbnail(model)).toBe(firstThumb);
      expect(versionSpy).toHaveBeenCalledTimes(1);

      setActiveHubOrigin(PROD_HUB);
      expect(await requestDeviceModelThumbnail(model)).toBe(
        pngUrl("hub-thumb-2"),
      );
      expect(versionSpy).toHaveBeenCalledTimes(2);
    });
  });

  it("aborts in-flight thumbnail requests on Hub switch and schedules studio idle disposal", async () => {
    vi.useFakeTimers();
    const glbBytes = new Uint8Array([41, 42, 43, 44]);
    const fakeCanvas = createFakeStudioCanvas(pngUrl("studio-initial"));
    await withStudioCanvases(
      [fakeCanvas],
      async (lifetime) => {
        setHubOrigin(TEST_HUB, lifetime.signal);
        const initialThumb = await requestDeviceModelThumbnail(
          makePinnedModel("studio-seed", "2", glbBytes),
        );
        expect(initialThumb).toBe(pngUrl("studio-initial"));
        expect(webglRendererSpies.constructed).toHaveBeenCalledTimes(1);

        let capturedSignal: AbortSignal | undefined;
        vi.spyOn(hubService, "version").mockImplementation(
          (_namespace, _name, _version, signal) =>
            new Promise((_resolve, reject) => {
              capturedSignal = signal;
              signal?.addEventListener("abort", () =>
                reject(new Error("aborted")),
              );
            }),
        );
        const inflight = requestDeviceModelThumbnail(makeModel("slow-robot"));
        expect(capturedSignal?.aborted).toBe(false);
        setActiveHubOrigin(PROD_HUB);
        expect(capturedSignal?.aborted).toBe(true);
        expect(await inflight).toBeNull();
        await vi.advanceTimersByTimeAsync(5_000);
        expect(webglRendererSpies.forceContextLoss).toHaveBeenCalledTimes(1);
        expect(webglRendererSpies.dispose).toHaveBeenCalledTimes(1);
      },
      glbBytes,
    );
  });
});

describe("bindDeviceModelThumbnailLifetime", () => {
  const bundledModel = makeModel("elite-es66-robot");

  it("clears cached URLs immediately on rebind before the prior signal aborts so revoked blob URLs are never reused", async () => {
    const firstLifetime = new AbortController();
    const secondLifetime = new AbortController();
    const firstRead = vi.fn(async () => makePng([1, 2, 3]));
    const secondRead = vi.fn(async () => makePng([4, 5, 6]));

    try {
      bindDeviceModelThumbnailLifetime(firstLifetime.signal);
      configureAssets(firstRead, firstLifetime.signal);
      const firstUrl = await requestDeviceModelThumbnail(bundledModel);
      expect(firstUrl).toMatch(/^blob:/);
      expect(firstRead).toHaveBeenCalledTimes(1);

      bindDeviceModelThumbnailLifetime(secondLifetime.signal);
      firstLifetime.abort();
      configureAssets(secondRead, secondLifetime.signal);

      const secondUrl = await requestDeviceModelThumbnail(bundledModel);
      expect(secondUrl).toMatch(/^blob:/);
      expect(secondUrl).not.toBe(firstUrl);
      expect(secondRead).toHaveBeenCalledTimes(1);
    } finally {
      firstLifetime.abort();
      secondLifetime.abort();
    }
  });

  it("clears existing cache and returns null without fetching when bound to an already-aborted signal", async () => {
    const abortedLifetime = new AbortController();
    abortedLifetime.abort();
    const read = vi.fn(async () => makePng([7, 8, 9]));
    await withBoundLifetime(async (activeLifetime) => {
      configureAssets(read, activeLifetime.signal);
      expect(await requestDeviceModelThumbnail(bundledModel)).toMatch(/^blob:/);
      const addListenerSpy = vi.spyOn(
        abortedLifetime.signal,
        "addEventListener",
      );
      const versionSpy = vi.spyOn(hubService, "version");
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      bindDeviceModelThumbnailLifetime(abortedLifetime.signal);
      expect(addListenerSpy).not.toHaveBeenCalled();
      expect(await requestDeviceModelThumbnail(bundledModel)).toBeNull();
      const remoteModel = makeModel("custom-robot");
      expect(await requestDeviceModelThumbnail(remoteModel)).toBeNull();
      expect(read).toHaveBeenCalledTimes(1);
      expect(versionSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  it("does not schedule an idle dispose timer when a render completes after abort", async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const bytes = new Uint8Array([10, 11, 12, 13]);
    await withLifetime(async (lifetime) => {
      const createElement = vi.fn(() => {
        lifetime.abort();
        throw new Error("aborted during studio acquisition");
      });
      await withFakeDocument({ createElement }, async () => {
        bindDeviceModelThumbnailLifetime(lifetime.signal);
        configurePreviewBytes(lifetime.signal, bytes);
        vi.spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValue({
          scene: new THREE.Group(),
          scenes: [],
        } as unknown as GLTF);

        const result = await requestDeviceModelThumbnail(
          makePinnedModel("custom-robot", "d", bytes),
        );

        expect(result).toBeNull();
        expect(createElement).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
        expect(setTimeoutSpy).not.toHaveBeenCalled();
      });
    });
  });

  it("reschedules studio idle disposal when a non-studio pending request settles after the initial idle timer fires", async () => {
    vi.useFakeTimers();
    const glbBytes = new Uint8Array([20, 21, 22, 23]);
    const fakeCanvas = createFakeStudioCanvas();
    const pendingAsset = deferred<PngAsset>();
    const bundledRead = vi.fn(() => pendingAsset.promise);
    await withStudioCanvases([fakeCanvas], async (lifetime) => {
      bindDeviceModelThumbnailLifetime(lifetime.signal);
      configureAssets(bundledRead, lifetime.signal, async () => glbBytes);
      stubBoxGltfParse();
      const studioThumb = await requestDeviceModelThumbnail(
        makePinnedModel("studio-robot", "e", glbBytes),
      );
      expect(studioThumb).toBe("data:image/png;base64,studio");
      expect(webglRendererSpies.constructed).toHaveBeenCalledTimes(1);
      expect(webglRendererSpies.dispose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      const pendingBundled = requestDeviceModelThumbnail(bundledModel);
      expect(bundledRead).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(webglRendererSpies.dispose).not.toHaveBeenCalled();
      pendingAsset.resolve(makePng([1, 2, 3]));
      expect(await pendingBundled).toMatch(/^blob:/);
      expect(webglRendererSpies.dispose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(webglRendererSpies.dispose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(webglRendererSpies.forceContextLoss).toHaveBeenCalledTimes(1);
      expect(webglRendererSpies.dispose).toHaveBeenCalledTimes(1);
      expect(fakeCanvas.removeEventListener).toHaveBeenCalledTimes(1);
    });
  });

  it("aborts and drops a pending request when Hub origin switches synchronously inside the loader", async () => {
    let firstSignal: AbortSignal | undefined;
    const firstRead = deferred<PngAsset>();
    let callCount = 0;
    const readAsset = vi.fn((_assetPath: string, signal?: AbortSignal) => {
      callCount += 1;
      if (callCount === 1) {
        firstSignal = signal;
        setActiveHubOrigin(PROD_HUB);
        return firstRead.promise;
      }
      return Promise.resolve(makePng([137, 80, 78, 71, 2]));
    });
    await withBoundLifetime(async (lifetime) => {
      configureAssets(readAsset, lifetime.signal);
      const staleRequest = requestBundledAssetThumbnail(UBUNTU_ASSET);
      expect(firstSignal?.aborted).toBe(true);
      const freshRequest = requestBundledAssetThumbnail(UBUNTU_ASSET);
      expect(freshRequest).not.toBe(staleRequest);
      expect(readAsset).toHaveBeenCalledTimes(2);
      const freshUrl = await freshRequest;
      expect(freshUrl).toMatch(/^blob:/);
      expect(peekBundledAssetThumbnail(UBUNTU_ASSET)).toBe(freshUrl);
      firstRead.resolve(makePng([137, 80, 78, 71, 1]));
      expect(await staleRequest).toBeNull();
      expect(peekBundledAssetThumbnail(UBUNTU_ASSET)).toBe(freshUrl);
    }, TEST_HUB);
  });

  it("deduplicates requestBundledAssetThumbnail calls, shares the bundled cache, and drops stale Hub-switch results", async () => {
    const firstRead = deferred<PngAsset>();
    const readAsset = vi.fn(() => firstRead.promise);
    const pngBytes = [137, 80, 78, 71, 13, 10, 26, 10];
    const macosAsset = "models/worker-host-macos.png";
    const windowsAsset = "models/worker-host-windows.png";
    await withBoundLifetime(async (lifetime) => {
      configureAssets(readAsset, lifetime.signal);
      const firstPromise = requestBundledAssetThumbnail(UBUNTU_ASSET);
      expect(requestBundledAssetThumbnail(UBUNTU_ASSET)).toBe(firstPromise);
      expect(readAsset).toHaveBeenCalledTimes(1);
      firstRead.resolve(makePng([1, 2, 3, 4]));
      const resolvedUrl = await firstPromise;
      expect(resolvedUrl).toMatch(/^blob:/);
      expect(peekBundledAssetThumbnail(UBUNTU_ASSET)).toBe(resolvedUrl);
      expect(await requestBundledAssetThumbnail(UBUNTU_ASSET)).toBe(
        resolvedUrl,
      );
      expect(readAsset).toHaveBeenCalledTimes(1);

      const workstation = makeModel("prcxi-sc9300-workstation");
      expect(peekDeviceModelThumbnail(workstation)).toBeNull();
      const deviceRead = vi.fn(async () => makePng(pngBytes));
      configureAssets(deviceRead, lifetime.signal);
      const deviceUrl = await requestBundledAssetThumbnail(
        "models/prcxi-sc9300-workstation.png",
      );
      expect(deviceUrl).toMatch(/^blob:/);
      expect(peekDeviceModelThumbnail(workstation)).toBe(deviceUrl);
      expect(await requestDeviceModelThumbnail(workstation)).toBe(deviceUrl);
      expect(deviceRead).toHaveBeenCalledTimes(1);

      let capturedSignal: AbortSignal | undefined;
      const staleRead = deferred<PngAsset>();
      configureAssets((_assetPath, signal) => {
        capturedSignal = signal;
        return staleRead.promise;
      }, lifetime.signal);
      const inflight = requestBundledAssetThumbnail(macosAsset);
      setActiveHubOrigin(PROD_HUB);
      expect(capturedSignal?.aborted).toBe(true);
      staleRead.resolve(makePng(pngBytes));
      expect(await inflight).toBeNull();
      expect(peekBundledAssetThumbnail(macosAsset)).toBeNull();

      const staleAssetUrl = deferred<string>();
      const assetUrlSpy = vi
        .spyOn(assets, "assetUrl")
        .mockReturnValueOnce(staleAssetUrl.promise);
      const staleUrlRequest = requestBundledAssetThumbnail(windowsAsset);
      setActiveHubOrigin(TEST_HUB);
      staleAssetUrl.resolve("blob:stale-windows-thumb");
      expect(await staleUrlRequest).toBeNull();
      expect(peekBundledAssetThumbnail(windowsAsset)).toBeNull();
      assetUrlSpy.mockRestore();
    }, TEST_HUB);
  });

  it("clears pendingRequests before null resolution so retries inside .then() and peer microtasks start a fresh load", async () => {
    await withBoundLifetime(async (lifetime) => {
      const firstRead = deferred<PngAsset>();
      let readCount = 0;
      const readAsset = vi.fn(() =>
        ++readCount === 1
          ? firstRead.promise
          : Promise.resolve(makePng([137, 80, 78, 71, 2])),
      );
      configureAssets(readAsset, lifetime.signal);
      const firstPromise = requestBundledAssetThumbnail(UBUNTU_ASSET);
      const chainedRetry = firstPromise.then((firstResult) => {
        expect(firstResult).toBeNull();
        const nextPromise = requestBundledAssetThumbnail(UBUNTU_ASSET);
        expect(nextPromise).not.toBe(firstPromise);
        return nextPromise;
      });
      firstRead.reject(new Error("transient read failure"));
      expect(await chainedRetry).toMatch(/^blob:/);
      expect(readAsset).toHaveBeenCalledTimes(2);

      const peerAsset = "models/worker-host-linux.png";
      const peerDeferred = deferred<string>();
      const assetUrlSpy = vi
        .spyOn(assets, "assetUrl")
        .mockReturnValueOnce(peerDeferred.promise)
        .mockResolvedValueOnce("blob:microtask-retry");
      const initialPeer = requestBundledAssetThumbnail(peerAsset);
      let microtaskRetry: Promise<string | null> | undefined;
      const peerMicrotask = peerDeferred.promise.then(() => {
        microtaskRetry = requestBundledAssetThumbnail(peerAsset);
      });
      peerDeferred.resolve("");
      await peerMicrotask;
      expect(await initialPeer).toBeNull();
      expect(microtaskRetry).not.toBe(initialPeer);
      expect(await microtaskRetry).toBe("blob:microtask-retry");
      expect(assetUrlSpy).toHaveBeenCalledTimes(2);
    });
  });
});

describe("studio renderer lifecycle and recovery", () => {
  it("renders Hub GLB thumbnails at 384px with AgX tone mapping, calibrated materials, and disposed PMREM studio environment", async () => {
    const bytes = new Uint8Array([51, 52, 53, 54]);
    const canvas = createFakeStudioCanvas(pngUrl("pbr-studio"));
    await withStudioEnvs(bytes, [canvas], async ([env], bakeSpy, life) => {
      const mapTexture = new THREE.Texture();
      mapTexture.anisotropy = 1;
      const gltf = makeBoxGltf(
        new THREE.MeshStandardMaterial({ map: mapTexture }),
      );
      vi.spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValue(gltf);
      const model = makePinnedModel("pbr-instrument", "9", bytes, {
        version: "1.1.0",
      });
      expect(await requestDeviceModelThumbnail(model)).toBe(
        pngUrl("pbr-studio"),
      );
      expect(canvas.width).toBe(384);
      expect(canvas.height).toBe(384);
      expect(webglRendererSpies.lastRenderer?.toneMapping).toBe(
        THREE.AgXToneMapping,
      );
      expect(webglRendererSpies.lastRenderer?.toneMappingExposure).toBe(1.12);
      expect(bakeSpy).toHaveBeenCalledTimes(1);
      expect(bakeSpy.mock.calls[0]?.[2]).toBe(0.04);
      expect(bakeSpy.mock.calls[0]?.[3]).toBe(128);
      const rendered = webglRendererSpies.render.mock
        .calls[0]?.[0] as THREE.Scene;
      expect(rendered.environment).toBe(env.envTexture);
      expect(rendered.environmentIntensity).toBe(1.2);
      expect(gltf.scene.userData.studioEnhanced).toBe(true);
      expect(mapTexture.anisotropy).toBe(4);
      life.abort();
      expect(rendered.environment).toBeNull();
      expect(env.envDispose).toHaveBeenCalledTimes(1);
    });
  });

  it("disposes resources when setup fails, even if removeEventListener or WebGLRenderer constructor throws", async () => {
    const bytes = new Uint8Array([61, 62, 63, 64]);
    const badListenerCanvas = createFakeStudioCanvas(pngUrl("unused-1"));
    badListenerCanvas.removeEventListener.mockImplementationOnce(() => {
      throw new Error("removeEventListener failed");
    });
    await withStudioEnvs(bytes, [badListenerCanvas], async ([env]) => {
      const sceneAddSpy = vi
        .spyOn(THREE.Scene.prototype, "add")
        .mockImplementationOnce(() => {
          throw new Error("scene setup failed");
        });
      const first = makePinnedModel("failing-studio-instrument", "8", bytes);
      const second = makePinnedModel("second-failing-studio", "7", bytes);
      await expectStudioMiss(first, badListenerCanvas, env, 1, 1);
      expect(sceneAddSpy).toHaveBeenCalledTimes(1);
      expect(webglRendererSpies.constructed).toHaveBeenCalledTimes(1);
      expect(await requestDeviceModelThumbnail(second)).toBeNull();
      expect(webglRendererSpies.constructed).toHaveBeenCalledTimes(1);
    });

    resetWebglSpies();
    webglRendererSpies.constructed.mockImplementationOnce(() => {
      throw new Error("webgl unavailable");
    });
    const ctorFailCanvas = createFakeStudioCanvas(pngUrl("unused-2"));
    await withStudioEnvs(bytes, [ctorFailCanvas], async () => {
      const model = makePinnedModel("ctor-fail-instrument", "4", bytes);
      await expectStudioMiss(model, ctorFailCanvas, null, 0, 0);
      expect(await requestDeviceModelThumbnail(model)).toBeNull();
      expect(webglRendererSpies.constructed).toHaveBeenCalledTimes(1);
    });
  });

  it("tears down and does not latch studioUnavailable when lifetime aborts during environment baking or setup", async () => {
    const bytes = new Uint8Array([65, 66, 67, 68]);
    const canvases = [
      "abort-non-throw",
      "abort-throw-bake",
      "abort-throw-add",
      "recovered-abort",
    ].map((tag) => createFakeStudioCanvas(pngUrl(tag)));
    const lifetimes: AbortController[] = [];
    const rebindLifetime = (previous: AbortController) => {
      const next = new AbortController();
      lifetimes.push(next);
      previous.abort();
      bindDeviceModelThumbnailLifetime(next.signal);
      configurePreviewBytes(next.signal, bytes);
      return next;
    };
    try {
      await withStudioEnvs(bytes, canvases, async (envs, bakeSpy, first) => {
        let activeLifetime = first;
        let bakeCall = 0;
        bakeSpy.mockImplementation(() => {
          const index = bakeCall++;
          if (index < 2) {
            activeLifetime = rebindLifetime(activeLifetime);
            if (index === 1) throw new Error("bake aborted");
          }
          return envs[index].envTarget;
        });
        const model = makePinnedModel("abort-bake-model", "3", bytes);
        await expectStudioMiss(model, canvases[0], envs[0], 1, 1, true);
        await expectStudioMiss(model, canvases[1], null, 2, 2, true);
        expect(envs[1].envDispose).not.toHaveBeenCalled();
        vi.spyOn(THREE.Scene.prototype, "add").mockImplementationOnce(() => {
          activeLifetime = rebindLifetime(activeLifetime);
          throw new Error("scene add aborted");
        });
        await expectStudioMiss(model, canvases[2], envs[2], 3, 3, true);
        const recovered = await requestDeviceModelThumbnail(model);
        expect(recovered).toBe(pngUrl("recovered-abort"));
        expect(webglRendererSpies.constructed).toHaveBeenCalledTimes(4);
      });
    } finally {
      for (const controller of lifetimes) controller.abort();
    }
  });

  it("tears down and recovers when webglcontextlost fires during environment baking, clear, or render", async () => {
    const bytes = new Uint8Array([71, 72, 73, 74]);
    const canvases = [
      "lost-during-bake",
      "lost-during-clear",
      "blank-event",
      "blank-flag",
      "healthy-render",
    ].map((tag) => createFakeStudioCanvas(pngUrl(tag)));
    await withStudioEnvs(bytes, canvases, async (envs, bakeSpy) => {
      let flagContextLost = false;
      let bakeCall = 0;
      webglRendererSpies.isContextLost.mockImplementation(
        () => flagContextLost,
      );
      bakeSpy.mockImplementation(() => {
        const index = bakeCall++;
        if (index === 0) canvases[0].dispatchContextLost();
        return envs[index].envTarget;
      });
      webglRendererSpies.clear.mockImplementationOnce(() => {
        flagContextLost = true;
      });
      webglRendererSpies.render
        .mockImplementationOnce(() => canvases[2].dispatchContextLost())
        .mockImplementationOnce(() => {
          flagContextLost = true;
        });
      const model = makePinnedModel("bake-and-render-loss", "6", bytes);
      for (const [step, canvas] of canvases.slice(0, 4).entries()) {
        flagContextLost = false;
        await expectStudioMiss(model, canvas, envs[step], 0, step + 1, true);
      }
      expect(webglRendererSpies.render).toHaveBeenCalledTimes(2);
      flagContextLost = false;
      const recovered = await requestDeviceModelThumbnail(model);
      expect(recovered).toBe(pngUrl("healthy-render"));
      expect(webglRendererSpies.constructed).toHaveBeenCalledTimes(5);
    });
  });

  it("rejects non-PNG readbacks and disposes the studio when context is lost during toDataURL or thrown render/readback", async () => {
    const bytes = new Uint8Array([81, 82, 83, 84]);
    let flagContextLost = false;
    webglRendererSpies.isContextLost.mockImplementation(() => flagContextLost);
    let healthyCalls = 0;
    const canvases = [
      createFakeStudioCanvas(() => {
        flagContextLost = true;
        return pngUrl("blank-transparent");
      }),
      createFakeStudioCanvas(pngUrl("unused-throw")),
      createFakeStudioCanvas(() => {
        flagContextLost = true;
        throw new Error("toDataURL context lost");
      }),
      createFakeStudioCanvas(() => {
        healthyCalls += 1;
        return healthyCalls === 1 ? "data:," : pngUrl("recovered-readback");
      }),
    ];
    await withStudioEnvs(bytes, canvases, async (envs) => {
      const model = makePinnedModel("readback-loss", "5", bytes);
      webglRendererSpies.render
        .mockImplementationOnce(() => {})
        .mockImplementationOnce(() => {
          flagContextLost = true;
          throw new Error("render context lost");
        });
      for (const [step, canvas] of canvases.slice(0, 3).entries()) {
        flagContextLost = false;
        await expectStudioMiss(model, canvas, envs[step], 0, step + 1);
      }

      flagContextLost = false;
      expect(await requestDeviceModelThumbnail(model)).toBeNull();
      expect(peekDeviceModelThumbnail(model)).toBeNull();
      expect(webglRendererSpies.dispose).toHaveBeenCalledTimes(3);
      const recovered = await requestDeviceModelThumbnail(model);
      expect(recovered).toBe(pngUrl("recovered-readback"));
      expect(webglRendererSpies.constructed).toHaveBeenCalledTimes(4);
    });
  });
});
