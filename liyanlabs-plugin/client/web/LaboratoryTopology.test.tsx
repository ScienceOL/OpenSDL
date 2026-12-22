// @vitest-environment jsdom
import { act, StrictMode, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OsdlWorkerStatus } from "../shared/contract";
import { setDocumentVisibilityState } from "../shared/core/documentVisibility.testHelper";
import type { LaboratoryEntry } from "../shared/core/laboratoryDevices";
import { ViewActiveProvider } from "../shared/core/viewActive";
import type {
  DeviceThumbnailRequest,
  UseDeviceModelThumbnailsOptions,
} from "./deviceModelThumbnails";
import {
  LaboratoryTopology,
  LaboratoryTopologyLegend,
} from "./LaboratoryTopology";
import {
  TOPOLOGY_HUB_NODE_ID,
  entryNodeId,
  workerNodeId,
  type TopologyViewPreset,
} from "./laboratoryTopologyLayout";
import type {
  TopologySceneCallbacks,
  TopologySceneController,
  TopologySceneSyncState,
  TopologyViewportSize,
} from "./topology/topologySceneController";
import { installMockIntersectionObserver } from "./viewportVisibility.testHelper";

const MOCK_EMPTY_THUMBNAILS: ReadonlyMap<string, string> = new Map();
let mockReducedMotion = false;
let mockThumbnailByName = new Map<string, string>();
let mockColdThumbnailByName = new Map<string, string>();
let mockThumbnailByAssetPath = new Map<string, string>();
let mockColdThumbnailByAssetPath = new Map<string, string>();
let capturedThumbnailOptions: Array<
  UseDeviceModelThumbnailsOptions | undefined
> = [];
let mockWebglAvailable = true;
let latestCallbacks: TopologySceneCallbacks | null = null;
let latestSyncState: TopologySceneSyncState | null = null;
let mockController: TopologySceneController | null = null;
const createdControllers: TopologySceneController[] = [];

function createMockController(): TopologySceneController {
  return {
    sync: vi.fn((state: TopologySceneSyncState) => {
      latestSyncState = state;
    }),
    resize: vi.fn(),
    setViewPreset: vi.fn(),
    zoomBy: vi.fn(),
    fitView: vi.fn(),
    dispose: vi.fn(),
  };
}

const mountTopologySceneMock = vi.fn(
  (
    _container: HTMLElement,
    initialState: TopologySceneSyncState,
    callbacks: TopologySceneCallbacks,
    _initialViewPreset?: TopologyViewPreset,
    _initialSize?: TopologyViewportSize,
  ) => {
    if (!mockWebglAvailable) return null;
    latestSyncState = initialState;
    latestCallbacks = callbacks;
    const controller = createMockController();
    mockController = controller;
    createdControllers.push(controller);
    return controller;
  },
);

vi.mock("./topology/topologySceneController", () => ({
  mountTopologyScene: (
    container: HTMLElement,
    initialState: TopologySceneSyncState,
    callbacks: TopologySceneCallbacks,
    initialViewPreset?: TopologyViewPreset,
    initialSize?: TopologyViewportSize,
  ) =>
    mountTopologySceneMock(
      container,
      initialState,
      callbacks,
      initialViewPreset,
      initialSize,
    ),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; count?: number }) => {
      if (typeof options?.defaultValue === "string") {
        return options.defaultValue;
      }
      const leaf = key.split(".").at(-1) ?? key;
      return options?.count !== undefined ? `${leaf}:${options.count}` : leaf;
    },
    i18n: { resolvedLanguage: "en" },
  }),
}));

vi.mock("motion/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("motion/react")>();
  return {
    ...actual,
    useReducedMotion: () => mockReducedMotion,
  };
});

