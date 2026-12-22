import { QueryClient } from "@tanstack/react-query";
import * as THREE from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTestClientModuleHarness,
  type OpenSDLOperationHandler,
} from "../shared/__fixtures__/clientModuleContextFixture";
import type {
  OsdlDevice,
  SavedLaboratoryConnection,
} from "../shared/contract";
import { studio516Room } from "../shared/core/environmentAsset";
import {
  simulationEnvironmentQueryKey,
  type SimulationEnvironmentInspection,
} from "../shared/hooks/simulationMutationReconcile";
import type { OpenSDLContext } from "../shared/runtime";

const sceneFixture = vi.hoisted(() => ({
  loadHardwareModelAsset: vi.fn(),
  fetchVerifiedScenePreview: vi.fn(),
  fetchVerifiedDeviceModelGltf: vi.fn(),
  gltfParse: vi.fn(),
  bakeRoomContactShadows: vi.fn(),
  disposeContactShadow: vi.fn(),
  disposeBench: vi.fn(),
  disposeMaterials: vi.fn(),
  disposeCyclorama: vi.fn(),
}));

vi.mock("./assets", () => ({
  assetUrl: vi.fn(),
}));

vi.mock("./deviceModelThumbnails", () => ({
  fetchVerifiedDeviceModelGltf: sceneFixture.fetchVerifiedDeviceModelGltf,
}));

vi.mock("./simulation/gltfBinary", () => ({
  fetchVerifiedScenePreview: sceneFixture.fetchVerifiedScenePreview,
}));

vi.mock("./simulation/hardwareModelAssets", () => ({
  loadHardwareModelAsset: sceneFixture.loadHardwareModelAsset,
}));

vi.mock("three/examples/jsm/loaders/GLTFLoader.js", () => {
  class MockGLTFLoader {
    parseAsync(buffer: ArrayBuffer, _path: string) {
      return Promise.resolve(sceneFixture.gltfParse(buffer));
    }
  }
  return { GLTFLoader: MockGLTFLoader };
});

vi.mock("./simulation/studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./simulation/studio")>();
  return {
    ...actual,
    createStudioMaterialSet: vi.fn(() => ({
      dispose: sceneFixture.disposeMaterials,
    })),
    buildStudio516BenchGroup: vi.fn(() => {
      const bench = new THREE.Group() as THREE.Group & {
        dispose: () => void;
      };
      bench.dispose = sceneFixture.disposeBench;
      return bench;
    }),
    buildStudioCycloramaGroup: vi.fn(() => ({
      group: new THREE.Group(),
      dispose: sceneFixture.disposeCyclorama,
    })),
    bakeRoomContactShadows:
      sceneFixture.bakeRoomContactShadows.mockImplementation(
        () => sceneFixture.disposeContactShadow,
      ),
  };
});

import {
  computeHeroPosterCameraPose,
  renderLaboratoryPosterSnapshot,
} from "./laboratoryPosterScene";

function makeMockRenderer() {
  const toDataURL = vi.fn((type: string) =>
    type === "image/webp"
      ? "data:image/webp;base64,crisp1080p"
      : "data:image/png;base64,fallback",
  );
  const render = vi.fn();
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 16 },
    toneMappingExposure: 1,
    render,
    domElement: { toDataURL },
  } as unknown as THREE.WebGLRenderer;
  return { renderer, render, toDataURL };
}

function makePosterContext(
  identity: string,
  handler: OpenSDLOperationHandler,
): OpenSDLContext {
  return createTestClientModuleHarness({
    identity,
    installationId: identity,
    handler,
  }).context;
}

