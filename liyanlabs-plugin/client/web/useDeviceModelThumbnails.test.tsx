// @vitest-environment jsdom
import { createHash, webcrypto } from "node:crypto";
import { act, StrictMode, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resolveBundledWorkerHostAsset,
  type DeviceModelRef,
} from "../shared/core/deviceModels";
import {
  hubService,
  setActiveHubOrigin,
  setHubOrigin,
} from "../shared/service/hubService";
import * as assets from "./assets";
import {
  bindDeviceModelThumbnailLifetime,
  peekBundledAssetThumbnail,
  peekDeviceModelThumbnail,
  requestBundledAssetThumbnail,
  requestDeviceModelThumbnail,
  useDeviceModelThumbnails,
  type DeviceModelThumbnailRequest,
  type DeviceThumbnailRequest,
  type UseDeviceModelThumbnailsOptions,
} from "./deviceModelThumbnails";

const { configureAssets } = assets;

interface MockStudioRendererRecord {
  readonly canvas: HTMLCanvasElement;
  readonly forceContextLoss: ReturnType<typeof vi.fn<() => void>>;
  readonly dispose: ReturnType<typeof vi.fn<() => void>>;
}

const studioRendererRecords = vi.hoisted(
  () => [] as MockStudioRendererRecord[],
);

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  class MockWebGLRenderer {
    readonly domElement: HTMLCanvasElement;
    readonly record: MockStudioRendererRecord;
    outputColorSpace = "";
    toneMapping = 0;
    toneMappingExposure = 1;
    constructor(params?: { canvas?: HTMLCanvasElement }) {
      this.domElement = params?.canvas ?? document.createElement("canvas");
      this.record = {
        canvas: this.domElement,
        forceContextLoss: vi.fn<() => void>(),
        dispose: vi.fn<() => void>(),
      };
      studioRendererRecords.push(this.record);
    }
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    clear() {}
    getContext() {
      return { isContextLost: () => false };
    }
    render() {}
    forceContextLoss() {
      this.record.forceContextLoss();
    }
    dispose() {
      this.record.dispose();
    }
  }
  return { ...actual, WebGLRenderer: MockWebGLRenderer };
});

const previousSubtle = globalThis.crypto.subtle;
const originalToDataUrl = HTMLCanvasElement.prototype.toDataURL;
const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;

function makeRemoteModel(name: string): DeviceModelRef {
  return {
    namespace: "opensdl",
    name,
    version: "1.0.0",
    format: "glb",
  };
}

const BUNDLED_MODEL: DeviceModelRef = {
  namespace: "opensdl",
  name: "elite-es66-robot",
  version: "1.0.0",
  format: "glb",
};

function makeGltfBox(): GLTF {
  const scene = new THREE.Group();
  scene.add(
    new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial(),
    ),
  );
  return { scene, scenes: [scene] } as unknown as GLTF;
}

type HubVersionPayload = Awaited<ReturnType<typeof hubService.version>>;
type PngAssetPayload = { bytes: Uint8Array; mediaType: string };

function makePngAsset(seed = 1): PngAssetPayload {
  return {
    bytes: new Uint8Array([137, 80, 78, 71, seed]),
    mediaType: "image/png",
  };
}

function pngThumb(index: number): string {
  return `data:image/png;base64,thumb-${index}`;
}

function installRemotePreviewPipeline() {
  const bytes = new Uint8Array([11, 22, 33, 44]);
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  let renderCount = 0;
  HTMLCanvasElement.prototype.toDataURL = vi.fn(() => pngThumb(++renderCount));
  vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: true,
    arrayBuffer: async () => bytes.buffer.slice(0),
  } as Response);
  vi.spyOn(GLTFLoader.prototype, "parseAsync").mockImplementation(async () =>
    makeGltfBox(),
  );
  return {
    makeVersionPayload: (name: string) =>
      ({
        namespace: "opensdl",
        name,
        version: "1.0.0",
        manifest_digest: "sha256:" + "a".repeat(64),
        preview: {
          url: `https://hub.test.liyanlabs.com/previews/${name}.glb`,
          digest,
        },
      }) as HubVersionPayload,
  };
}