const useDeviceModelThumbnailsMock = vi.fn(
  (
    requests: readonly DeviceThumbnailRequest[],
    options?: UseDeviceModelThumbnailsOptions,
  ): ReadonlyMap<string, string> => {
    capturedThumbnailOptions.push(options);
    if (options?.retainCache === false) return MOCK_EMPTY_THUMBNAILS;
    const fetchEnabled = options?.fetchEnabled ?? true;
    const map = new Map<string, string>();
    for (const request of requests) {
      const url =
        request.assetPath !== undefined
          ? (mockThumbnailByAssetPath.get(request.assetPath) ??
            (fetchEnabled
              ? mockColdThumbnailByAssetPath.get(request.assetPath)
              : undefined))
          : (mockThumbnailByName.get(request.model.name) ??
            (fetchEnabled
              ? mockColdThumbnailByName.get(request.model.name)
              : undefined));
      if (url) map.set(request.id, url);
    }
    return map.size === 0 ? MOCK_EMPTY_THUMBNAILS : map;
  },
);

vi.mock("./deviceModelThumbnails", () => ({
  useDeviceModelThumbnails: (
    requests: readonly DeviceThumbnailRequest[],
    options?: UseDeviceModelThumbnailsOptions,
  ) => useDeviceModelThumbnailsMock(requests, options),
}));

const SAMPLE_WORKERS: readonly OsdlWorkerStatus[] = [
  {
    id: "gamma",
    available: true,
    os: "ubuntu",
    cpu_percent: 32,
    memory_used_bytes: 4 * 2 ** 30,
    memory_total_bytes: 8 * 2 ** 30,
  },
  {
    id: "lab-ctl",
    available: false,
    os: "windows",
  },
];

const SAMPLE_ENTRIES: readonly LaboratoryEntry[] = [
  {
    id: "gamma:robot-arm",
    device: {
      device_id: "gamma:robot-arm",
      device_type: "elite.es66",
      description: "Elite ES66",
      online: true,
      actions: [],
      last_status: {
        device_id: "gamma:robot-arm",
        timestamp: 1,
        properties: {
          model_asset: {
            namespace: "opensdl",
            name: "elite-es66-robot",
            version: "1.0.0",
            format: "glb",
          },
        },
      },
    },
  },
  {
    id: "lab-ctl:qpcr",
    device: {
      device_id: "lab-ctl:qpcr",
      device_type: "jialeme.qpcr",
      description: "qPCR",
      online: false,
      actions: [],
      last_status: null,
    },
  },
  {
    id: "cam131",
    camera: { id: "cam131", description: "Bench Camera" },
  },
];

function installControllableResizeObserver() {
  const original = globalThis.ResizeObserver;
  const callbacks = new Set<ResizeObserverCallback>();

  class ControllableResizeObserver {
    private readonly callback: ResizeObserverCallback;

    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
      callbacks.add(callback);
    }

    observe() {}
    unobserve() {}
    disconnect() {
      callbacks.delete(this.callback);
    }
  }

  globalThis.ResizeObserver =
    ControllableResizeObserver as unknown as typeof ResizeObserver;

  return {
    async emitSize(width: number, height: number) {
      const entry = {
        contentRect: { width, height },
      } as ResizeObserverEntry;
      await act(async () => {
        for (const callback of callbacks) {
          callback([entry], {} as ResizeObserver);
        }
      });
    },
    restore() {
      globalThis.ResizeObserver = original;
    },
  };
}

function sampleTopology(onSelect: (id: string) => void = vi.fn()) {
  return (
    <LaboratoryTopology
      laboratoryName="Lab 516"
      entries={SAMPLE_ENTRIES}
      workers={SAMPLE_WORKERS}
      onSelect={onSelect}
    />
  );
}

function clickButton(root: ParentNode, selector: string) {
  root.querySelector<HTMLButtonElement>(selector)!.click();
}

