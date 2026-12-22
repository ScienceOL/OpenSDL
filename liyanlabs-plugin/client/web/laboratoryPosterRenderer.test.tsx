// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestClientModuleHarness } from "../shared/__fixtures__/clientModuleContextFixture";
import type { SavedLaboratoryConnection } from "../shared/contract";
import { defaultRoom } from "../shared/core/environmentAsset";
import { OpenSDLProvider } from "../shared/runtime";
import {
  computeHeroPosterCameraPose,
  POSTER_HEIGHT,
  POSTER_WIDTH,
} from "./laboratoryPosterScene";
import {
  bindLaboratoryPosterLifetime,
  laboratoryPosterCacheKey,
  resetLaboratoryPosterCacheForTests,
  useLaboratoryPoster,
  type LaboratoryPosterResult,
} from "./laboratoryPosterRenderer";

function makeConnection(
  overrides: Partial<SavedLaboratoryConnection> = {},
): SavedLaboratoryConnection {
  return {
    id: "lab-poster-1",
    adopted: false,
    connection: { mode: "local", simulation_only: true },
    name: "Poster Lab",
    has_physical: false,
    ...overrides,
  };
}

describe("laboratoryPosterRenderer", () => {
  afterEach(() => {
    resetLaboratoryPosterCacheForTests();
    vi.restoreAllMocks();
  });

  it("builds deterministic cache keys that invalidate on identity, connection, active state, theme, hub, and live device changes", () => {
    const base = makeConnection({
      id: "lab-1",
      has_physical: false,
    });
    const keyLight = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      isActiveConnected: false,
      dark: false,
      hubHost: "hub.liyanlabs.com",
    });
    const keyDark = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      isActiveConnected: false,
      dark: true,
      hubHost: "hub.liyanlabs.com",
    });
    const keyActive = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      isActiveConnected: true,
      dark: false,
      hubHost: "hub.liyanlabs.com",
    });
    const keyOtherIdentity = laboratoryPosterCacheKey({
      identity: "inst-2",
      connection: base,
      isActiveConnected: false,
      dark: false,
      hubHost: "hub.liyanlabs.com",
    });
    const keyOtherId = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: { ...base, id: "lab-2" },
      isActiveConnected: false,
      dark: false,
      hubHost: "hub.liyanlabs.com",
    });
    const keyHub = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      isActiveConnected: false,
      dark: false,
      hubHost: "hub.test.liyanlabs.com",
    });

    expect(
      new Set([
        keyLight,
        keyDark,
        keyActive,
        keyOtherIdentity,
        keyOtherId,
        keyHub,
      ]).size,
    ).toBe(6);

    const physicalConnection = makeConnection({
      id: "lab-1",
      connection: {
        mode: "remote",
        auth: "account",
        endpoint: "100.64.0.10:50051",
      },
      has_physical: true,
    });
    const physicalEmptyDark = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: physicalConnection,
      dark: true,
      hubHost: "hub.liyanlabs.com",
    });
    const keyWithLiveOnVirtual = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      dark: true,
      hubHost: "hub.liyanlabs.com",
      liveDevices: [
        { device_id: "gamma:sc9300", device_type: "pipette.prcxi_sc9300" },
      ],
    });
    const keyWithoutLiveOnVirtual = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      dark: true,
      hubHost: "hub.liyanlabs.com",
    });
    expect(keyWithLiveOnVirtual).toBe(keyWithoutLiveOnVirtual);
    expect(keyWithoutLiveOnVirtual).not.toBe(physicalEmptyDark);

    const keyWithLiveA = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: physicalConnection,
      dark: true,
      hubHost: "hub.liyanlabs.com",
      liveDevices: [
        { device_id: "gamma:sc9300", device_type: "pipette.prcxi_sc9300" },
        { device_id: "gamma:es66", device_type: "robot_arm.elite_es66" },
      ],
    });
    const keyWithLiveReordered = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: physicalConnection,
      dark: true,
      hubHost: "hub.liyanlabs.com",
      liveDevices: [
        { device_id: "gamma:es66", device_type: "robot_arm.elite_es66" },
        { device_id: "gamma:sc9300", device_type: "pipette.prcxi_sc9300" },
      ],
    });
    const keyWithLiveChanged = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: physicalConnection,
      dark: true,
      hubHost: "hub.liyanlabs.com",
      liveDevices: [
        { device_id: "gamma:es66", device_type: "robot_arm.elite_es66" },
      ],
    });
    expect(keyWithLiveA).toBe(keyWithLiveReordered);
    expect(keyWithLiveA).not.toBe(physicalEmptyDark);
    expect(keyWithLiveA).not.toBe(keyWithLiveChanged);

    const baseStatus = {
      state: "stopped" as const,
      active_scene_id: "scene-1",
      running_scene_id: null,
      scene_revision: 1,
      device_count: 0,
      error_message: "",
      last_error: null,
    };
    const keyActiveSceneRev1 = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      isActiveConnected: true,
      simulationStatus: baseStatus,
      dark: false,
      hubHost: "hub.liyanlabs.com",
    });
    const keyActiveSceneRev2 = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      isActiveConnected: true,
      simulationStatus: { ...baseStatus, scene_revision: 2 },
      dark: false,
      hubHost: "hub.liyanlabs.com",
    });
    const keyActiveSceneSwitched = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      isActiveConnected: true,
      simulationStatus: { ...baseStatus, active_scene_id: "scene-2" },
      dark: false,
      hubHost: "hub.liyanlabs.com",
    });
    const keyInactiveWithStatus = laboratoryPosterCacheKey({
      identity: "inst-1",
      connection: base,
      isActiveConnected: false,
      simulationStatus: baseStatus,
      dark: false,
      hubHost: "hub.liyanlabs.com",
    });
    expect(keyActiveSceneRev1).not.toBe(keyActiveSceneRev2);
    expect(keyActiveSceneRev1).not.toBe(keyActiveSceneSwitched);
    expect(keyInactiveWithStatus).toBe(keyLight);
  });

  it("frames 16:9 widescreen hero poster pose with upper-stage breathing room for lower switcher cards", () => {
    expect(POSTER_WIDTH).toBe(1920);
    expect(POSTER_HEIGHT).toBe(1080);
    const pose = computeHeroPosterCameraPose(
      [
        [0.8, 0.86, 0.1],
        [-1.1, 0.86, -0.2],
      ],
      defaultRoom.layout,
    );
    expect(Number.isFinite(pose.position.x)).toBe(true);
    expect(Number.isFinite(pose.position.y)).toBe(true);
    expect(Number.isFinite(pose.position.z)).toBe(true);
    expect(pose.position.y).toBeGreaterThan(pose.target.y);
    expect(pose.near).toBeGreaterThan(0);
    expect(pose.far).toBeGreaterThan(pose.near);
  });

  it("stays idle until visible, falls back gracefully without WebGL, and resets on lifetime abort", async () => {
    const lifetime = new AbortController();
    bindLaboratoryPosterLifetime(lifetime.signal);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const call = vi.fn().mockResolvedValue(null);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let latest: LaboratoryPosterResult = { url: null, status: "idle" };

    function Probe({ visible }: { readonly visible: boolean }) {
      latest = useLaboratoryPoster({
        connection: makeConnection(),
        dark: true,
        visible,
      });
      return <div data-status={latest.status} />;
    }

    const mockContext = createTestClientModuleHarness({
      identity: "poster-test",
      installationId: "poster-test",
      handler: (operation, args, options) => call(operation, args, options),
    }).context;

    const renderProbe = async (visible: boolean) => {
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
      await renderProbe(false);
      expect(latest).toEqual({ url: null, status: "idle" });

      await renderProbe(true);
      await vi.waitFor(() => {
        expect(latest.status).toBe("fallback");
      });
      expect(latest.url).toBeNull();

      await act(async () => {
        lifetime.abort();
      });
      expect(latest.url).toBeNull();
    } finally {
      await act(() => root.unmount());
      queryClient.clear();
      container.remove();
    }
  });

  it("isolates per-key subscriptions so rendering lab A never re-renders lab B", async () => {
    const lifetime = new AbortController();
    bindLaboratoryPosterLifetime(lifetime.signal);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let labARenders = 0;
    let labBRenders = 0;
    let labAStatus: LaboratoryPosterResult["status"] = "idle";

    const connectionA = makeConnection({ id: "lab-isolated-a" });
    const connectionB = makeConnection({ id: "lab-isolated-b" });

    function ProbeA({ visible }: { readonly visible: boolean }) {
      labARenders += 1;
      const result = useLaboratoryPoster({
        connection: connectionA,
        dark: true,
        visible,
      });
      labAStatus = result.status;
      return null;
    }

    function ProbeB() {
      labBRenders += 1;
      useLaboratoryPoster({
        connection: connectionB,
        dark: true,
        visible: false,
      });
      return null;
    }

    const mockContext = createTestClientModuleHarness({
      identity: "poster-isolation-test",
      installationId: "poster-isolation-test",
      handler: vi.fn().mockResolvedValue(null),
    }).context;

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <OpenSDLProvider context={mockContext}>
              <ProbeA visible={false} />
              <ProbeB />
            </OpenSDLProvider>
          </QueryClientProvider>,
        );
      });
      expect(labBRenders).toBe(1);

      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <OpenSDLProvider context={mockContext}>
              <ProbeA visible />
              <ProbeB />
            </OpenSDLProvider>
          </QueryClientProvider>,
        );
      });
      const labBRendersAfterParentUpdate = labBRenders;
      await vi.waitFor(() => {
        expect(labAStatus).toBe("fallback");
      });
      expect(labARenders).toBeGreaterThan(2);
      expect(labBRenders).toBe(labBRendersAfterParentUpdate);
    } finally {
      await act(() => root.unmount());
      queryClient.clear();
      container.remove();
    }
  });
});