function spyRemoteHubVersion(
  pipeline: ReturnType<typeof installRemotePreviewPipeline>,
) {
  return vi
    .spyOn(hubService, "version")
    .mockImplementation(async (_ns, name) => pipeline.makeVersionPayload(name));
}

interface HarnessSnapshot {
  map: ReadonlyMap<string, string>;
  renders: number;
}

function HookHarness({
  requests,
  options,
  snapshot,
}: {
  readonly requests: readonly DeviceThumbnailRequest[];
  readonly options?: UseDeviceModelThumbnailsOptions;
  readonly snapshot: HarnessSnapshot;
}) {
  const map = useDeviceModelThumbnails(requests, options);
  snapshot.renders += 1;
  snapshot.map = map;
  return <div data-count={String(map.size)} />;
}

async function waitForMapEntry(
  snapshot: HarnessSnapshot,
  id: string,
  expected: string,
) {
  const deadline = Date.now() + 2_000;
  while (snapshot.map.get(id) !== expected && Date.now() < deadline) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
  expect(snapshot.map.get(id)).toBe(expected);
}

async function flushAsyncInsideAct() {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

async function mountHarness(
  element: ReactElement,
  run: (rerender: (next: ReactElement) => Promise<void>) => Promise<void>,
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(element);
    });
    await run(async (next) => {
      await act(async () => {
        root.render(next);
      });
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
}

async function mountThumbnailsHook(
  requests: readonly DeviceThumbnailRequest[],
  run: (
    snapshot: HarnessSnapshot,
    rerender: (
      nextRequests: readonly DeviceThumbnailRequest[],
      nextOptions?: UseDeviceModelThumbnailsOptions,
    ) => Promise<void>,
  ) => Promise<void>,
  options?: UseDeviceModelThumbnailsOptions,
) {
  const snapshot: HarnessSnapshot = { map: new Map(), renders: 0 };
  await mountHarness(
    <HookHarness requests={requests} options={options} snapshot={snapshot} />,
    async (rerenderElement) => {
      await run(snapshot, async (nextRequests, nextOptions) => {
        await rerenderElement(
          <HookHarness
            requests={nextRequests}
            options={nextOptions}
            snapshot={snapshot}
          />,
        );
      });
    },
  );
}

describe("useDeviceModelThumbnails", () => {
  let lifetime: AbortController;
  let blobCounter = 0;
  let revokeObjectUrlSpy: ReturnType<typeof vi.fn<(url: string) => void>>;

  beforeEach(() => {
    lifetime = new AbortController();
    blobCounter = 0;
    studioRendererRecords.length = 0;
    if (!globalThis.crypto.subtle) {
      (globalThis.crypto as { subtle?: SubtleCrypto }).subtle =
        webcrypto.subtle as unknown as SubtleCrypto;
    }
    URL.createObjectURL = vi.fn(() => `blob:test-thumb-${++blobCounter}`);
    revokeObjectUrlSpy = vi.fn<(url: string) => void>();
    URL.revokeObjectURL = revokeObjectUrlSpy;
    bindDeviceModelThumbnailLifetime(lifetime.signal);
    setHubOrigin("https://hub.test.liyanlabs.com", lifetime.signal);
  });

  afterEach(() => {
    lifetime.abort();
    vi.restoreAllMocks();
    HTMLCanvasElement.prototype.toDataURL = originalToDataUrl;
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    if (!previousSubtle) {
      delete (globalThis.crypto as { subtle?: SubtleCrypto }).subtle;
    }
  });

  it("serves warm thumbnails synchronously and refreshes LRU recency so active models survive 64-entry eviction", async () => {
    const pipeline = installRemotePreviewPipeline();
    const versionSpy = spyRemoteHubVersion(pipeline);

    const activeModel = makeRemoteModel("active-arm");
    const warmUrl = await requestDeviceModelThumbnail(activeModel);
    expect(warmUrl).toBe(pngThumb(1));
    expect(versionSpy).toHaveBeenCalledTimes(1);

    const requests: readonly DeviceModelThumbnailRequest[] = [
      { id: "entry:active", model: activeModel },
    ];

    await mountThumbnailsHook(requests, async (snapshot) => {
      expect(snapshot.map.get("entry:active")).toBe(warmUrl);
      expect(versionSpy).toHaveBeenCalledTimes(1);
      const initialMap = snapshot.map;

      const fillerModels: DeviceModelRef[] = [];
      for (let index = 1; index <= 64; index += 1) {
        const filler = makeRemoteModel(`filler-${index}`);
        fillerModels.push(filler);
        await act(async () => {
          await requestDeviceModelThumbnail(filler);
        });
      }

      expect(peekDeviceModelThumbnail(activeModel)).toBe(warmUrl);
      expect(snapshot.map.get("entry:active")).toBe(warmUrl);
      expect(snapshot.map).toBe(initialMap);
      expect(peekDeviceModelThumbnail(fillerModels[0])).toBeNull();
      for (let index = 1; index < fillerModels.length; index += 1) {
        expect(peekDeviceModelThumbnail(fillerModels[index])).not.toBeNull();
      }
    });
  });

  it("keeps peek helpers pure at the 64-entry LRU boundary and automatically re-fetches active model and bundled-asset entries after external eviction", async () => {
    const pipeline = installRemotePreviewPipeline();
    const versionSpy = spyRemoteHubVersion(pipeline);
    configureAssets(async () => makePngAsset(1), lifetime.signal);
    const assetUrlSpy = vi.spyOn(assets, "assetUrl");
    let burstActive = false;
    let burstInFlight = 0;
    let releaseBurst: (() => void) | null = null;
    const burstBarrier = new Promise<void>((resolve) => {
      releaseBurst = resolve;
    });
    vi.spyOn(GLTFLoader.prototype, "parseAsync").mockImplementation(
      async () => {
        if (burstActive) {
          burstInFlight += 1;
          await burstBarrier;
        }
        return makeGltfBox();
      },
    );

    const pureCheckModels: DeviceModelRef[] = [];
    for (let index = 1; index <= 64; index += 1) {
      const model = makeRemoteModel(`pure-${index}`);
      pureCheckModels.push(model);
      await requestDeviceModelThumbnail(model);
    }
    expect(peekDeviceModelThumbnail(pureCheckModels[0])).toBe(pngThumb(1));
    const overflowModel = makeRemoteModel("pure-65");
    await requestDeviceModelThumbnail(overflowModel);
    expect(peekDeviceModelThumbnail(pureCheckModels[0])).toBeNull();
    for (let index = 1; index < pureCheckModels.length; index += 1) {
      expect(peekDeviceModelThumbnail(pureCheckModels[index])).not.toBeNull();
    }
    expect(peekDeviceModelThumbnail(overflowModel)).not.toBeNull();

    const activeModel = makeRemoteModel("evicted-active-arm");
    const activeUrl = await requestDeviceModelThumbnail(activeModel);
    expect(activeUrl).toBe(pngThumb(66));
    const activeAssetPath = "models/worker-host-ubuntu.png";
    const activeAssetUrl = await requestBundledAssetThumbnail(activeAssetPath);
    expect(activeAssetUrl).toBe("blob:test-thumb-1");
    expect(peekBundledAssetThumbnail(activeAssetPath)).toBe(activeAssetUrl);
    expect(assetUrlSpy).toHaveBeenCalledTimes(1);
    versionSpy.mockClear();

    const requests: readonly DeviceThumbnailRequest[] = [
      { id: "entry:evicted-active", model: activeModel },
      { id: "worker:evicted-active", assetPath: activeAssetPath },
    ];

    await mountThumbnailsHook(requests, async (snapshot) => {
      expect(snapshot.map.get("entry:evicted-active")).toBe(activeUrl);
      expect(snapshot.map.get("worker:evicted-active")).toBe(activeAssetUrl);
      expect(versionSpy).not.toHaveBeenCalled();
      expect(assetUrlSpy).toHaveBeenCalledTimes(1);

      burstActive = true;
      const burstPromises = Array.from({ length: 64 }, (_unused, index) =>
        requestDeviceModelThumbnail(
          makeRemoteModel(`burst-filler-${index + 1}`),
        ),
      );
      const barrierDeadline = Date.now() + 2_000;
      while (burstInFlight < 64 && Date.now() < barrierDeadline) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      expect(burstInFlight).toBe(64);
      burstActive = false;

      await act(async () => {
        releaseBurst?.();
        await Promise.all(burstPromises);
      });

      await waitForMapEntry(snapshot, "entry:evicted-active", pngThumb(131));
      await waitForMapEntry(snapshot, "worker:evicted-active", activeAssetUrl!);
      expect(
        versionSpy.mock.calls.filter(
          ([, modelName]) => modelName === "evicted-active-arm",
        ),
      ).toHaveLength(1);
      expect(
        assetUrlSpy.mock.calls.filter(([path]) => path === activeAssetPath),
      ).toHaveLength(2);
      expect(peekBundledAssetThumbnail(activeAssetPath)).toBe(activeAssetUrl);
    });
  });

  it("deduplicates identical DeviceModelRef requests across multiple nodes into one fetch and one render update", async () => {
    const pipeline = installRemotePreviewPipeline();
    let resolveVersion: ((value: HubVersionPayload) => void) | null = null;
    const versionSpy = vi.spyOn(hubService, "version").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveVersion = resolve;
        }),
    );

    const sharedModel = makeRemoteModel("shared-pipette");
    const requests: readonly DeviceModelThumbnailRequest[] = [
      { id: "entry:pipette-1", model: sharedModel },
      { id: "entry:pipette-2", model: sharedModel },
      { id: "entry:pipette-3", model: sharedModel },
    ];

    await mountThumbnailsHook(requests, async (snapshot) => {
      expect(versionSpy).toHaveBeenCalledTimes(1);
      const rendersBeforeResolve = snapshot.renders;

      await act(async () => {
        resolveVersion?.(pipeline.makeVersionPayload("shared-pipette"));
      });
      await waitForMapEntry(snapshot, "entry:pipette-1", pngThumb(1));

      expect(versionSpy).toHaveBeenCalledTimes(1);
      expect(snapshot.renders).toBe(rendersBeforeResolve + 1);
      expect(snapshot.map.get("entry:pipette-1")).toBe(pngThumb(1));
      expect(snapshot.map.get("entry:pipette-2")).toBe(pngThumb(1));
      expect(snapshot.map.get("entry:pipette-3")).toBe(pngThumb(1));
    });
  });

  it("loads concurrent distinct models in O(N) without re-requesting pending peers or looping on steady-state failures", async () => {
    const pipeline = installRemotePreviewPipeline();
    const resolvers = new Map<
      string,
      {
        resolve: (value: HubVersionPayload) => void;
        reject: (reason?: unknown) => void;
      }
    >();
    const versionSpy = vi.spyOn(hubService, "version").mockImplementation(
      (_ns, name) =>
        new Promise((resolve, reject) => {
          resolvers.set(name, { resolve, reject });
        }),
    );

    const requests: readonly DeviceModelThumbnailRequest[] = [
      { id: "entry:a", model: makeRemoteModel("model-a") },
      { id: "entry:b", model: makeRemoteModel("model-b") },
      { id: "entry:c", model: makeRemoteModel("model-c") },
    ];

    await mountThumbnailsHook(requests, async (snapshot, rerender) => {
      expect(versionSpy).toHaveBeenCalledTimes(3);

      await act(async () => {
        resolvers
          .get("model-a")
          ?.resolve(pipeline.makeVersionPayload("model-a"));
      });
      await waitForMapEntry(snapshot, "entry:a", pngThumb(1));
      expect(versionSpy).toHaveBeenCalledTimes(3);

      await act(async () => {
        resolvers.get("model-c")?.reject(new Error("hub unavailable"));
      });
      await flushAsyncInsideAct();
      expect(versionSpy).toHaveBeenCalledTimes(3);

      await rerender([...requests]);
      expect(versionSpy).toHaveBeenCalledTimes(3);

      await act(async () => {
        resolvers
          .get("model-b")
          ?.resolve(pipeline.makeVersionPayload("model-b"));
      });
      await waitForMapEntry(snapshot, "entry:b", pngThumb(2));
      expect(versionSpy).toHaveBeenCalledTimes(3);
      expect(snapshot.map.get("entry:c")).toBeUndefined();
    });
  });

  it("retries after WebGL context-loss mid-flight failures instead of permanently null-poisoning the key", async () => {
    const pipeline = installRemotePreviewPipeline();
    let rejectFirstAttempt: ((reason?: unknown) => void) | null = null;
    let attemptCount = 0;
    const versionSpy = vi
      .spyOn(hubService, "version")
      .mockImplementation((_ns, name) => {
        if (name === "studio-seed" || name === "after-studio-loss") {
          return Promise.resolve(pipeline.makeVersionPayload(name));
        }
        attemptCount += 1;
        if (attemptCount === 1) {
          return new Promise((_resolve, reject) => {
            rejectFirstAttempt = reject;
          });
        }
        return Promise.resolve(pipeline.makeVersionPayload(name));
      });

    const requests: readonly DeviceModelThumbnailRequest[] = [
      { id: "entry:seed", model: makeRemoteModel("studio-seed") },
      { id: "entry:recover", model: makeRemoteModel("recover-arm") },
    ];

    await mountThumbnailsHook(
      requests,
      async (snapshot, rerender) => {
        await waitForMapEntry(snapshot, "entry:seed", pngThumb(1));
        expect(studioRendererRecords).toHaveLength(1);
        const lostStudio = studioRendererRecords[0];
        const contextLostEvent = new Event("webglcontextlost", {
          cancelable: true,
        });
        await act(async () => {
          lostStudio.canvas.dispatchEvent(contextLostEvent);
        });
        expect(contextLostEvent.defaultPrevented).toBe(false);
        expect(lostStudio.forceContextLoss).not.toHaveBeenCalled();
        expect(lostStudio.dispose).toHaveBeenCalledTimes(1);

        expect(versionSpy).toHaveBeenCalledTimes(2);

        await act(async () => {
          rejectFirstAttempt?.(new Error("context lost mid-flight"));
        });
        await flushAsyncInsideAct();

        await rerender(requests, { fetchEnabled: false, retainCache: true });
        expect(versionSpy).toHaveBeenCalledTimes(2);

        await rerender(requests, { fetchEnabled: true, retainCache: true });
        await waitForMapEntry(snapshot, "entry:recover", pngThumb(2));
        expect(studioRendererRecords).toHaveLength(2);
        expect(studioRendererRecords[1].canvas).not.toBe(lostStudio.canvas);

        const postLossRequests: readonly DeviceModelThumbnailRequest[] = [
          ...requests,
          {
            id: "entry:after-loss",
            model: makeRemoteModel("after-studio-loss"),
          },
        ];
        await rerender(postLossRequests, {
          fetchEnabled: true,
          retainCache: true,
        });
        await waitForMapEntry(snapshot, "entry:after-loss", pngThumb(3));
        expect(studioRendererRecords).toHaveLength(2);
        expect(lostStudio.forceContextLoss).not.toHaveBeenCalled();
      },
      { fetchEnabled: true, retainCache: true },
    );
  });

  it("recovers bundled model fetches aborted mid-flight by a Hub switch and immediately clears revoked blob URLs on lifetime reset", async () => {
    let firstReadAbort: (() => void) | null = null;
    let readCalls = 0;
    const readAsset = vi.fn(
      (_path: string, signal?: AbortSignal) =>
        new Promise<PngAssetPayload>((resolve, reject) => {
          readCalls += 1;
          if (readCalls === 1) {
            const abortHandler = () => reject(new Error("aborted"));
            firstReadAbort = abortHandler;
            signal?.addEventListener("abort", abortHandler, { once: true });
            return;
          }
          resolve(makePngAsset(9));
        }),
    );
    configureAssets(readAsset, lifetime.signal);

    const requests: readonly DeviceModelThumbnailRequest[] = [
      { id: "entry:robot", model: BUNDLED_MODEL },
    ];

    await mountThumbnailsHook(
      requests,
      async (snapshot, rerender) => {
        expect(readAsset).toHaveBeenCalledTimes(1);
        expect(firstReadAbort).not.toBeNull();

        await act(async () => {
          setActiveHubOrigin("https://hub.liyanlabs.com");
        });
        await waitForMapEntry(snapshot, "entry:robot", "blob:test-thumb-1");
        expect(readAsset).toHaveBeenCalledTimes(2);
        const switchedUrl = snapshot.map.get("entry:robot");
        expect(switchedUrl).toMatch(/^blob:test-thumb-/);

        await rerender(requests, { fetchEnabled: false, retainCache: true });
        expect(snapshot.map.get("entry:robot")).toBe(switchedUrl);

        const nextLifetime = new AbortController();
        try {
          await act(async () => {
            bindDeviceModelThumbnailLifetime(nextLifetime.signal);
          });
          expect(snapshot.map.size).toBe(0);
          expect(snapshot.map.get("entry:robot")).toBeUndefined();
          lifetime.abort();
          expect(revokeObjectUrlSpy).toHaveBeenCalledWith(switchedUrl);
        } finally {
          nextLifetime.abort();
        }
      },
      { fetchEnabled: true, retainCache: true },
    );
  });

  it("clears cached remote Hub thumbnails on Hub switch and re-fetches through the hook", async () => {
    const pipeline = installRemotePreviewPipeline();
    const versionSpy = spyRemoteHubVersion(pipeline);

    const remoteModel = makeRemoteModel("hub-switch-arm");
    const requests: readonly DeviceModelThumbnailRequest[] = [
      { id: "entry:hub-arm", model: remoteModel },
    ];

    await mountThumbnailsHook(requests, async (snapshot) => {
      await waitForMapEntry(snapshot, "entry:hub-arm", pngThumb(1));
      expect(versionSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        setActiveHubOrigin("https://hub.liyanlabs.com");
      });
      await waitForMapEntry(snapshot, "entry:hub-arm", pngThumb(2));
      expect(versionSpy).toHaveBeenCalledTimes(2);
      expect(peekDeviceModelThumbnail(remoteModel)).toBe(pngThumb(2));
    });
  });

  it("returns an empty map without fetching when retainCache is false or requests is empty", async () => {
    const pipeline = installRemotePreviewPipeline();
    const versionSpy = spyRemoteHubVersion(pipeline);

    const warmModel = makeRemoteModel("retain-false-warm");
    const warmUrl = await requestDeviceModelThumbnail(warmModel);
    expect(warmUrl).toBe(pngThumb(1));
    versionSpy.mockClear();

    const coldModel = makeRemoteModel("retain-false-cold");
    const requests: readonly DeviceModelThumbnailRequest[] = [
      { id: "entry:warm", model: warmModel },
      { id: "entry:cold", model: coldModel },
    ];

    await mountThumbnailsHook(
      requests,
      async (snapshot, rerender) => {
        expect(snapshot.map.size).toBe(0);
        expect(versionSpy).not.toHaveBeenCalled();
        const emptyMapRef = snapshot.map;

        await rerender([], { fetchEnabled: true, retainCache: true });
        expect(snapshot.map.size).toBe(0);
        expect(snapshot.map).toBe(emptyMapRef);
        expect(versionSpy).not.toHaveBeenCalled();
      },
      { fetchEnabled: true, retainCache: false },
    );
  });

  it("handles React StrictMode double-mount cleanly for mixed warm hits and cold async fetches", async () => {
    const pipeline = installRemotePreviewPipeline();
    const warmModel = makeRemoteModel("strict-warm");
    const coldModel = makeRemoteModel("strict-cold");
    const failingModel = makeRemoteModel("strict-fail");

    let resolveCold: ((value: HubVersionPayload) => void) | null = null;
    let rejectFail: ((reason?: unknown) => void) | null = null;
    const versionSpy = vi
      .spyOn(hubService, "version")
      .mockImplementation((_ns, name) => {
        if (name === "strict-warm") {
          return Promise.resolve(pipeline.makeVersionPayload(name));
        }
        if (name === "strict-cold") {
          return new Promise((resolve) => {
            resolveCold = resolve;
          });
        }
        return new Promise((_resolve, reject) => {
          rejectFail = reject;
        });
      });

    let resolveColdAsset: ((value: PngAssetPayload) => void) | null = null;
    let rejectFailAsset: ((reason?: unknown) => void) | null = null;
    const readAsset = vi.fn((assetPath: string) => {
      if (assetPath === "client/assets/models/worker-host-ubuntu.png") {
        return Promise.resolve(makePngAsset(1));
      }
      if (assetPath === "client/assets/models/worker-host-windows.png") {
        return new Promise<PngAssetPayload>((resolve) => {
          resolveColdAsset = resolve;
        });
      }
      return new Promise<PngAssetPayload>((_resolve, reject) => {
        rejectFailAsset = reject;
      });
    });
    configureAssets(readAsset, lifetime.signal);

    const warmUrl = await requestDeviceModelThumbnail(warmModel);
    expect(warmUrl).toBe(pngThumb(1));
    const warmAssetUrl = await requestBundledAssetThumbnail(
      "models/worker-host-ubuntu.png",
    );
    expect(warmAssetUrl).toBe("blob:test-thumb-1");
    versionSpy.mockClear();
    readAsset.mockClear();

    const requests: readonly DeviceThumbnailRequest[] = [
      { id: "entry:warm", model: warmModel },
      { id: "entry:cold", model: coldModel },
      { id: "entry:fail", model: failingModel },
      { id: "worker:warm", assetPath: "models/worker-host-ubuntu.png" },
      { id: "worker:cold", assetPath: "models/worker-host-windows.png" },
      { id: "worker:fail", assetPath: "models/worker-host-macos.png" },
    ];
    const snapshot: HarnessSnapshot = { map: new Map(), renders: 0 };

    await mountHarness(
      <StrictMode>
        <HookHarness requests={requests} snapshot={snapshot} />
      </StrictMode>,
      async (rerender) => {
        expect(snapshot.map.get("entry:warm")).toBe(warmUrl);
        expect(snapshot.map.get("worker:warm")).toBe(warmAssetUrl);
        expect(versionSpy).toHaveBeenCalledTimes(2);
        expect(readAsset).toHaveBeenCalledTimes(2);

        await act(async () => {
          resolveCold?.(pipeline.makeVersionPayload("strict-cold"));
          rejectFail?.(new Error("boom"));
          resolveColdAsset?.(makePngAsset(4));
          rejectFailAsset?.(new Error("asset boom"));
        });
        await waitForMapEntry(snapshot, "entry:cold", pngThumb(2));
        await waitForMapEntry(snapshot, "worker:cold", "blob:test-thumb-2");
        await flushAsyncInsideAct();
        expect(snapshot.map.get("entry:fail")).toBeUndefined();
        expect(snapshot.map.get("worker:fail")).toBeUndefined();

        await rerender(
          <StrictMode>
            <HookHarness requests={[...requests]} snapshot={snapshot} />
          </StrictMode>,
        );
        expect(versionSpy).toHaveBeenCalledTimes(2);
        expect(readAsset).toHaveBeenCalledTimes(2);
      },
    );
  });

  it("resolves mixed bundled-asset and device-model requests in one hook call, deduplicates shared keys, and respects cache and fetch options", async () => {
    const pipeline = installRemotePreviewPipeline();
    const versionSpy = spyRemoteHubVersion(pipeline);
    const resolvers = new Map<string, (value: PngAssetPayload) => void>();
    const readAsset = vi.fn(
      (assetPath: string) =>
        new Promise<PngAssetPayload>((resolve) => {
          resolvers.set(assetPath, resolve);
        }),
    );
    configureAssets(readAsset, lifetime.signal);

    const requests: readonly DeviceThumbnailRequest[] = [
      {
        id: "worker:alpha",
        assetPath: resolveBundledWorkerHostAsset("ubuntu"),
      },
      { id: "worker:beta", assetPath: resolveBundledWorkerHostAsset("ubuntu") },
      { id: "worker:win", assetPath: resolveBundledWorkerHostAsset("windows") },
      { id: "worker:mac", assetPath: resolveBundledWorkerHostAsset("macos") },
      { id: "worker:linux", assetPath: resolveBundledWorkerHostAsset("linux") },
      { id: "worker:unknown", assetPath: resolveBundledWorkerHostAsset() },
      { id: "entry:robot", model: BUNDLED_MODEL },
      { id: "asset:robot", assetPath: "models/elite-es66-robot.png" },
      { id: "entry:remote", model: makeRemoteModel("mixed-remote-arm") },
    ];

    await mountThumbnailsHook(requests, async (snapshot, rerender) => {
      expect(readAsset).toHaveBeenCalledTimes(5);
      expect(
        readAsset.mock.calls.map(([assetPath]) => assetPath).sort(),
      ).toEqual([
        "client/assets/models/elite-es66-robot.png",
        "client/assets/models/worker-host-linux.png",
        "client/assets/models/worker-host-macos.png",
        "client/assets/models/worker-host-ubuntu.png",
        "client/assets/models/worker-host-windows.png",
      ]);
      await waitForMapEntry(snapshot, "entry:remote", pngThumb(1));
      expect(versionSpy).toHaveBeenCalledTimes(1);

      const rendersBeforeUbuntu = snapshot.renders;
      await act(async () => {
        resolvers.get("client/assets/models/worker-host-ubuntu.png")?.(
          makePngAsset(1),
        );
      });
      await waitForMapEntry(snapshot, "worker:alpha", "blob:test-thumb-1");
      expect(snapshot.renders).toBe(rendersBeforeUbuntu + 1);
      expect(snapshot.map.get("worker:beta")).toBe("blob:test-thumb-1");

      const rendersBeforeRobot = snapshot.renders;
      await act(async () => {
        resolvers.get("client/assets/models/elite-es66-robot.png")?.(
          makePngAsset(11),
        );
      });
      await waitForMapEntry(snapshot, "entry:robot", "blob:test-thumb-2");
      expect(snapshot.renders).toBe(rendersBeforeRobot + 1);
      expect(snapshot.map.get("asset:robot")).toBe("blob:test-thumb-2");

      await act(async () => {
        resolvers.get("client/assets/models/worker-host-linux.png")?.(
          makePngAsset(3),
        );
        resolvers.get("client/assets/models/worker-host-windows.png")?.(
          makePngAsset(5),
        );
        resolvers.get("client/assets/models/worker-host-macos.png")?.(
          makePngAsset(7),
        );
      });
      await waitForMapEntry(snapshot, "worker:unknown", "blob:test-thumb-3");
      expect(snapshot.map.get("worker:linux")).toBe("blob:test-thumb-3");
      expect(snapshot.map.get("worker:win")).toBe("blob:test-thumb-4");
      expect(snapshot.map.get("worker:mac")).toBe("blob:test-thumb-5");

      const stableMap = snapshot.map;
      await act(async () => {
        const unrelated = requestBundledAssetThumbnail("models/pipette.png");
        resolvers.get("client/assets/models/pipette.png")?.(makePngAsset(9));
        await unrelated;
      });
      expect(snapshot.map).toBe(stableMap);

      await rerender(requests, { fetchEnabled: true, retainCache: false });
      expect(snapshot.map.size).toBe(0);

      await rerender(
        [
          {
            id: "worker:alpha",
            assetPath: resolveBundledWorkerHostAsset("ubuntu"),
          },
          { id: "entry:robot", model: BUNDLED_MODEL },
        ],
        { fetchEnabled: false, retainCache: true },
      );
      expect(snapshot.map.get("worker:alpha")).toBe("blob:test-thumb-1");
      expect(snapshot.map.get("entry:robot")).toBe("blob:test-thumb-2");
    });
  });

  it("defers cold BundledAssetThumbnailRequest reads while fetchEnabled is false until fetchEnabled becomes true", async () => {
    const readAsset = vi.fn(async () => makePngAsset(12));
    configureAssets(readAsset, lifetime.signal);

    const requests: readonly DeviceThumbnailRequest[] = [
      { id: "worker:cold", assetPath: "models/worker-host-ubuntu.png" },
    ];

    await mountThumbnailsHook(
      requests,
      async (snapshot, rerender) => {
        await flushAsyncInsideAct();
        expect(readAsset).not.toHaveBeenCalled();
        expect(snapshot.map.size).toBe(0);

        await rerender(requests, { fetchEnabled: true, retainCache: true });
        await waitForMapEntry(snapshot, "worker:cold", "blob:test-thumb-1");
        expect(readAsset).toHaveBeenCalledTimes(1);
        expect(readAsset).toHaveBeenCalledWith(
          "client/assets/models/worker-host-ubuntu.png",
          expect.any(AbortSignal),
        );
      },
      { fetchEnabled: false, retainCache: true },
    );
  });
});
