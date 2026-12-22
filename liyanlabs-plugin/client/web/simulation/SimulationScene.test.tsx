import "../__fixtures__/assetIO";
import {
  act,
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
} from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  AgXToneMapping,
  Box3,
  Color,
  DataTexture,
  Group,
  PMREMGenerator,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as gltfAssetPool from "./gltfAssetPool";
import { SimulationScene } from "./SimulationScene";
import { SimulationAsset } from "./SimulationAsset";
import { HardwareTwinAsset } from "./HardwareTwinAsset";
import { EnvironmentModel } from "./EnvironmentModel";
import { LaboratoryContactShadows } from "./LaboratoryContactShadows";
import { SceneLabel } from "./SceneLabel";
import {
  studio516Room,
  type ResolvedEnvironment,
} from "../../shared/core/environmentAsset";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import { resolveStudioPresetConfig } from "./studio";

const gpu = vi.hoisted(() => ({
  renderer: null as WebGLRenderer | null,
  scene: null as Scene | null,
  camera: null as PerspectiveCamera | null,
  controls: null as {
    addEventListener: (event: string, listener: () => void) => void;
    removeEventListener: (event: string, listener: () => void) => void;
    emit: (event: string) => void;
  } | null,
  frameCallbacks: new Set<() => void>(),
  invalidate: vi.fn(),
  canvasProps: null as Record<string, unknown> | null,
  children: [] as ReactElement[],
  groups: [] as ReactElement<{
    children: React.ReactNode;
    position: number[];
    scale?: number;
  }>[],
}));
vi.mock("@react-three/fiber", () => {
  return {
    extend: () => {},
    useFrame: (callback: () => void) => {
      gpu.frameCallbacks.add(callback);
    },
    useThree: (selector?: (state: Record<string, unknown>) => unknown) => {
      const state = {
        gl: gpu.renderer,
        scene: gpu.scene,
        camera: gpu.camera,
        controls: gpu.controls,
        invalidate: gpu.invalidate,
        size: { width: 1280 },
      };
      return selector ? selector(state) : state;
    },
    Canvas: ({
      children,
      ...canvasProps
    }: {
      children: React.ReactNode;
      [key: string]: unknown;
    }) => {
      gpu.canvasProps = canvasProps;
      gpu.children = Children.toArray(children).filter(
        isValidElement,
      ) as ReactElement[];
      gpu.groups = gpu.children.filter(
        (child) => child.type === "group",
      ) as typeof gpu.groups;
      return (
        <div aria-label="GPU viewport">
          {Children.toArray(children).map((child) => {
            if (!isValidElement(child)) return null;
            if (
              typeof (child.props as { onLost?: unknown }).onLost === "function"
            )
              return child;
            return null;
          })}
        </div>
      );
    },
  };
});

it("places authored instruments at physical anchors and keeps labels off the instruments on narrow scenes", async () => {
  const manifest = "sha256:" + "a".repeat(64);
  const digest = "sha256:" + "b".repeat(64);
  const previewUrl = "https://hub.liyanlabs.com/previews/heater.glb";
  const entities = ["a", "b"].map((id, index) => ({
    id,
    label: id,
    kind: "heater" as const,
    position: [index, 0, 0] as [number, number, number],
    parent: null,
    rotation: [0, 0, 0] as [number, number, number],
    transition: null,
    online: false,
    running: false,
    temperature: 75,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    asset: index === 0 ? { identity: manifest, digest, url: previewUrl } : null,
  }));
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <SimulationScene
          entities={entities}
          selectedId="a"
          onSelect={() => {}}
          available={false}
          view="overview"
          viewRevision={0}
          showGrid={false}
          dark={false}
          reducedMotion
        />,
      ),
    );
    expect(gpu.groups).toHaveLength(2);
    const labels = gpu.groups.flatMap((group) =>
      Children.toArray(group.props.children)
        .filter(isValidElement)
        .filter((child) => child.type === SceneLabel),
    );
    expect(labels).toHaveLength(0);
    for (const [index, group] of gpu.groups.entries()) {
      expect(group.props.position).toEqual(entities[index].position);
      expect(group.props.scale).toBeUndefined();
      const instrument = Children.toArray(group.props.children)
        .filter(isValidElement)
        .find((child) => child.type === SimulationAsset);
      expect(instrument).toBeDefined();
      const assetProps = instrument!.props as ComponentProps<
        typeof SimulationAsset
      >;
      expect(assetProps.onAction).toBeUndefined();
      if (index === 0) {
        expect(assetProps).toMatchObject({
          identity: manifest,
          digest,
          url: previewUrl,
        });
      } else {
        expect(assetProps.url).toBeUndefined();
      }
    }
  } finally {
    await act(async () => root.unmount());
  }
});

