// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestClientModuleHarness } from "../shared/__fixtures__/clientModuleContextFixture";
import type {
  OsdlDevice,
  SavedLaboratoryConnection,
} from "../shared/contract";
import { OpenSDLProvider } from "../shared/runtime";
import type { LaboratoryLiveFeed } from "./laboratoryPresentation";

interface DeferredRender {
  readonly signal: AbortSignal;
  readonly liveDevices?: readonly OsdlDevice[];
  readonly isActiveConnected?: boolean;
  readonly resolve: (url: string | null) => void;
}

const queueFixture = vi.hoisted(() => ({
  renders: [] as DeferredRender[],
}));

vi.mock("three", () => {
  class MockWebGLRenderer {
    domElement: HTMLCanvasElement;
    outputColorSpace = "";
    toneMapping = 0;
    shadowMap = { enabled: false, type: 0 };

    constructor(options: { canvas: HTMLCanvasElement }) {
      this.domElement = options.canvas;
    }

    setPixelRatio() {}
    setSize() {}
    forceContextLoss() {}
    dispose() {}
  }

  return {
    WebGLRenderer: MockWebGLRenderer,
    SRGBColorSpace: "srgb",
    AgXToneMapping: 1,
    PCFShadowMap: 1,
  };
});

vi.mock("./laboratoryPosterScene", () => ({
  POSTER_WIDTH: 1920,
  POSTER_HEIGHT: 1080,
  resolvePosterLiveDevices: (
    connection: Pick<SavedLaboratoryConnection, "has_physical">,
    liveDevices?: readonly OsdlDevice[],
  ) =>
    connection.has_physical && liveDevices && liveDevices.length > 0
      ? liveDevices
      : undefined,
  renderLaboratoryPosterSnapshot: ({
    signal,
    liveDevices,
    isActiveConnected,
  }: {
    readonly signal: AbortSignal;
    readonly liveDevices?: readonly OsdlDevice[];
    readonly isActiveConnected?: boolean;
  }) =>
    new Promise<string | null>((resolve) => {
      queueFixture.renders.push({
        signal,
        liveDevices,
        isActiveConnected,
        resolve,
      });
    }),
}));

vi.mock("./simulation/studio", () => ({
  bakeStudioEnvironment: () => ({
    texture: {},
    dispose: vi.fn(),
  }),
  resolveQualityBudget: () => ({
    envMapSize: 256,
  }),
}));

import {
  bindLaboratoryPosterLifetime,
  resetLaboratoryPosterCacheForTests,
  useLaboratoryPoster,
  type LaboratoryPosterResult,
} from "./laboratoryPosterRenderer";

const TEST_CONNECTION: SavedLaboratoryConnection = {
  id: "lab-queue-race",
  adopted: false,
  connection: { mode: "local", simulation_only: true },
  name: "Queue Race Lab",
  has_physical: false,
};

