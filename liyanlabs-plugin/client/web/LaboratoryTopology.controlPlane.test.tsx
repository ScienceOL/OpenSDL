// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OsdlWorkerStatus } from "../shared/contract";
import type { LaboratoryEntry } from "../shared/core/laboratoryDevices";
import { ViewActiveProvider } from "../shared/core/viewActive";
import type { DeviceThumbnailRequest } from "./deviceModelThumbnails";
import { LaboratoryTopology } from "./LaboratoryTopology";
import {
  TOPOLOGY_HUB_NODE_ID,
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
let mockWebglAvailable = true;
let latestCallbacks: TopologySceneCallbacks | null = null;
let latestSyncState: TopologySceneSyncState | null = null;
let capturedRequests: readonly DeviceThumbnailRequest[] = [];

const mountTopologySceneMock = vi.fn(
  (
    _container: HTMLElement,
    initialState: TopologySceneSyncState,
    callbacks: TopologySceneCallbacks,
    _initialViewPreset?: TopologyViewPreset,
    _initialSize?: TopologyViewportSize,
  ): TopologySceneController | null => {
    if (!mockWebglAvailable) return null;
    latestSyncState = initialState;
    latestCallbacks = callbacks;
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
    useReducedMotion: () => true,
  };
});

vi.mock("./deviceModelThumbnails", () => ({
  useDeviceModelThumbnails: (requests: readonly DeviceThumbnailRequest[]) => {
    capturedRequests = requests;
    return MOCK_EMPTY_THUMBNAILS;
  },
}));