beforeEach(() => {
  gpu.renderer = {
    domElement: document.createElement("canvas"),
    toneMapping: AgXToneMapping,
    toneMappingExposure: 1,
    outputColorSpace: SRGBColorSpace,
    capabilities: { getMaxAnisotropy: () => 8 },
    getContext: () => ({ isContextLost: () => true }),
    getRenderTarget: () => null,
    setRenderTarget: vi.fn(),
    getClearColor: (target: Color) => target.set("#000000"),
    getClearAlpha: () => 1,
    setClearColor: vi.fn(),
    clear: vi.fn(),
    render: vi.fn(),
  } as unknown as WebGLRenderer;
  gpu.scene = new Scene();
  gpu.camera = new PerspectiveCamera(38, 16 / 9, 0.1, 100);
  gpu.camera.position.set(5, 4, 6);
  const controlListeners = new Map<string, Set<() => void>>();
  gpu.controls = {
    addEventListener(event: string, listener: () => void) {
      let set = controlListeners.get(event);
      if (!set) {
        set = new Set();
        controlListeners.set(event, set);
      }
      set.add(listener);
    },
    removeEventListener(event: string, listener: () => void) {
      controlListeners.get(event)?.delete(listener);
    },
    emit(event: string) {
      controlListeners.get(event)?.forEach((listener) => listener());
    },
  };
  gpu.frameCallbacks.clear();
  gpu.invalidate = vi.fn();

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    getExtension: () => null,
  } as unknown as WebGL2RenderingContext);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
it("shows recoverable failure before mounting Canvas when WebGL2 is unavailable", async () => {
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(null);
  const container = document.createElement("div"),
    root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <SimulationScene
          entities={[]}
          selectedId={null}
          onSelect={() => {}}
          available
          view="overview"
          viewRevision={0}
          showGrid={false}
          dark={false}
          reducedMotion
        />,
      ),
    );
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "capsule.simulation.sceneUnavailable",
    );
    expect(container.querySelector("canvas")).toBeNull();
    const attempts = context.mock.calls.length;
    await act(async () => container.querySelector("button")?.click());
    expect(context.mock.calls.length).toBeGreaterThan(attempts);
  } finally {
    await act(async () => root.unmount());
    context.mockRestore();
  }
});

it("rebuilds the asset scene after a restored WebGL context", async () => {
  const onError = vi.fn();
  const container = document.createElement("div"),
    root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <SimulationScene
          entities={[]}
          selectedId={null}
          onSelect={() => {}}
          onError={onError}
          available
          view="overview"
          viewRevision={0}
          showGrid={false}
          dark={false}
          reducedMotion
        />,
      ),
    );
    await act(async () =>
      gpu.renderer!.domElement.dispatchEvent(
        new Event("webglcontextlost", { cancelable: true }),
      ),
    );
    expect(container.textContent).toContain("capsule.simulation.sceneLost");
    await act(async () =>
      gpu.renderer!.domElement.dispatchEvent(new Event("webglcontextrestored")),
    );
    expect(container.textContent).not.toContain("capsule.simulation.sceneLost");
    expect(onError).toHaveBeenCalledWith("context-lost");
  } finally {
    await act(async () => root.unmount());
  }
});