describe("renderLaboratoryPosterSnapshot", () => {
  afterEach(() => {
    vi.clearAllMocks();
    sceneFixture.bakeRoomContactShadows.mockImplementation(
      () => sceneFixture.disposeContactShadow,
    );
  });

  it("renders all live physical hardware twins with telemetry, pose overrides, cycles lighting, and contact shadow baking without fetching simulation environment", async () => {
    const queryClient = new QueryClient();
    const call = vi.fn();
    const twinDispose = vi.fn();
    sceneFixture.loadHardwareModelAsset.mockImplementation(() =>
      Promise.resolve({
        object: new THREE.Group(),
        dispose: twinDispose,
      }),
    );

    const connection: SavedLaboratoryConnection = {
      id: "lab-gamma",
      adopted: true,
      connection: {
        mode: "remote",
        auth: "account",
        endpoint: "100.64.0.10:50051",
      },
      name: "gamma-dev-cluster",
      has_physical: true,
    };
    const liveDevices: OsdlDevice[] = [
      {
        device_id: "gamma:elite-es66",
        device_type: "elite.es66",
        description: "Elite ES66",
        online: true,
        actions: [],
        last_status: {
          device_id: "gamma:elite-es66",
          timestamp: 10,
          properties: { running: true, jaw_gap_mm: 20 },
        },
      },
      {
        device_id: "gamma:sc9300",
        device_type: "prcxi.sc9300",
        description: "PRCXI SC9300",
        online: true,
        actions: [],
        last_status: null,
      },
    ];

    const { renderer, render, toDataURL } = makeMockRenderer();
    const getEnvTarget = vi.fn(
      () => ({ texture: new THREE.Texture() }) as THREE.WebGLRenderTarget,
    );

    const url = await renderLaboratoryPosterSnapshot({
      renderer,
      getEnvTarget,
      context: makePosterContext(
        "inst-poster-scene",
        (operation, args, options) => call(operation, args, options),
      ),
      queryClient,
      connection,
      isActiveConnected: true,
      dark: true,
      liveDevices,
      twinOverrides: {
        "gamma:sc9300": {
          position: [0.3, 0.86, -0.4],
          rotation: [0, 0.25, 0],
        },
      },
      signal: new AbortController().signal,
    });

    expect(url).toBe("data:image/webp;base64,crisp1080p");
    expect(call).not.toHaveBeenCalled();
    expect(sceneFixture.loadHardwareModelAsset).toHaveBeenCalledTimes(2);
    expect(sceneFixture.loadHardwareModelAsset).toHaveBeenCalledWith(
      "elite-es66-robot",
      expect.any(AbortSignal),
      expect.objectContaining({ online: true, running: true }),
    );
    expect(sceneFixture.loadHardwareModelAsset).toHaveBeenCalledWith(
      "prcxi-sc9300-workstation",
      expect.any(AbortSignal),
      expect.objectContaining({ online: true }),
    );
    expect(getEnvTarget).toHaveBeenCalledWith(
      expect.objectContaining({ preset: "cycles", dark: true }),
    );
    expect(sceneFixture.bakeRoomContactShadows).toHaveBeenCalledTimes(1);
    expect(sceneFixture.bakeRoomContactShadows).toHaveBeenCalledWith({
      renderer,
      scene: expect.any(THREE.Scene),
      layout: studio516Room.layout,
      dark: true,
      quality: "high",
    });
    expect(sceneFixture.disposeContactShadow).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(1);
    expect(toDataURL).toHaveBeenCalledWith("image/webp", 0.95);
    expect(twinDispose).toHaveBeenCalledTimes(2);
    expect(sceneFixture.disposeBench).toHaveBeenCalledTimes(1);
    expect(sceneFixture.disposeMaterials).toHaveBeenCalledTimes(1);
    expect(sceneFixture.disposeCyclorama).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });

  it("delegates standard OCI virtual lab instruments directly to fetchVerifiedDeviceModelGltf without duplicate scenePreview RPC", async () => {
    const queryClient = new QueryClient();
    const manifestDigest = `sha256:${"a".repeat(64)}`;
    const previewDigest = `sha256:${"b".repeat(64)}`;
    const assetRef = `hub.test.liyanlabs.com/opensdl/thermal-cycler:1.0.0@${manifestDigest}`;
    const call = vi.fn().mockResolvedValue({
      room: studio516Room.ref,
      name: "Virtual PCR",
      revision: 2,
      instruments: [
        {
          id: "cycler-1",
          asset: assetRef,
          version: "1.0.0",
          position: [0.4, 0.86, -0.35],
          rotation: [0, 0, 0],
          parent: null,
        },
      ],
      previews: {
        [manifestDigest]: previewDigest,
      },
    });
    sceneFixture.fetchVerifiedDeviceModelGltf.mockResolvedValue(
      new Uint8Array([1, 2, 3, 4]).buffer,
    );
    sceneFixture.gltfParse.mockReturnValue({
      scene: new THREE.Group(),
      scenes: [new THREE.Group()],
      parser: { json: { materials: [{}] } },
    });

    const connection: SavedLaboratoryConnection = {
      id: "lab-virtual-pcr",
      adopted: false,
      connection: { mode: "local", simulation_only: true },
      name: "Virtual PCR",
      has_physical: false,
    };
    const { renderer } = makeMockRenderer();
    const getEnvTarget = vi.fn(
      () => ({ texture: new THREE.Texture() }) as THREE.WebGLRenderTarget,
    );

    const url = await renderLaboratoryPosterSnapshot({
      renderer,
      getEnvTarget,
      context: makePosterContext(
        "inst-virtual-poster",
        (operation, args, options) => call(operation, args, options),
      ),
      queryClient,
      connection,
      isActiveConnected: true,
      dark: false,
      signal: new AbortController().signal,
    });

    expect(url).toBe("data:image/webp;base64,crisp1080p");
    expect(call).toHaveBeenCalledWith(
      "simulation.environment",
      {},
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(sceneFixture.fetchVerifiedDeviceModelGltf).toHaveBeenCalledTimes(1);
    expect(sceneFixture.fetchVerifiedDeviceModelGltf).toHaveBeenCalledWith(
      {
        namespace: "opensdl",
        name: "thermal-cycler",
        version: "1.0.0",
        format: "usd",
        registry: "hub.test.liyanlabs.com",
        manifestDigest,
        previewDigest,
      },
      expect.any(AbortSignal),
    );
    expect(sceneFixture.fetchVerifiedScenePreview).not.toHaveBeenCalled();
    expect(sceneFixture.loadHardwareModelAsset).not.toHaveBeenCalled();
    queryClient.clear();
  });

  it("fetches verified local scene preview directly for non-OCI manifest references", async () => {
    const queryClient = new QueryClient();
    const manifestDigest = `sha256:${"c".repeat(64)}`;
    const previewDigest = `sha256:${"d".repeat(64)}`;
    const assetRef = `local-custom-asset@${manifestDigest}`;
    const call = vi.fn().mockResolvedValue({
      room: studio516Room.ref,
      name: "Custom Manifest Lab",
      revision: 3,
      instruments: [
        {
          id: "custom-1",
          asset: assetRef,
          version: "1.0.0",
          position: [0.4, 0.86, -0.35],
          rotation: [0, 0, 0],
          parent: null,
        },
      ],
      previews: {
        [manifestDigest]: previewDigest,
      },
    });
    sceneFixture.fetchVerifiedScenePreview.mockResolvedValue(
      new Uint8Array([5, 6, 7, 8]).buffer,
    );
    sceneFixture.gltfParse.mockReturnValue({
      scene: new THREE.Group(),
      scenes: [new THREE.Group()],
      parser: { json: { materials: [{}] } },
    });

    const connection: SavedLaboratoryConnection = {
      id: "lab-custom-manifest",
      adopted: false,
      connection: { mode: "local", simulation_only: true },
      name: "Custom Manifest Lab",
      has_physical: false,
    };
    const { renderer } = makeMockRenderer();
    const getEnvTarget = vi.fn(
      () => ({ texture: new THREE.Texture() }) as THREE.WebGLRenderTarget,
    );

    const url = await renderLaboratoryPosterSnapshot({
      renderer,
      getEnvTarget,
      context: makePosterContext(
        "inst-custom-poster",
        (operation, args, options) => call(operation, args, options),
      ),
      queryClient,
      connection,
      isActiveConnected: true,
      dark: true,
      signal: new AbortController().signal,
    });

    expect(url).toBe("data:image/webp;base64,crisp1080p");
    expect(call).toHaveBeenCalledWith(
      "simulation.environment",
      {},
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(sceneFixture.fetchVerifiedScenePreview).toHaveBeenCalledTimes(1);
    expect(sceneFixture.fetchVerifiedScenePreview).toHaveBeenCalledWith(
      manifestDigest,
      previewDigest,
      expect.any(AbortSignal),
    );
    expect(sceneFixture.fetchVerifiedDeviceModelGltf).not.toHaveBeenCalled();
    expect(sceneFixture.loadHardwareModelAsset).not.toHaveBeenCalled();
    queryClient.clear();
  });

  it("skips simulation.environment when not actively connected and resolves custom rooms without lab_id when active", async () => {
    const queryClient = new QueryClient();
    const roomManifest = `sha256:${"e".repeat(64)}`;
    const roomPreview = `sha256:${"f".repeat(64)}`;
    const customRoomRef = `custom-room@${roomManifest}`;
    const call = vi.fn<OpenSDLOperationHandler>((method) => {
      if (method === "simulation.environment") {
        return Promise.resolve({
          room: customRoomRef,
          name: "Custom Room",
          revision: 1,
          instruments: [],
        });
      }
      if (method === "simulation.room") {
        return Promise.resolve({
          room_ref: customRoomRef,
          manifest_digest: roomManifest,
          preview_digest: roomPreview,
          layout: studio516Room.layout,
        });
      }
      return Promise.resolve(null);
    });
    sceneFixture.fetchVerifiedScenePreview.mockResolvedValue(
      new Uint8Array([9, 10, 11, 12]).buffer,
    );
    sceneFixture.gltfParse.mockReturnValue({
      scene: new THREE.Group(),
      scenes: [new THREE.Group()],
      parser: { json: { materials: [{}] } },
    });

    const connection: SavedLaboratoryConnection = {
      id: "lab-custom-room",
      adopted: false,
      connection: { mode: "local", simulation_only: true },
      name: "Custom Room Lab",
      has_physical: false,
    };
    const { renderer } = makeMockRenderer();
    const getEnvTarget = vi.fn(
      () => ({ texture: new THREE.Texture() }) as THREE.WebGLRenderTarget,
    );

    const idleUrl = await renderLaboratoryPosterSnapshot({
      renderer,
      getEnvTarget,
      context: makePosterContext(
        "inst-custom-room-idle",
        (operation, args, options) => call(operation, args, options),
      ),
      queryClient,
      connection,
      isActiveConnected: false,
      dark: true,
      signal: new AbortController().signal,
    });
    expect(idleUrl).toBe("data:image/webp;base64,crisp1080p");
    expect(call).not.toHaveBeenCalled();

    const activeUrl = await renderLaboratoryPosterSnapshot({
      renderer,
      getEnvTarget,
      context: makePosterContext(
        "inst-custom-room-active",
        (operation, args, options) => call(operation, args, options),
      ),
      queryClient,
      connection,
      isActiveConnected: true,
      dark: true,
      signal: new AbortController().signal,
    });
    expect(activeUrl).toBe("data:image/webp;base64,crisp1080p");
    expect(call).toHaveBeenCalledWith(
      "simulation.room",
      { room: customRoomRef },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(sceneFixture.fetchVerifiedScenePreview).toHaveBeenCalledWith(
      roomManifest,
      roomPreview,
      expect.any(AbortSignal),
    );
    queryClient.clear();
  });

  it("strips wire simulation status from cached scene and refetches stale cache when expectedSceneRevision advances", async () => {
    const queryClient = new QueryClient();
    const identity = "inst-poster-cache-clean";
    const sceneId = "scene-alpha";
    queryClient.setQueryData<SimulationEnvironmentInspection>(
      simulationEnvironmentQueryKey(identity, sceneId),
      {
        scene: {
          scene_id: sceneId,
          room: studio516Room.ref,
          name: "Stale Scene",
          revision: 1,
          instruments: [],
        },
      },
    );
    const call = vi.fn().mockResolvedValue({
      scene_id: sceneId,
      room: studio516Room.ref,
      name: "Fresh Scene",
      revision: 2,
      instruments: [],
      simulation: {
        state: "running",
        active_scene_id: sceneId,
        running_scene_id: sceneId,
        scene_revision: 2,
        device_count: 0,
        error_message: "",
        last_error: null,
      },
    });
    const connection: SavedLaboratoryConnection = {
      id: "lab-cache-clean",
      adopted: false,
      connection: { mode: "local", simulation_only: true },
      name: "Fresh Lab",
      has_physical: false,
    };
    const { renderer } = makeMockRenderer();
    const getEnvTarget = vi.fn(
      () => ({ texture: new THREE.Texture() }) as THREE.WebGLRenderTarget,
    );

    await renderLaboratoryPosterSnapshot({
      renderer,
      getEnvTarget,
      context: makePosterContext(identity, (operation, args, options) =>
        call(operation, args, options),
      ),
      queryClient,
      connection,
      isActiveConnected: true,
      activeSceneId: sceneId,
      expectedSceneRevision: 2,
      dark: true,
      signal: new AbortController().signal,
    });

    expect(call).toHaveBeenCalledWith(
      "simulation.environment",
      { scene_id: sceneId },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    const cached = queryClient.getQueryData<SimulationEnvironmentInspection>(
      simulationEnvironmentQueryKey(identity, sceneId),
    );
    expect(cached?.scene.revision).toBe(2);
    expect(cached?.scene.name).toBe("Fresh Scene");
    expect("simulation" in (cached?.scene ?? {})).toBe(false);
    queryClient.clear();
  });

  it("honors embedded EXR, baked-ibl lightingMode, cutawayGroups, and cameraPresets.overview in poster renders", async () => {
    const queryClient = new QueryClient();
    const roomManifest = `sha256:${"7".repeat(64)}`;
    const roomPreview = `sha256:${"8".repeat(64)}`;
    const roomRef = `local/lab-516:1.0.0@${roomManifest}`;
    const roomLayout = {
      benches: [
        {
          id: "island",
          center: [0, 0.89, 0] as [number, number, number],
          size: [1.5, 3.0] as [number, number],
          surfaceY: 0.89,
        },
      ],
      floorY: 0.04,
      bounds: {
        min: [-3.7, 0, -3.7] as [number, number, number],
        max: [3.7, 2.84, 3.7] as [number, number, number],
      },
      exposureStops: -1,
      environmentBufferView: 14,
      topology: "enclosed" as const,
      lightingMode: "baked-ibl" as const,
      cutawayGroups: [
        { node: "Cutaway_North", normal: [0, 0, -1] as [number, number, number] },
        { node: "Cutaway_South", normal: [0, 0, 1] as [number, number, number] },
        { node: "Cutaway_Ceiling", normal: [0, 1, 0] as [number, number, number] },
      ],
      cameraPresets: {
        overview: {
          position: [0, 5.2, 7.4] as [number, number, number],
          target: [0, 1.0, 0] as [number, number, number],
          fov: 40,
        },
      },
    };

    const heroPose = computeHeroPosterCameraPose([], roomLayout);
    expect(heroPose.position.toArray()).toEqual([0, 5.2, 7.4]);
    expect(heroPose.target.toArray()).toEqual([0, 1, 0]);
    expect(heroPose.fov).toBe(40);

    const call = vi.fn<OpenSDLOperationHandler>((method) => {
      if (method === "simulation.environment") {
        return Promise.resolve({
          room: roomRef,
          name: "Lab 516",
          revision: 1,
          instruments: [],
        });
      }
      if (method === "simulation.room") {
        return Promise.resolve({
          room_ref: roomRef,
          manifest_digest: roomManifest,
          preview_digest: roomPreview,
          layout: roomLayout,
        });
      }
      return Promise.resolve(null);
    });

    const roomScene = new THREE.Group();
    const northWall = new THREE.Group();
    northWall.name = "Cutaway_North";
    const southWall = new THREE.Group();
    southWall.name = "Cutaway_South";
    const ceiling = new THREE.Group();
    ceiling.name = "Cutaway_Ceiling";
    roomScene.add(northWall, southWall, ceiling);

    sceneFixture.fetchVerifiedScenePreview.mockResolvedValue(
      new Uint8Array([1, 2, 3, 4]).buffer,
    );
    sceneFixture.gltfParse.mockReturnValue({
      scene: roomScene,
      scenes: [roomScene],
      parser: {
        json: { materials: [] },
        getDependency: vi.fn().mockResolvedValue(new ArrayBuffer(32)),
      },
    });
    vi.spyOn(EXRLoader.prototype, "parse").mockReturnValue({
      data: new Uint16Array(16),
      width: 2,
      height: 2,
    } as ReturnType<EXRLoader["parse"]>);
    vi.spyOn(
      THREE.PMREMGenerator.prototype,
      "compileEquirectangularShader",
    ).mockImplementation(() => {});
    const exrTarget = new THREE.WebGLRenderTarget(16, 16);
    const exrTargetDispose = vi.spyOn(exrTarget, "dispose");
    vi.spyOn(
      THREE.PMREMGenerator.prototype,
      "fromEquirectangular",
    ).mockReturnValue(exrTarget);
    vi.spyOn(THREE.PMREMGenerator.prototype, "dispose").mockImplementation(
      () => {},
    );

    const connection: SavedLaboratoryConnection = {
      id: "lab-516-poster",
      adopted: false,
      connection: { mode: "local", simulation_only: true },
      name: "Lab 516",
      has_physical: false,
    };
    const { renderer, render } = makeMockRenderer();
    let renderedExposure = -1;
    let renderedScene: THREE.Scene | null = null;
    let renderedCamera: THREE.PerspectiveCamera | null = null;
    render.mockImplementation(
      (sceneArg: THREE.Scene, cameraArg: THREE.PerspectiveCamera) => {
        renderedExposure = renderer.toneMappingExposure;
        renderedScene = sceneArg;
        renderedCamera = cameraArg;
      },
    );
    const getEnvTarget = vi.fn(
      () => ({ texture: new THREE.Texture() }) as THREE.WebGLRenderTarget,
    );

    const url = await renderLaboratoryPosterSnapshot({
      renderer,
      getEnvTarget,
      context: makePosterContext(
        "inst-lab-516-poster",
        (operation, args, options) => call(operation, args, options),
      ),
      queryClient,
      connection,
      isActiveConnected: true,
      dark: false,
      signal: new AbortController().signal,
    });

    expect(url).toBe("data:image/webp;base64,crisp1080p");
    expect(getEnvTarget).not.toHaveBeenCalled();
    expect(renderedExposure).toBeCloseTo(0.5);
    expect(renderedScene!.environment).toBe(exrTarget.texture);
    expect(
      renderedScene!.children.some(
        (child) =>
          child instanceof THREE.DirectionalLight ||
          child instanceof THREE.HemisphereLight,
      ),
    ).toBe(false);
    expect(sceneFixture.disposeCyclorama).not.toHaveBeenCalled();
    expect(southWall.visible).toBe(false);
    expect(ceiling.visible).toBe(false);
    expect(northWall.visible).toBe(true);
    expect(renderedCamera!.fov).toBe(40);
    expect(renderedCamera!.position.toArray()).toEqual([0, 5.2, 7.4]);
    expect(exrTargetDispose).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });
});