const SAMPLE_ENTRIES: readonly LaboratoryEntry[] = [
  {
    id: "gamma:robot-arm",
    device: {
      device_id: "gamma:robot-arm",
      device_type: "elite.es66",
      description: "Elite ES66",
      online: true,
      actions: [],
      last_status: null,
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
];

class MockResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}

let restoreIntersectionObserver: (() => void) | null = null;

beforeEach(() => {
  mockWebglAvailable = true;
  latestCallbacks = null;
  latestSyncState = null;
  capturedRequests = [];
  mountTopologySceneMock.mockClear();
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
  restoreIntersectionObserver = installMockIntersectionObserver().restore;
});

afterEach(() => {
  restoreIntersectionObserver?.();
  restoreIntersectionObserver = null;
  vi.unstubAllGlobals();
});

function renderIntoDom(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<ViewActiveProvider active>{element}</ViewActiveProvider>);
  });
  return {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("LaboratoryTopology control plane integration", () => {
  it("requests control-plane-server.png for dedicated physical Hub and omits Hub thumbnail for virtual Hub", () => {
    const physicalMounted = renderIntoDom(
      <LaboratoryTopology
        laboratoryName="Lab 516"
        laboratoryKind="physical"
        entries={SAMPLE_ENTRIES}
        workers={[
          { id: "gamma", available: true, os: "ubuntu" },
          { id: "lab-ctl", available: false, os: "windows" },
        ]}
      />,
    );
    try {
      expect(
        capturedRequests.find((item) => item.id === TOPOLOGY_HUB_NODE_ID),
      ).toEqual({
        id: TOPOLOGY_HUB_NODE_ID,
        assetPath: "models/control-plane-server.png",
      });
      act(() => {
        latestCallbacks?.onHoverNode(TOPOLOGY_HUB_NODE_ID);
      });
      const hoverCard = physicalMounted.container.querySelector(
        '[data-slot="topology-hover-card"]',
      );
      expect(hoverCard?.textContent).toContain("Lab 516");
      expect(hoverCard?.textContent).toContain("Control Plane");
    } finally {
      physicalMounted.unmount();
    }

    const virtualMounted = renderIntoDom(
      <LaboratoryTopology
        laboratoryName="Virtual Lab"
        laboratoryKind="virtual"
        entries={SAMPLE_ENTRIES}
        workers={[{ id: "gamma", available: true, os: "ubuntu", control_plane: true }]}
      />,
    );
    try {
      expect(
        capturedRequests.find((item) => item.id === TOPOLOGY_HUB_NODE_ID),
      ).toBeUndefined();
      act(() => {
        latestCallbacks?.onHoverNode(TOPOLOGY_HUB_NODE_ID);
      });
      const hoverCard = virtualMounted.container.querySelector(
        '[data-slot="topology-hover-card"]',
      );
      expect(hoverCard?.textContent).toContain("Virtual Lab");
      expect(
        hoverCard?.querySelector('[data-slot="topology-control-plane-badge"]'),
      ).toBeNull();
    } finally {
      virtualMounted.unmount();
    }
  });

  it("renders co-hosted Hub OS thumbnail, online/offline hover cards, WebGL fallback attribute, and suppresses empty hint", () => {
    const coHostedOnlineWorkers: readonly OsdlWorkerStatus[] = [
      {
        id: "gamma",
        available: true,
        os: "macos",
        control_plane: true,
        cpu_percent: 31,
        memory_used_bytes: 6 * 2 ** 30,
        memory_total_bytes: 16 * 2 ** 30,
      },
      { id: "lab-ctl", available: false, os: "windows", control_plane: false },
    ];

    const onlineMounted = renderIntoDom(
      <LaboratoryTopology
        laboratoryName="Lab 516"
        laboratoryKind="physical"
        entries={SAMPLE_ENTRIES}
        workers={coHostedOnlineWorkers}
      />,
    );
    try {
      expect(
        capturedRequests.find((item) => item.id === TOPOLOGY_HUB_NODE_ID),
      ).toEqual({
        id: TOPOLOGY_HUB_NODE_ID,
        assetPath: "models/worker-host-macos.png",
      });
      expect(
        latestSyncState?.layout.nodeById.get(workerNodeId("gamma")),
      ).toBeUndefined();

      act(() => {
        latestCallbacks?.onHoverNode(TOPOLOGY_HUB_NODE_ID);
      });
      const hoverCard = onlineMounted.container.querySelector(
        '[data-slot="topology-hover-card"]',
      );
      expect(hoverCard?.textContent).toContain("gamma");
      expect(hoverCard?.textContent).toContain("Control Plane");
      expect(hoverCard?.textContent).toContain("Lab 516");
      expect(hoverCard?.textContent).toContain("1/2 online");
      expect(hoverCard?.textContent).toContain("2 nodes");
      expect(hoverCard?.textContent).toContain("CPU 31%");
    } finally {
      onlineMounted.unmount();
    }

    const offlineOnlyMounted = renderIntoDom(
      <LaboratoryTopology
        laboratoryName="Lab 516"
        laboratoryKind="physical"
        entries={[]}
        workers={[
          {
            id: "gamma",
            available: false,
            os: "ubuntu",
            control_plane: true,
          },
        ]}
      />,
    );
    try {
      expect(
        offlineOnlyMounted.container.querySelector(
          '[data-slot="topology-empty-hint"]',
        ),
      ).toBeNull();
      act(() => {
        latestCallbacks?.onHoverNode(TOPOLOGY_HUB_NODE_ID);
      });
      const hoverCard = offlineOnlyMounted.container.querySelector(
        '[data-slot="topology-hover-card"]',
      );
      expect(hoverCard?.textContent).toContain("gamma");
      expect(hoverCard?.textContent).toContain("Worker offline");
    } finally {
      offlineOnlyMounted.unmount();
    }

    mockWebglAvailable = false;
    const fallbackMounted = renderIntoDom(
      <LaboratoryTopology
        laboratoryName="Lab 516"
        laboratoryKind="physical"
        entries={[]}
        workers={[
          {
            id: "gamma",
            available: true,
            os: "ubuntu",
            control_plane: true,
            cpu_percent: 31,
            memory_used_bytes: 6 * 2 ** 30,
            memory_total_bytes: 16 * 2 ** 30,
          },
        ]}
      />,
    );
    try {
      const hubBar = fallbackMounted.container.querySelector(
        '[data-slot="topology-hub-node"]',
      );
      expect(hubBar?.getAttribute("data-topology-control-plane-host")).toBe(
        "gamma",
      );
      expect(hubBar?.textContent).toContain("gamma");
      expect(hubBar?.textContent).toContain("Control Plane");
      expect(
        hubBar?.querySelector('[data-slot="topology-hub-host-status"]')
          ?.textContent,
      ).toContain("CPU 31%");
      expect(
        fallbackMounted.container.querySelector(
          '[data-slot="topology-empty-hint"]',
        ),
      ).toBeNull();
    } finally {
      fallbackMounted.unmount();
    }

    const offlineFallbackMounted = renderIntoDom(
      <LaboratoryTopology
        laboratoryName="Lab 516"
        laboratoryKind="physical"
        entries={[]}
        workers={[
          {
            id: "gamma",
            available: false,
            os: "ubuntu",
            control_plane: true,
          },
        ]}
      />,
    );
    try {
      const offlineHostStatus = offlineFallbackMounted.container.querySelector(
        '[data-slot="topology-hub-host-status"]',
      );
      expect(offlineHostStatus?.textContent).toBe("Worker offline");
      expect(offlineHostStatus?.className).toContain("osdl:text-amber-600");
    } finally {
      offlineFallbackMounted.unmount();
    }
  });

  it("shows HA control-plane badges on worker hover cards and WebGL fallback chips without promoting Hub", () => {
    const haWorkers: readonly OsdlWorkerStatus[] = [
      { id: "cp-1", available: true, os: "ubuntu", control_plane: true },
      { id: "cp-2", available: true, os: "macos", control_plane: true },
      { id: "edge-1", available: true, os: "windows", control_plane: false },
    ];

    const webglMounted = renderIntoDom(
      <LaboratoryTopology
        laboratoryName="HA Cluster"
        laboratoryKind="physical"
        entries={[]}
        workers={haWorkers}
      />,
    );
    try {
      expect(
        capturedRequests.find((item) => item.id === TOPOLOGY_HUB_NODE_ID),
      ).toEqual({
        id: TOPOLOGY_HUB_NODE_ID,
        assetPath: "models/control-plane-server.png",
      });
      act(() => {
        latestCallbacks?.onHoverNode(workerNodeId("cp-1"));
      });
      const cpHoverCard = webglMounted.container.querySelector(
        '[data-slot="topology-hover-card"]',
      );
      expect(cpHoverCard?.textContent).toContain("cp-1");
      expect(
        cpHoverCard?.querySelector('[data-slot="topology-control-plane-badge"]')
          ?.textContent,
      ).toBe("Control Plane");

      act(() => {
        latestCallbacks?.onHoverNode(workerNodeId("edge-1"));
      });
      const edgeHoverCard = webglMounted.container.querySelector(
        '[data-slot="topology-hover-card"]',
      );
      expect(
        edgeHoverCard?.querySelector(
          '[data-slot="topology-control-plane-badge"]',
        ),
      ).toBeNull();
    } finally {
      webglMounted.unmount();
    }

    mockWebglAvailable = false;
    const fallbackMounted = renderIntoDom(
      <LaboratoryTopology
        laboratoryName="HA Cluster"
        laboratoryKind="physical"
        entries={[]}
        workers={haWorkers}
      />,
    );
    try {
      const hubBar = fallbackMounted.container.querySelector(
        '[data-slot="topology-hub-node"]',
      );
      expect(hubBar?.getAttribute("data-topology-control-plane-host")).toBeNull();
      const cpChip = fallbackMounted.container.querySelector(
        '[data-topology-worker="cp-1"]',
      );
      const edgeChip = fallbackMounted.container.querySelector(
        '[data-topology-worker="edge-1"]',
      );
      expect(
        cpChip?.querySelector('[data-slot="topology-control-plane-badge"]')
          ?.textContent,
      ).toBe("Control Plane");
      expect(
        edgeChip?.querySelector('[data-slot="topology-control-plane-badge"]'),
      ).toBeNull();
    } finally {
      fallbackMounted.unmount();
    }
  });
});