it("omits StudioLighting for baked-ibl rooms with ready EXR and dynamically toggles cutaway walls on camera movement", async () => {
  const digest = "sha256:" + "3".repeat(64);
  const roomScene = new Group();
  const northWall = new Group();
  northWall.name = "Cutaway_North";
  const southWall = new Group();
  southWall.name = "Cutaway_South";
  const ceiling = new Group();
  ceiling.name = "Cutaway_Ceiling";
  roomScene.add(northWall, southWall, ceiling);

  const fakeAsset = {
    scene: roomScene,
    scenes: [roomScene],
    parser: {
      json: { materials: [] },
      getDependency: vi.fn().mockResolvedValue(new ArrayBuffer(32)),
    },
  } as unknown as GLTF;
  vi.spyOn(gltfAssetPool, "acquireGltfAsset").mockImplementation((options) => {
    options.ready(fakeAsset);
    return vi.fn();
  });
  vi.spyOn(EXRLoader.prototype, "parse").mockReturnValue({
    data: new Uint16Array(16),
    width: 2,
    height: 2,
  } as ReturnType<EXRLoader["parse"]>);
  vi.spyOn(
    PMREMGenerator.prototype,
    "compileEquirectangularShader",
  ).mockImplementation(() => {});
  vi.spyOn(PMREMGenerator.prototype, "fromEquirectangular").mockReturnValue(
    new WebGLRenderTarget(16, 16),
  );
  vi.spyOn(PMREMGenerator.prototype, "dispose").mockImplementation(() => {});

  const enclosedRoom: ResolvedEnvironment = {
    ref: `local/lab-516:1.0.0@${digest}`,
    digest,
    layout: {
      benches: [
        {
          id: "island",
          center: [0, 0.89, 0],
          size: [1.5, 3.0],
          surfaceY: 0.89,
        },
      ],
      floorY: 0.04,
      bounds: { min: [-3.7, 0, -3.7], max: [3.7, 2.84, 3.7] },
      exposureStops: -1,
      environmentBufferView: 12,
      topology: "enclosed",
      lightingMode: "baked-ibl",
      cutawayGroups: [
        { node: "Cutaway_North", normal: [0, 0, -1] },
        { node: "Cutaway_South", normal: [0, 0, 1] },
        { node: "Cutaway_Ceiling", normal: [0, 1, 0] },
      ],
    },
  };

  gpu.camera!.position.set(0, 5.5, 7.0);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <EnvironmentModel
          room={enclosedRoom}
          preset="cycles"
          quality="high"
          contactBakeKey="k2"
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[name="studio_lighting_rig"]')).toBeNull();
    expect(southWall.visible).toBe(false);
    expect(ceiling.visible).toBe(false);
    expect(northWall.visible).toBe(true);

    gpu.invalidate.mockClear();
    gpu.camera!.position.set(0, 1.4, -7.0);
    gpu.controls!.emit("change");

    expect(southWall.visible).toBe(true);
    expect(ceiling.visible).toBe(true);
    expect(northWall.visible).toBe(false);
    expect(gpu.invalidate).toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
  expect(northWall.visible).toBe(true);
  expect(southWall.visible).toBe(true);
  expect(ceiling.visible).toBe(true);
});

it("falls back to StudioLighting and StudioEnvironment when a baked-ibl room EXR fails", async () => {
  const digest = "sha256:" + "4".repeat(64);
  const roomScene = new Group();
  const fakeAsset = {
    scene: roomScene,
    scenes: [roomScene],
    parser: {
      json: { materials: [] },
      getDependency: vi.fn().mockRejectedValue(new Error("Corrupt EXR")),
    },
  } as unknown as GLTF;
  vi.spyOn(gltfAssetPool, "acquireGltfAsset").mockImplementation((options) => {
    options.ready(fakeAsset);
    return vi.fn();
  });
  const fallbackTarget = new WebGLRenderTarget(16, 16);
  vi.spyOn(PMREMGenerator.prototype, "fromScene").mockReturnValue(
    fallbackTarget,
  );
  vi.spyOn(PMREMGenerator.prototype, "dispose").mockImplementation(() => {});

  const brokenBakedRoom: ResolvedEnvironment = {
    ref: `local/broken-baked:1.0.0@${digest}`,
    digest,
    layout: {
      benches: [],
      floorY: 0,
      bounds: { min: [-3, 0, -3], max: [3, 2.8, 3] },
      exposureStops: 0,
      environmentBufferView: 5,
      topology: "enclosed",
      lightingMode: "baked-ibl",
    },
  };

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <EnvironmentModel
          room={brokenBakedRoom}
          preset="cycles"
          quality="performance"
          contactBakeKey="k3"
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    await vi.waitFor(() => {
      expect(
        container.querySelector('[name="studio_lighting_rig"]'),
      ).not.toBeNull();
    });
    expect(gpu.scene!.environment).toBe(fallbackTarget.texture);
  } finally {
    await act(async () => root.unmount());
  }
});