describe("laboratoryPosterRenderer queue replacement", () => {
  afterEach(() => {
    queueFixture.renders = [];
    resetLaboratoryPosterCacheForTests();
    vi.restoreAllMocks();
  });

  it("preserves a queued replacement task when an aborted in-flight task for the same key settles", async () => {
    const lifetime = new AbortController();
    bindLaboratoryPosterLifetime(lifetime.signal);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let latest: LaboratoryPosterResult = { url: null, status: "idle" };

    function Probe({ visible }: { readonly visible: boolean }) {
      latest = useLaboratoryPoster({
        connection: TEST_CONNECTION,
        dark: true,
        visible,
      });
      return null;
    }

    const mockContext = createTestClientModuleHarness({
      identity: "poster-queue-race",
      installationId: "poster-queue-race",
      handler: vi.fn(),
    }).context;

    const renderVisible = async (visible: boolean) => {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <OpenSDLProvider context={mockContext}>
              <Probe visible={visible} />
            </OpenSDLProvider>
          </QueryClientProvider>,
        );
      });
    };

    try {
      await renderVisible(true);
      expect(latest.status).toBe("rendering");
      expect(queueFixture.renders).toHaveLength(1);
      const firstRender = queueFixture.renders[0]!;
      expect(firstRender.signal.aborted).toBe(false);

      await renderVisible(false);
      expect(firstRender.signal.aborted).toBe(true);

      await renderVisible(true);
      expect(latest.status).toBe("rendering");

      await act(async () => {
        firstRender.resolve("data:image/webp;base64,stale");
        await Promise.resolve();
      });

      expect(latest.status).toBe("rendering");
      expect(latest.url).toBeNull();
      expect(queueFixture.renders).toHaveLength(2);
      const secondRender = queueFixture.renders[1]!;
      expect(secondRender.signal.aborted).toBe(false);

      await act(async () => {
        secondRender.resolve("data:image/webp;base64,fresh");
        await Promise.resolve();
      });

      await vi.waitFor(() => {
        expect(latest).toEqual({
          url: "data:image/webp;base64,fresh",
          status: "ready",
        });
      });
    } finally {
      await act(() => root.unmount());
      queryClient.clear();
      container.remove();
    }
  });

  it("defers rendering an online physical lab poster while live devices are still loading, then renders all live devices once ready", async () => {
    const lifetime = new AbortController();
    bindLaboratoryPosterLifetime(lifetime.signal);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let latest: LaboratoryPosterResult = { url: null, status: "idle" };

    const physicalConnection: SavedLaboratoryConnection = {
      id: "lab-physical-race",
      adopted: true,
      connection: {
        mode: "remote",
        auth: "account",
        endpoint: "100.64.0.10:50051",
      },
      name: "Physical Race Lab",
      has_physical: true,
    };
    const liveHardware: OsdlDevice[] = [
      {
        device_id: "gamma:elite-es66",
        device_type: "elite.es66",
        description: "Elite ES66",
        online: true,
        actions: [],
        last_status: null,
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

    function Probe({ liveFeed }: { readonly liveFeed?: LaboratoryLiveFeed }) {
      latest = useLaboratoryPoster({
        connection: physicalConnection,
        isActiveConnected: true,
        dark: true,
        visible: true,
        liveFeed,
      });
      return null;
    }

    const mockContext = createTestClientModuleHarness({
      identity: "poster-physical-race",
      installationId: "poster-physical-race",
      handler: vi.fn(),
    }).context;

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <OpenSDLProvider context={mockContext}>
              <Probe liveFeed={{ status: "loading" }} />
            </OpenSDLProvider>
          </QueryClientProvider>,
        );
      });
      expect(latest).toEqual({ url: null, status: "rendering" });
      expect(queueFixture.renders).toHaveLength(0);

      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <OpenSDLProvider context={mockContext}>
              <Probe liveFeed={{ status: "ready", devices: liveHardware }} />
            </OpenSDLProvider>
          </QueryClientProvider>,
        );
      });
      expect(queueFixture.renders).toHaveLength(1);
      expect(queueFixture.renders[0]?.liveDevices).toHaveLength(2);
      expect(queueFixture.renders[0]?.isActiveConnected).toBe(true);

      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <OpenSDLProvider context={mockContext}>
              <Probe
                liveFeed={{ status: "ready", devices: [...liveHardware] }}
              />
            </OpenSDLProvider>
          </QueryClientProvider>,
        );
      });
      expect(queueFixture.renders).toHaveLength(1);

      await act(async () => {
        queueFixture.renders[0]?.resolve(
          "data:image/webp;base64,physical-1080p",
        );
        await Promise.resolve();
      });

      await vi.waitFor(() => {
        expect(latest).toEqual({
          url: "data:image/webp;base64,physical-1080p",
          status: "ready",
        });
      });
    } finally {
      await act(() => root.unmount());
      queryClient.clear();
      container.remove();
    }
  });
});