async function mount(
  element: ReactElement,
  run: (
    container: HTMLDivElement,
    rerender: (next: ReactElement) => Promise<void>,
  ) => Promise<void> | void,
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(element);
    });
    await run(container, async (next) => {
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

describe("LaboratoryTopology", () => {
  beforeEach(() => {
    mockReducedMotion = false;
    mockWebglAvailable = true;
    mockThumbnailByName = new Map([
      ["elite-es66-robot", "data:image/png;base64,robot-thumb"],
    ]);
    mockColdThumbnailByName = new Map();
    mockThumbnailByAssetPath = new Map([
      ["models/worker-host-ubuntu.png", "blob:worker-ubuntu"],
    ]);
    mockColdThumbnailByAssetPath = new Map();
    capturedThumbnailOptions = [];
    latestCallbacks = null;
    latestSyncState = null;
    mockController = null;
    createdControllers.length = 0;
    vi.clearAllMocks();
  });

  afterEach(() => {
    mockReducedMotion = false;
    mockWebglAvailable = true;
    setDocumentVisibilityState("visible");
  });

  it("mounts the 3D radar scene, syncs model thumbnails, handles hover cards and entry selection, and disposes cleanly", async () => {
    const onSelect = vi.fn();
    await mount(sampleTopology(onSelect), async (container) => {
      const root = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-topology"]',
      )!;
      expect(root.dataset.topologyView).toBe("oblique");
      expect(root.dataset.laboratoryKind).toBe("physical");
      expect(mountTopologySceneMock).toHaveBeenCalledTimes(1);
      expect(mountTopologySceneMock.mock.calls[0]?.[3]).toBe("oblique");
      expect(latestSyncState?.layout.nodes).toHaveLength(6);
      expect(latestSyncState?.hubStatusSummary).toContain("2/3");
      expect(latestSyncState?.clickableEntries).toBe(true);
      expect(
        latestSyncState?.thumbnails.get(entryNodeId("gamma:robot-arm")),
      ).toBe("data:image/png;base64,robot-thumb");
      expect(latestSyncState?.thumbnails.get(workerNodeId("gamma"))).toBe(
        "blob:worker-ubuntu",
      );
      expect(useDeviceModelThumbnailsMock).toHaveBeenCalledTimes(2);
      expect(useDeviceModelThumbnailsMock.mock.calls.at(-1)?.[0]).toEqual([
        {
          id: TOPOLOGY_HUB_NODE_ID,
          assetPath: "models/control-plane-server.png",
        },
        {
          id: workerNodeId("gamma"),
          assetPath: "models/worker-host-ubuntu.png",
        },
        {
          id: entryNodeId("gamma:robot-arm"),
          model: {
            namespace: "opensdl",
            name: "elite-es66-robot",
            version: "1.0.0",
            format: "glb",
          },
        },
        {
          id: workerNodeId("lab-ctl"),
          assetPath: "models/worker-host-windows.png",
        },
      ]);

      await act(async () => {
        latestCallbacks?.onHoverNode?.(TOPOLOGY_HUB_NODE_ID);
      });
      const hubHoverCard = root.querySelector<HTMLElement>(
        '[data-slot="topology-hover-card"]',
      )!;
      expect(hubHoverCard).not.toBeNull();
      expect(hubHoverCard.textContent).toContain("Lab 516");
      expect(hubHoverCard.textContent).toContain("2 nodes");

      await act(async () => {
        latestCallbacks?.onHoverNode?.(workerNodeId("gamma"));
      });
      const hoverCard = root.querySelector<HTMLElement>(
        '[data-slot="topology-hover-card"]',
      )!;
      expect(hoverCard).not.toBeNull();
      expect(hoverCard.textContent).toContain("gamma");
      expect(
        hoverCard.querySelector('[data-worker-os-icon="ubuntu"]'),
      ).not.toBeNull();

      await act(async () => {
        latestCallbacks?.onHoverNode?.(entryNodeId("gamma:robot-arm"));
      });
      expect(hoverCard.textContent).toContain("Elite ES66");

      await act(async () => {
        latestCallbacks?.onHoverNode?.(null);
      });
      expect(
        root.querySelector('[data-slot="topology-hover-card"]'),
      ).toBeNull();

      await act(async () => {
        latestCallbacks?.onSelectEntry?.("gamma:robot-arm");
      });
      expect(onSelect).toHaveBeenCalledWith("gamma:robot-arm");
    });
    expect(mockController?.dispose).toHaveBeenCalledTimes(1);
  });

  it("switches between 3D Radar and Top views and wires zoom and fit controls", async () => {
    await mount(sampleTopology(), async (container) => {
      const root = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-topology"]',
      )!;
      const obliqueButton = root.querySelector<HTMLButtonElement>(
        '[data-topology-view-option="oblique"]',
      )!;
      const topButton = root.querySelector<HTMLButtonElement>(
        '[data-topology-view-option="top"]',
      )!;
      expect(obliqueButton.getAttribute("aria-pressed")).toBe("true");
      expect(topButton.getAttribute("aria-pressed")).toBe("false");

      await act(async () => {
        topButton.click();
      });
      expect(root.dataset.topologyView).toBe("top");
      expect(mockController?.setViewPreset).toHaveBeenCalledWith("top", true);

      await act(async () => {
        clickButton(root, '[data-topology-action="zoom-in"]');
        clickButton(root, '[data-topology-action="zoom-out"]');
        clickButton(root, '[data-topology-action="fit-view"]');
      });
      expect(mockController?.zoomBy).toHaveBeenNthCalledWith(1, 0.78, true);
      expect(mockController?.zoomBy).toHaveBeenNthCalledWith(2, 1.28, true);
      expect(mockController?.fitView).toHaveBeenCalledWith(true);
    });
  });

  it("pauses animations when offscreen, when document is hidden, or under reduced motion", async () => {
    const observer = installMockIntersectionObserver();
    try {
      await mount(
        <ViewActiveProvider visible active>
          {sampleTopology()}
        </ViewActiveProvider>,
        async (container) => {
          const root = container.querySelector<HTMLElement>(
            '[data-slot="laboratory-topology"]',
          )!;
          await act(() => observer.emit(false, 640, 360, root));
          expect(root.dataset.animationsActive).toBe("false");
          expect(latestSyncState?.animationActive).toBe(false);

          await act(() => observer.emit(true, 640, 360, root));
          expect(root.dataset.animationsActive).toBe("true");
          expect(latestSyncState?.animationActive).toBe(true);

          await act(async () => {
            setDocumentVisibilityState("hidden");
          });
          expect(root.dataset.animationsActive).toBe("false");
          expect(latestSyncState?.animationActive).toBe(false);
        },
      );

      setDocumentVisibilityState("visible");
      mockReducedMotion = true;
      await mount(
        <ViewActiveProvider visible active>
          {sampleTopology()}
        </ViewActiveProvider>,
        async (container) => {
          const root = container.querySelector<HTMLElement>(
            '[data-slot="laboratory-topology"]',
          )!;
          await act(() => observer.emit(true, 640, 360, root));
          expect(root.dataset.animationsActive).toBe("false");
          expect(latestSyncState?.animationActive).toBe(false);

          await act(async () => {
            clickButton(root, '[data-topology-view-option="top"]');
            clickButton(root, '[data-topology-action="zoom-in"]');
            clickButton(root, '[data-topology-action="zoom-out"]');
            clickButton(root, '[data-topology-action="fit-view"]');
          });
          expect(mockController?.setViewPreset).toHaveBeenCalledWith(
            "top",
            false,
          );
          expect(mockController?.zoomBy).toHaveBeenNthCalledWith(
            1,
            0.78,
            false,
          );
          expect(mockController?.zoomBy).toHaveBeenNthCalledWith(
            2,
            1.28,
            false,
          );
          expect(mockController?.fitView).toHaveBeenCalledWith(false);
        },
      );
    } finally {
      observer.restore();
    }
  });

  it("forwards viewport resizes cleanly without redundant state syncs", async () => {
    const resizeObserver = installControllableResizeObserver();
    try {
      await mount(sampleTopology(), async () => {
        const syncCallsBeforeResize = vi.mocked(mockController!.sync).mock.calls
          .length;
        await resizeObserver.emitSize(540, 320);
        expect(mockController?.resize).toHaveBeenCalledWith(540, 320);

        await resizeObserver.emitSize(880, 440);
        expect(mockController?.resize).toHaveBeenCalledWith(880, 440);
        expect(vi.mocked(mockController!.sync).mock.calls.length).toBe(
          syncCallsBeforeResize,
        );
      });
    } finally {
      resizeObserver.restore();
    }
  });

  it("measures initial stage dimensions before mounting WebGL without an extra mount resize", async () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 500,
        bottom: 320,
        width: 500,
        height: 320,
        toJSON: () => ({}),
      } as DOMRect);
    try {
      await mount(sampleTopology(), async () => {
        expect(mountTopologySceneMock).toHaveBeenCalledTimes(1);
        const initialSizeArg = mountTopologySceneMock.mock.calls[0]?.[4];
        expect(initialSizeArg).toEqual({ width: 500, height: 320 });
        expect(mockController?.resize).not.toHaveBeenCalled();
      });
    } finally {
      rectSpy.mockRestore();
    }
  });

  it("clears stale hover state when a hovered device is removed and later returns", async () => {
    const withoutRobot = SAMPLE_ENTRIES.filter(
      (entry) => entry.id !== "gamma:robot-arm",
    );
    await mount(sampleTopology(), async (container, rerender) => {
      await act(async () => {
        latestCallbacks?.onHoverNode?.(entryNodeId("gamma:robot-arm"));
      });
      expect(
        container.querySelector('[data-slot="topology-hover-card"]'),
      ).not.toBeNull();
      expect(latestSyncState?.hoveredNodeId).toBe(
        entryNodeId("gamma:robot-arm"),
      );

      await rerender(
        <LaboratoryTopology
          laboratoryName="Lab 516"
          entries={withoutRobot}
          workers={SAMPLE_WORKERS}
          onSelect={vi.fn()}
        />,
      );
      expect(
        container.querySelector('[data-slot="topology-hover-card"]'),
      ).toBeNull();
      expect(latestSyncState?.hoveredNodeId).toBeNull();

      await rerender(sampleTopology());
      expect(
        container.querySelector('[data-slot="topology-hover-card"]'),
      ).toBeNull();
      expect(latestSyncState?.hoveredNodeId).toBeNull();
    });
  });

  it("follows the host html.dark class rather than OS dark matchMedia when in light mode", async () => {
    const hadDarkClass = document.documentElement.classList.contains("dark");
    const originalMatchMedia = window.matchMedia;
    document.documentElement.classList.remove("dark");
    window.matchMedia = vi.fn(
      () =>
        ({
          matches: true,
          media: "(prefers-color-scheme: dark)",
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    try {
      await mount(sampleTopology(), async () => {
        expect(latestSyncState?.dark).toBe(false);
        await act(async () => {
          document.documentElement.classList.add("dark");
          await Promise.resolve();
        });
        expect(latestSyncState?.dark).toBe(true);
        await act(async () => {
          document.documentElement.classList.remove("dark");
          await Promise.resolve();
        });
        expect(latestSyncState?.dark).toBe(false);
      });
    } finally {
      window.matchMedia = originalMatchMedia;
      document.documentElement.classList.toggle("dark", hadDarkClass);
    }
  });

  it("renders a clickable accessible fallback list when WebGL initialization is unavailable", async () => {
    mockWebglAvailable = false;
    const onSelect = vi.fn();
    await mount(sampleTopology(onSelect), async (container) => {
      const fallback = container.querySelector<HTMLElement>(
        '[data-slot="topology-webgl-fallback"]',
      )!;
      expect(fallback).not.toBeNull();
      expect(
        container.querySelector('[data-topology-action="fit-view"]'),
      ).toBeNull();
      expect(
        fallback.querySelector('[data-worker-os-icon="windows"]'),
      ).not.toBeNull();
      const robotButton = fallback.querySelector<HTMLButtonElement>(
        '[data-topology-node="gamma:robot-arm"]',
      )!;
      await act(async () => {
        robotButton.click();
      });
      expect(onSelect).toHaveBeenCalledWith("gamma:robot-arm");
      expect(
        useDeviceModelThumbnailsMock.mock.calls.some(
          ([, options]) => options?.fetchEnabled === true,
        ),
      ).toBe(false);
      const lastCall = useDeviceModelThumbnailsMock.mock.calls.at(-1);
      expect(lastCall?.[1]).toEqual({
        fetchEnabled: false,
        retainCache: false,
      });
    });
  });

  it("hides the fallback empty hint when compute nodes exist without registered devices", async () => {
    mockWebglAvailable = false;
    await mount(
      <LaboratoryTopology
        laboratoryName="Workers Only Lab"
        entries={[]}
        workers={SAMPLE_WORKERS}
      />,
      async (container) => {
        const fallback = container.querySelector<HTMLElement>(
          '[data-slot="topology-webgl-fallback"]',
        )!;
        expect(fallback).not.toBeNull();
        expect(
          fallback.querySelector('[data-topology-worker="gamma"]'),
        ).not.toBeNull();
        expect(
          fallback.querySelector('[data-slot="topology-empty-hint"]'),
        ).toBeNull();
      },
    );

    await mount(
      <LaboratoryTopology
        laboratoryName="Truly Empty Lab"
        entries={[]}
        workers={[]}
      />,
      async (container) => {
        expect(
          container.querySelector('[data-slot="topology-empty-hint"]'),
        ).not.toBeNull();
      },
    );
  });

  it("switches to the accessible fallback on WebGL context loss, defers new thumbnail renders until restore, and recovers cleanly", async () => {
    const onSelect = vi.fn();
    await mount(sampleTopology(onSelect), async (container) => {
      expect(
        container.querySelector('[data-slot="topology-webgl-fallback"]'),
      ).toBeNull();
      expect(useDeviceModelThumbnailsMock.mock.calls.at(-1)?.[1]).toEqual({
        fetchEnabled: true,
        retainCache: true,
      });
      expect(
        latestSyncState?.thumbnails.get(entryNodeId("gamma:robot-arm")),
      ).toBe("data:image/png;base64,robot-thumb");

      await act(async () => {
        latestCallbacks?.onHoverNode?.(entryNodeId("gamma:robot-arm"));
      });
      expect(
        container.querySelector('[data-slot="topology-hover-card"]'),
      ).not.toBeNull();
      expect(latestSyncState?.hoveredNodeId).toBe(
        entryNodeId("gamma:robot-arm"),
      );

      await act(async () => {
        latestCallbacks?.onContextLost?.();
      });
      const fallback = container.querySelector<HTMLElement>(
        '[data-slot="topology-webgl-fallback"]',
      )!;
      expect(fallback).not.toBeNull();
      expect(
        container.querySelector('[data-slot="topology-hover-card"]'),
      ).toBeNull();
      expect(latestSyncState?.hoveredNodeId).toBeNull();
      expect(useDeviceModelThumbnailsMock.mock.calls.at(-1)?.[1]).toEqual({
        fetchEnabled: false,
        retainCache: true,
      });
      expect(
        latestSyncState?.thumbnails.get(entryNodeId("gamma:robot-arm")),
      ).toBe("data:image/png;base64,robot-thumb");
      expect(latestSyncState?.thumbnails.get(workerNodeId("gamma"))).toBe(
        "blob:worker-ubuntu",
      );
      await act(async () => {
        fallback
          .querySelector<HTMLButtonElement>(
            '[data-topology-node="gamma:robot-arm"]',
          )!
          .click();
      });
      expect(onSelect).toHaveBeenCalledWith("gamma:robot-arm");

      await act(async () => {
        latestCallbacks?.onContextRestored?.();
      });
      expect(
        container.querySelector('[data-slot="topology-webgl-fallback"]'),
      ).toBeNull();
      expect(
        container.querySelector('[data-slot="topology-hover-card"]'),
      ).toBeNull();
      expect(latestSyncState?.hoveredNodeId).toBeNull();
      expect(useDeviceModelThumbnailsMock.mock.calls.at(-1)?.[1]).toEqual({
        fetchEnabled: true,
        retainCache: true,
      });
    });
  });

  it("uses warm synchronous thumbnail cache on initial mount and survives React StrictMode double-mount cleanly", async () => {
    mockColdThumbnailByName = new Map([
      ["qpcr-cycler", "data:image/png;base64,qpcr-cold-thumb"],
    ]);
    mockColdThumbnailByAssetPath = new Map([
      ["models/worker-host-windows.png", "blob:worker-windows-cold"],
    ]);
    const mixedEntries: readonly LaboratoryEntry[] = [
      SAMPLE_ENTRIES[0],
      {
        id: "lab-ctl:qpcr",
        device: {
          device_id: "lab-ctl:qpcr",
          device_type: "jialeme.qpcr",
          description: "qPCR",
          online: true,
          actions: [],
          last_status: {
            device_id: "lab-ctl:qpcr",
            timestamp: 2,
            properties: {
              model_asset: {
                namespace: "opensdl",
                name: "qpcr-cycler",
                version: "1.0.0",
                format: "glb",
              },
            },
          },
        },
      },
      SAMPLE_ENTRIES[2],
    ];
    await mount(
      <StrictMode>
        <LaboratoryTopology
          laboratoryName="Lab 516"
          entries={mixedEntries}
          workers={SAMPLE_WORKERS}
          onSelect={vi.fn()}
        />
      </StrictMode>,
      async (container) => {
        expect(createdControllers).toHaveLength(2);
        const [firstController, activeController] = createdControllers;
        expect(firstController.dispose).toHaveBeenCalledTimes(1);
        expect(activeController.dispose).not.toHaveBeenCalled();
        expect(capturedThumbnailOptions[0]).toEqual({
          fetchEnabled: false,
          retainCache: true,
        });
        expect(capturedThumbnailOptions.at(-1)).toEqual({
          fetchEnabled: true,
          retainCache: true,
        });
        expect(
          mountTopologySceneMock.mock.calls[0]?.[1]?.thumbnails.get(
            entryNodeId("gamma:robot-arm"),
          ),
        ).toBe("data:image/png;base64,robot-thumb");
        expect(
          mountTopologySceneMock.mock.calls[0]?.[1]?.thumbnails.get(
            entryNodeId("lab-ctl:qpcr"),
          ),
        ).toBeUndefined();
        expect(
          latestSyncState?.thumbnails.get(entryNodeId("gamma:robot-arm")),
        ).toBe("data:image/png;base64,robot-thumb");
        expect(
          latestSyncState?.thumbnails.get(entryNodeId("lab-ctl:qpcr")),
        ).toBe("data:image/png;base64,qpcr-cold-thumb");
        const initialThumbnails =
          mountTopologySceneMock.mock.calls[0]?.[1]?.thumbnails;
        expect(initialThumbnails?.get(workerNodeId("gamma"))).toBe(
          "blob:worker-ubuntu",
        );
        expect(initialThumbnails?.get(workerNodeId("lab-ctl"))).toBeUndefined();
        expect(latestSyncState?.thumbnails.get(workerNodeId("gamma"))).toBe(
          "blob:worker-ubuntu",
        );
        expect(latestSyncState?.thumbnails.get(workerNodeId("lab-ctl"))).toBe(
          "blob:worker-windows-cold",
        );

        await act(async () => {
          container
            .querySelector<HTMLButtonElement>(
              '[data-topology-action="fit-view"]',
            )!
            .click();
        });
        expect(firstController.fitView).not.toHaveBeenCalled();
        expect(activeController.fitView).toHaveBeenCalledTimes(1);
      },
    );
    expect(createdControllers[1]?.dispose).toHaveBeenCalledTimes(1);
  });

  it("shows empty hint when no devices or workers exist and renders legend items", async () => {
    await mount(
      <LaboratoryTopology
        laboratoryName="Empty Lab"
        entries={[]}
        workers={[]}
      />,
      async (container, rerender) => {
        expect(latestSyncState?.clickableEntries).toBe(false);
        expect(
          container.querySelector('[data-slot="topology-empty-hint"]'),
        ).not.toBeNull();
        const emptyThumbnails = latestSyncState?.thumbnails;
        expect(emptyThumbnails?.size).toBe(0);
        await rerender(
          <LaboratoryTopology
            laboratoryName="Empty Lab 2"
            entries={[]}
            workers={[]}
          />,
        );
        expect(latestSyncState?.thumbnails).toBe(emptyThumbnails);
      },
    );

    await mount(<LaboratoryTopologyLegend />, async (container) => {
      expect(container.textContent).toContain("topologyLegendOnline");
      expect(container.textContent).toContain("topologyLegendCamera");
      expect(container.textContent).toContain("topologyLegendNode");
      expect(container.textContent).toContain("topologyLegendOffline");
    });
  });
});