it("wires studio preset, quality, AgX tone mapping, live twins, and stable contactBakeKey", async () => {
  const liveTwin: LiveTwinSceneEntity = {
    id: "twin:elite-es66",
    label: "Elite ES66",
    kind: "generic",
    position: [1.65, 0.874, -0.34],
    rotation: [0, 0, 0],
    parent: null,
    online: true,
    running: false,
    temperature: null,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    transition: null,
    asset: null,
    source: "live-twin",
    hardwareModelId: "elite-es66-robot",
    liveDeviceIds: ["twin:elite-es66"],
    deviceType: "elite_robot",
    telemetry: { online: true, running: false, statusText: "Idle" },
  };
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <SimulationScene
          entities={[]}
          liveTwins={[liveTwin]}
          selectedId={liveTwin.id}
          onSelect={() => {}}
          available
          view="workbench"
          viewRevision={0}
          showGrid
          dark
          reducedMotion
          studioPreset="dark_showcase"
          renderQuality="balanced"
          showCameraFrustums
        />,
      ),
    );
    expect(
      (gpu.canvasProps?.gl as { toneMapping?: unknown })?.toneMapping,
    ).toBe(AgXToneMapping);
    const bgColor = gpu.children.find((child) => child.type === "color");
    expect((bgColor?.props as { args?: string[] })?.args).toEqual([
      resolveStudioPresetConfig("dark_showcase", true).backdrop.background,
    ]);
    const envModel = gpu.children.find(
      (child) => child.type === EnvironmentModel,
    );
    const envProps = envModel?.props as ComponentProps<typeof EnvironmentModel>;
    expect(envProps.room.ref).toBe(studio516Room.ref);
    expect(envProps.preset).toBe("dark_showcase");
    expect(envProps.quality).toBe("balanced");
    expect(envProps.dark).toBe(true);
    const initialBakeKey = envProps.contactBakeKey;

    const contactShadows = gpu.children.find(
      (child) => child.type === LaboratoryContactShadows,
    );
    expect(
      (contactShadows?.props as ComponentProps<typeof LaboratoryContactShadows>)
        .quality,
    ).toBe("balanced");

    const firstGridHelper = gpu.children.find(
      (child) => child.type === "gridHelper",
    );
    const firstGridUserData = (
      firstGridHelper?.props as { userData?: Record<string, unknown> }
    )?.userData;
    expect(firstGridUserData).toEqual({ excludeFromContactShadows: true });
    expect(Object.isFrozen(firstGridUserData)).toBe(true);

    expect(gpu.groups).toHaveLength(1);
    const twinChild = Children.toArray(gpu.groups[0].props.children)
      .filter(isValidElement)
      .find((child) => child.type === HardwareTwinAsset);
    expect(twinChild).toBeDefined();
    const twinProps = twinChild!.props as ComponentProps<
      typeof HardwareTwinAsset
    >;
    expect(twinProps.selected).toBe(true);
    expect(twinProps.showFrustum).toBe(true);
    expect(typeof twinProps.onLoaded).toBe("function");

    await act(async () => {
      twinProps.onLoaded?.();
    });
    const afterLoadedEnv = gpu.children.find(
      (child) => child.type === EnvironmentModel,
    )?.props as ComponentProps<typeof EnvironmentModel>;
    expect(afterLoadedEnv.contactBakeKey).not.toBe(initialBakeKey);
    const loadedBakeKey = afterLoadedEnv.contactBakeKey;
    const secondGridHelper = gpu.children.find(
      (child) => child.type === "gridHelper",
    );
    expect(
      (secondGridHelper?.props as { userData?: Record<string, unknown> })
        ?.userData,
    ).toBe(firstGridUserData);

    await act(async () =>
      root.render(
        <SimulationScene
          entities={[]}
          liveTwins={[
            {
              ...liveTwin,
              telemetry: { online: true, running: true, statusText: "Moving" },
            },
          ]}
          selectedId={liveTwin.id}
          onSelect={() => {}}
          available
          view="workbench"
          viewRevision={0}
          showGrid
          dark
          reducedMotion
          studioPreset="dark_showcase"
          renderQuality="balanced"
          showCameraFrustums
        />,
      ),
    );
    const afterTelemetryEnv = gpu.children.find(
      (child) => child.type === EnvironmentModel,
    )?.props as ComponentProps<typeof EnvironmentModel>;
    expect(afterTelemetryEnv.contactBakeKey).toBe(loadedBakeKey);

    await act(async () =>
      root.render(
        <SimulationScene
          entities={[]}
          liveTwins={[
            {
              ...liveTwin,
              position: [1.85, 0.874, -0.34],
            },
          ]}
          selectedId={liveTwin.id}
          onSelect={() => {}}
          available
          view="workbench"
          viewRevision={0}
          showGrid={false}
          dark
          reducedMotion
          studioPreset="dark_showcase"
          renderQuality="balanced"
          showCameraFrustums
        />,
      ),
    );
    const afterMoveEnv = gpu.children.find(
      (child) => child.type === EnvironmentModel,
    )?.props as ComponentProps<typeof EnvironmentModel>;
    expect(afterMoveEnv.contactBakeKey).not.toBe(loadedBakeKey);
  } finally {
    await act(async () => root.unmount());
  }
});

it("mounts HardwareTwinAsset with onLoaded, excludes frustum from instrumentBounds, and cleans up on unmount", async () => {
  const cameraTwin: LiveTwinSceneEntity = {
    id: "twin:ptz-1",
    label: "PTZ Camera",
    kind: "generic",
    position: [-1.65, 0.86, -1.16],
    rotation: [0, 0, 0],
    parent: null,
    online: true,
    running: false,
    temperature: null,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    transition: null,
    asset: null,
    source: "live-twin",
    hardwareModelId: "onvif-ptz-camera",
    liveDeviceIds: ["twin:ptz-1"],
    deviceType: "onvif_ptz",
    telemetry: {
      online: true,
      running: false,
      statusText: "Idle",
      panDeg: 15,
      tiltDeg: -10,
    },
  };
  const onLoaded = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <HardwareTwinAsset
          entity={cameraTwin}
          selected
          showFrustum
          onLoaded={onLoaded}
        />,
      ),
    );
    expect(onLoaded).toHaveBeenCalledTimes(1);
    const boundsSet = gpu.scene!.userData.instrumentBounds as Set<Box3>;
    expect(boundsSet).toBeDefined();
    expect(boundsSet.size).toBe(1);
    const [measuredBox] = Array.from(boundsSet);
    const measuredSize = measuredBox.getSize(new Vector3());
    expect(measuredSize.z).toBeLessThan(0.6);
    expect(gpu.invalidate).toHaveBeenCalled();

    await act(async () => root.unmount());
    expect(boundsSet.size).toBe(0);
  } finally {
    container.remove();
  }
});

it("prefilters embedded EXR through PMREM without throwaway StudioEnvironment and recovers on webglcontextrestored", async () => {
  const digest = "sha256:" + "1".repeat(64);
  let resolveExrBytes!: (buffer: ArrayBuffer) => void;
  const exrBytesPromise = new Promise<ArrayBuffer>((resolve) => {
    resolveExrBytes = resolve;
  });
  const roomScene = new Group();
  const releaseSpy = vi.fn();
  const fakeAsset = {
    scene: roomScene,
    scenes: [roomScene],
    parser: {
      json: { materials: [] },
      getDependency: vi.fn().mockReturnValue(exrBytesPromise),
    },
  } as unknown as GLTF;
  vi.spyOn(gltfAssetPool, "acquireGltfAsset").mockImplementation((options) => {
    options.prepare?.(fakeAsset);
    options.ready(fakeAsset);
    return releaseSpy;
  });
  vi.spyOn(EXRLoader.prototype, "parse").mockReturnValue({
    data: new Uint16Array(16),
    width: 2,
    height: 2,
  } as ReturnType<EXRLoader["parse"]>);

  const compileSpy = vi
    .spyOn(PMREMGenerator.prototype, "compileEquirectangularShader")
    .mockImplementation(() => {});
  const fromSceneSpy = vi
    .spyOn(PMREMGenerator.prototype, "fromScene")
    .mockImplementation(() => new WebGLRenderTarget(16, 16));
  const createdTargets: WebGLRenderTarget[] = [];
  const sourceDisposeSpy = vi.spyOn(DataTexture.prototype, "dispose");
  const generatorDisposeSpy = vi.spyOn(PMREMGenerator.prototype, "dispose");
  const fromEquirectSpy = vi
    .spyOn(PMREMGenerator.prototype, "fromEquirectangular")
    .mockImplementation(() => {
      const target = new WebGLRenderTarget(16, 16);
      createdTargets.push(target);
      return target;
    });

  const customExrRoom: ResolvedEnvironment = {
    ref: `custom/exr-room:1.0.0@${digest}`,
    digest,
    layout: {
      benches: [
        {
          id: "main",
          center: [0, 0.8, 0],
          size: [1.6, 0.9],
          surfaceY: 0.8,
        },
      ],
      floorY: 0,
      bounds: { min: [-2, 0, -2], max: [2, 2.5, 2] },
      exposureStops: -1,
      environmentBufferView: 7,
    },
  };

  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(
      <EnvironmentModel
        room={customExrRoom}
        preset="cycles"
        quality="balanced"
        contactBakeKey="k0"
      />,
    );
  });

  expect(fromSceneSpy).not.toHaveBeenCalled();
  expect(gpu.scene!.environment).toBeNull();

  await act(async () => {
    resolveExrBytes(new ArrayBuffer(32));
    await exrBytesPromise;
  });

  expect(fromSceneSpy).not.toHaveBeenCalled();
  expect(compileSpy).toHaveBeenCalledTimes(1);
  expect(fromEquirectSpy).toHaveBeenCalledTimes(1);
  expect(sourceDisposeSpy).toHaveBeenCalledTimes(1);
  expect(generatorDisposeSpy).toHaveBeenCalledTimes(1);
  expect(createdTargets).toHaveLength(1);
  expect(gpu.scene!.environment).toBe(createdTargets[0].texture);
  expect(gpu.scene!.environment).not.toBeInstanceOf(DataTexture);
  expect(gpu.renderer!.toneMappingExposure).toBeCloseTo(0.5);

  const firstTargetDispose = vi.spyOn(createdTargets[0], "dispose");
  await act(async () => {
    gpu.renderer!.domElement.dispatchEvent(new Event("webglcontextrestored"));
  });

  expect(createdTargets).toHaveLength(2);
  expect(firstTargetDispose).toHaveBeenCalledTimes(1);
  expect(gpu.scene!.environment).toBe(createdTargets[1].texture);

  const secondTargetDispose = vi.spyOn(createdTargets[1], "dispose");
  await act(async () => root.unmount());

  expect(secondTargetDispose).toHaveBeenCalledTimes(1);
  expect(releaseSpy).toHaveBeenCalledTimes(1);
  expect(gpu.scene!.environment).toBeNull();
});

it("falls back to StudioEnvironment when embedded EXR dependency fails", async () => {
  const digest = "sha256:" + "2".repeat(64);
  const roomScene = new Group();
  const fakeAsset = {
    scene: roomScene,
    scenes: [roomScene],
    parser: {
      json: { materials: [] },
      getDependency: vi
        .fn()
        .mockRejectedValue(new Error("Missing EXR bufferView")),
    },
  } as unknown as GLTF;
  vi.spyOn(gltfAssetPool, "acquireGltfAsset").mockImplementation((options) => {
    options.ready(fakeAsset);
    return vi.fn();
  });
  const fallbackTarget = new WebGLRenderTarget(16, 16);
  const fromSceneSpy = vi
    .spyOn(PMREMGenerator.prototype, "fromScene")
    .mockReturnValue(fallbackTarget);
  vi.spyOn(PMREMGenerator.prototype, "dispose").mockImplementation(() => {});

  const brokenExrRoom: ResolvedEnvironment = {
    ref: `custom/broken-exr-room:1.0.0@${digest}`,
    digest,
    layout: {
      benches: [],
      floorY: 0,
      bounds: { min: [-2, 0, -2], max: [2, 2.5, 2] },
      exposureStops: 0,
      environmentBufferView: 3,
    },
  };

  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => {
      root.render(
        <EnvironmentModel
          room={brokenExrRoom}
          preset="cycles"
          quality="performance"
          contactBakeKey="k1"
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    await vi.waitFor(() => {
      expect(fromSceneSpy).toHaveBeenCalledTimes(1);
    });
    expect(gpu.scene!.environment).toBe(fallbackTarget.texture);
  } finally {
    await act(async () => root.unmount());
  }
});
