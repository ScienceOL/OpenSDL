// @vitest-environment jsdom
import {
  clickLabel,
  laboratoryInventory as inventory,
  resetLaboratoryInventory,
} from "./__fixtures__/laboratoryViewTestHarness";
import type { OpenSDLDashboardPanel } from "../shared/core/openSDLDashboardLayout";
import { createMemoryOpenSDLSettings } from "../shared/core/openSDLDashboardSettings";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { setDocumentVisibilityState } from "../shared/core/documentVisibility.testHelper";
import type { LaboratoryEntry } from "../shared/core/laboratoryDevices";
import { ViewActiveProvider } from "../shared/core/viewActive";
import { installMockResizeObserver } from "./dashboard/__fixtures__/gridTestHelpers";
import { LaboratoryDeviceOverview } from "./LaboratoryDeviceOverview";
import { LaboratoryView } from "./LaboratoryView";
import { installMockIntersectionObserver } from "./viewportVisibility.testHelper";

const DEFAULT_LAYOUT_ID = JSON.stringify(["camera-installation", null]);
const settingsStore = createMemoryOpenSDLSettings();
const { dashboardSettings, cameraViewSettings } = settingsStore;

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
      },
    },
  });
}

afterEach(() => {
  resetLaboratoryInventory();
  settingsStore.clear();
});

const panelById = (root: ParentNode, panelId: string) =>
  root.querySelector<HTMLElement>(`[data-panel-id="${panelId}"]`);
const workerCardById = (root: ParentNode, workerId: string) =>
  root.querySelector<HTMLElement>(`[data-worker-card="${workerId}"]`);
const workerLoadLevels = (card: ParentNode) =>
  [
    ...card.querySelectorAll<HTMLElement>('[data-slot="worker-resource-bar"]'),
  ].map((bar) => bar.dataset.loadLevel);
const workerFillWidths = (card: ParentNode) =>
  [
    ...card.querySelectorAll<HTMLElement>('[data-slot="worker-resource-fill"]'),
  ].map((fill) => fill.style.width);
const gridColumns = (root: ParentNode) =>
  root
    .querySelector<HTMLElement>('[data-slot="dashboard-grid"]')
    ?.getAttribute("data-grid-columns");
const hasButton = (root: ParentNode, label: string) =>
  [...root.querySelectorAll("button")].some(
    (button) => button.textContent?.trim() === label,
  );

async function mountElement(
  render: () => ReactElement,
  run: (
    container: HTMLDivElement,
    rerender: () => Promise<void>,
  ) => Promise<void>,
) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const queryClient = createTestQueryClient();
  const rerender = async () => {
    await act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          {render()}
        </QueryClientProvider>,
      );
    });
  };
  try {
    await rerender();
    await run(container, rerender);
  } finally {
    await act(() => root.unmount());
    queryClient.clear();
  }
}

function withLaboratoryView(
  run: (
    container: HTMLDivElement,
    rerender: () => Promise<void>,
  ) => Promise<void>,
) {
  return mountElement(
    () => (
      <LaboratoryView
        dashboardSettings={dashboardSettings}
        cameraViewSettings={cameraViewSettings}
      />
    ),
    run,
  );
}

it("renders topology worker OS icons, OpenSDL-Hub model bindings, flat node load bars, and device status", async () => {
  inventory.devices = [
    {
      device_id: "gamma:cytometer",
      device_type: "cytometer",
      description: "Cytometer",
      online: true,
      actions: [],
      last_status: null,
    },
    {
      device_id: "lab-ctl:qpcr",
      device_type: "qpcr",
      description: "qPCR",
      online: false,
      actions: [],
      last_status: null,
    },
    {
      device_id: "cam131",
      device_type: "onvif_camera_ptz",
      description: "ScienceOL camera",
      online: true,
      actions: [],
      last_status: {
        device_id: "cam131",
        timestamp: 1,
        properties: {
          model_asset: {
            namespace: "opensdl",
            name: "onvif-ptz-camera",
            version: "1.0.0",
            format: "usd",
          },
        },
      },
    },
  ];
  await withLaboratoryView(async (container) => {
    const select = (selector: string) =>
      container.querySelector<HTMLElement>(selector);
    expect(
      select('[data-slot="laboratory-topology"]')?.dataset.topologyView,
    ).toBe("oblique");
    expect(
      select('[data-topology-worker="gamma"]')?.dataset.topologyWorkerOs,
    ).toBe("ubuntu");
    expect(
      select('[data-topology-worker="gamma"] [data-worker-os-icon="ubuntu"]'),
    ).not.toBeNull();
    expect(
      select(
        '[data-topology-worker="lab-ctl"] [data-worker-os-icon="windows"]',
      ),
    ).not.toBeNull();
    expect(
      select(
        '[data-topology-worker="scienceol"] [data-worker-os-icon="macos"]',
      ),
    ).not.toBeNull();
    expect(
      select('[data-topology-node="gamma:cytometer"]')?.dataset
        .topologyParentWorker,
    ).toBe("gamma");
    expect(select('[data-topology-node="cam131"]')?.title).toContain(
      "opensdl/onvif-ptz-camera (USD)",
    );
    expect(panelById(container, "cam131")?.dataset.panelWidth).toBe("standard");
    const devices = container.querySelector('[aria-label="deviceStatus"]');
    for (const token of ["Cytometer", "qPCR", "offlineBadge"]) {
      expect(devices?.textContent).toContain(token);
    }
    const workers = container.querySelector('[aria-label="nodeResources"]');
    expect(workers?.textContent).toContain("gamma");
    expect(workers?.textContent).toContain("Ubuntu");
    expect(workers?.textContent).toContain("Windows");
    expect(workers?.textContent).toContain("macOS");
    expect(workers?.textContent).toContain("25%");
    expect(workers?.textContent).toContain("37.5%");
    expect(workers?.textContent).toContain("0%");
    expect(workers?.textContent).toContain("—");
    expect(inventory.playback).toHaveBeenCalledWith("cam131");
  });
});

it("auto-plays pinned cameras on the dashboard and supports pausing, resuming, and opening details", async () => {
  await withLaboratoryView(async (container) => {
    expect(inventory.playback).toHaveBeenCalledWith("cam131");
    expect(container.querySelector("video")).not.toBeNull();
    expect(container.querySelector("h2")?.textContent).toBe("viewOverview");
    await clickLabel(container, "stopWatching");
    expect(container.querySelector("video")).toBeNull();
    await clickLabel(container, "watch");
    expect(container.querySelector("video")).not.toBeNull();
    await clickLabel(container, "openDetails");
    expect(container.querySelector('[aria-label="viewList"]')).not.toBeNull();
  });
});

it("auto-plays multiple dashboard cameras concurrently and pauses or removes each independently", async () => {
  inventory.cameras.push({ id: "cam53", description: "Second camera" });
  dashboardSettings.write(DEFAULT_LAYOUT_ID, [
    { sourceId: "cam131", grid: { x: 0, y: 0, w: 6, h: 5 } },
    { sourceId: "cam53", grid: { x: 6, y: 0, w: 6, h: 5 } },
  ]);
  await withLaboratoryView(async (container) => {
    const first = panelById(container, "cam131")!;
    const second = panelById(container, "cam53")!;
    expect(first.querySelector("video")).not.toBeNull();
    expect(second.querySelector("video")).not.toBeNull();
    const firstVideo = first.querySelector("video");
    expect(first.querySelector("video")).toBe(firstVideo);

    await clickLabel(first, "stopWatching");
    expect(first.querySelector("video")).toBeNull();
    expect(second.querySelector("video")).not.toBeNull();

    await clickLabel(first, "watch");
    expect(first.querySelector("video")).not.toBeNull();
    await clickLabel(container, "edit");
    await clickLabel(second, "remove");
    expect(panelById(container, "cam53")).toBeNull();
    expect(
      panelById(container, "cam131")?.querySelector("video"),
    ).not.toBeNull();
  });
});

it("supports in-panel camera settings for persisted transforms, depth channels, PTZ, snapshots, reconnect, and edit-mode auto-close", async () => {
  inventory.devices = [
    {
      device_id: "cam131",
      device_type: "onvif_camera_ptz",
      description: "ScienceOL camera",
      online: true,
      actions: [
        { name: "snapshot", description: "Snapshot" },
        { name: "ptz_move", description: "PTZ move" },
      ],
      last_status: null,
    },
    {
      device_id: "gemini-335",
      device_type: "v4l2.depth_camera",
      description: "Orbbec Gemini 335",
      online: true,
      actions: [{ name: "snapshot", description: "Snapshot" }],
      last_status: {
        device_id: "gemini-335",
        timestamp: 1000,
        properties: {
          depth_available: true,
          ir_available: true,
          color_available: true,
        },
      },
    },
  ];
  inventory.cameras = [
    { id: "cam131", description: "ScienceOL camera" },
    { id: "gemini-335", description: "Orbbec Gemini 335" },
  ];
  dashboardSettings.write(DEFAULT_LAYOUT_ID, [
    { sourceId: "cam131", grid: { x: 0, y: 0, w: 6, h: 5 } },
    { sourceId: "gemini-335", grid: { x: 6, y: 0, w: 6, h: 5 } },
  ]);
  inventory.call.mockImplementation(async (method: string) => {
    if (method === "camera.snapshot") {
      return { data_url: "data:image/jpeg;base64,panel-snap" };
    }
    return { status: "succeeded", command_id: "cmd-1", device_id: "cam131" };
  });

  await withLaboratoryView(async (container) => {
    const ptzPanel = panelById(container, "cam131")!;
    const depthPanel = panelById(container, "gemini-335")!;

    const liveVideo = ptzPanel.querySelector("video")!;
    expect(liveVideo).not.toBeNull();
    expect(inventory.playback).toHaveBeenCalledWith("cam131");
    expect(inventory.playback).toHaveBeenCalledWith("gemini-335:depth");
    expect(
      ptzPanel.querySelector('[data-slot="camera-panel-controls"]'),
    ).toBeNull();
    expect(
      ptzPanel.querySelector('[data-slot="camera-settings-active-dot"]'),
    ).toBeNull();

    await clickLabel(ptzPanel, "panelSettings");
    expect(ptzPanel.querySelector("video")).toBe(liveVideo);
    expect(
      ptzPanel.querySelector('[data-slot="camera-panel-controls"]'),
    ).not.toBeNull();
    expect(
      depthPanel.querySelector('[data-slot="camera-panel-controls"]'),
    ).toBeNull();

    await clickLabel(ptzPanel, "mirrorHorizontal");
    await clickLabel(ptzPanel, "flipVertical");
    await clickLabel(ptzPanel, "rotate");
    const viewport = ptzPanel.querySelector<HTMLElement>(
      '[data-slot="camera-playback-viewport"]',
    )!;
    expect(viewport.dataset.cameraMirrorX).toBe("true");
    expect(viewport.dataset.cameraFlipY).toBe("true");
    expect(viewport.dataset.cameraRotation).toBe("90");
    expect(liveVideo.style.transform).toBe("scale(-1, -1) rotate(90deg)");
    expect(
      ptzPanel.querySelector('[data-slot="camera-settings-active-dot"]'),
    ).not.toBeNull();

    const cameraViewKey = JSON.stringify([
      "camera-installation",
      "cameraViews",
    ]);
    expect(cameraViewSettings.read(cameraViewKey, "cam131")).toMatchObject({
      mirrorX: true,
      flipY: true,
      rotation: 90,
    });

    await clickLabel(ptzPanel, "up");
    expect(inventory.call).toHaveBeenCalledWith(
      "camera.nudge",
      { source_id: "cam131", direction: "up" },
      { signal: expect.any(AbortSignal) },
    );
    expect(ptzPanel.querySelector('[role="alert"]')).toBeNull();
    const upButton = [...ptzPanel.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "up",
    );
    expect(upButton?.textContent).toContain("done");

    inventory.call.mockResolvedValueOnce({
      status: "failed",
      command_id: "cmd-2",
      device_id: "cam131",
      error: { kind: "timeout", message: "PTZ timed out" },
    });
    await clickLabel(ptzPanel, "down");
    expect(ptzPanel.querySelector('[role="alert"]')?.textContent).toContain(
      "PTZ timed out",
    );

    await clickLabel(ptzPanel, "snapshot");
    expect(inventory.call).toHaveBeenCalledWith(
      "camera.snapshot",
      { source_id: "cam131" },
      { signal: expect.any(AbortSignal) },
    );
    expect(ptzPanel.querySelector('[role="alert"]')).toBeNull();
    const snapshotImg = ptzPanel.querySelector<HTMLImageElement>(
      '[data-slot="camera-panel-snapshot"] img',
    )!;
    expect(snapshotImg.style.transform).toBe("scale(-1, -1) rotate(90deg)");

    await clickLabel(ptzPanel, "closeSnapshot");
    expect(
      ptzPanel.querySelector('[data-slot="camera-panel-snapshot"]'),
    ).toBeNull();

    await clickLabel(ptzPanel, "retry");
    expect(inventory.playbackRevision).toHaveBeenLastCalledWith("cam131", 1);

    await clickLabel(depthPanel, "panelSettings");
    await clickLabel(depthPanel, "channel_ir");
    expect(inventory.playback).toHaveBeenLastCalledWith("gemini-335:ir");

    await clickLabel(container, "edit");
    expect(
      ptzPanel.querySelector('[data-slot="camera-panel-controls"]'),
    ).toBeNull();
    expect(
      depthPanel.querySelector('[data-slot="camera-panel-controls"]'),
    ).toBeNull();
    await clickLabel(container, "cancel");
    expect(
      ptzPanel.querySelector('[data-slot="camera-panel-controls"]'),
    ).toBeNull();
    expect(
      depthPanel.querySelector('[data-slot="camera-panel-controls"]'),
    ).toBeNull();
  });
});

it("withdraws the cached profile and live player after an inventory denial", async () => {
  await withLaboratoryView(async (container, rerender) => {
    expect(container.querySelector("video")).not.toBeNull();
    inventory.status = "denied";
    await rerender();
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "loadError",
    );
  });
});

it("keeps the playback element and layout draft through a failed refresh", async () => {
  await withLaboratoryView(async (container, rerender) => {
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    await clickLabel(container, "edit");
    await clickLabel(panelById(container, "cam131")!, "wide");
    inventory.status = "stale";
    await rerender();
    expect(container.querySelector("video")).toBe(video);
    expect(panelById(container, "cam131")?.dataset.panelWidth).toBe("wide");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "refreshError",
    );
  });
});

it("saves an intentionally empty dashboard across view switches", async () => {
  await withLaboratoryView(async (container) => {
    await clickLabel(container, "edit");
    while (container.querySelector('button[aria-label="remove"]')) {
      await clickLabel(container, "remove");
    }
    await clickLabel(container, "save");
    expect(panelById(container, "cam131")).toBeNull();
    expect(panelById(container, "widget:topology")).toBeNull();
    await clickLabel(container, "devices");
    await clickLabel(container, "overview");
    expect(container.textContent).toContain("noPanels");
    expect(panelById(container, "cam131")).toBeNull();
    expect(dashboardSettings.read(DEFAULT_LAYOUT_ID)).toEqual([]);
  });
});

it("reorders and resizes panels without saving until the layout is confirmed", async () => {
  const initial: OpenSDLDashboardPanel[] = [
    { sourceId: "widget:topology", grid: { x: 0, y: 0, w: 12, h: 7 } },
    { sourceId: "cam131", grid: { x: 0, y: 7, w: 8, h: 5 } },
    { sourceId: "temporarily-offline", grid: { x: 8, y: 7, w: 4, h: 5 } },
  ];
  dashboardSettings.write(DEFAULT_LAYOUT_ID, initial);
  await withLaboratoryView(async (container) => {
    const panels = () => [
      ...container.querySelectorAll<HTMLElement>("[data-panel-id]"),
    ];
    expect(
      container.querySelector('[data-slot="dashboard-grid"]'),
    ).not.toBeNull();
    await clickLabel(container, "edit");
    await clickLabel(panelById(container, "cam131")!, "standardWidth");
    await clickLabel(panelById(container, "cam131")!, "later");
    expect(panels().map((panel) => panel.dataset.panelId)).toEqual([
      "widget:topology",
      "temporarily-offline",
      "cam131",
    ]);
    expect(panels()[2].dataset.panelWidth).toBe("standard");
    expect(dashboardSettings.read(DEFAULT_LAYOUT_ID)).toEqual(initial);
    await clickLabel(container, "save");
    const saved = dashboardSettings.read(DEFAULT_LAYOUT_ID);
    expect(saved?.map((panel) => panel.sourceId)).toEqual([
      "widget:topology",
      "temporarily-offline",
      "cam131",
    ]);
    expect(saved?.[2].grid.w).toBeLessThan(8);
  });
});

it("applies persisted camera view transforms and guides to dashboard live playback", async () => {
  const cameraViewKey = JSON.stringify(["camera-installation", "cameraViews"]);
  cameraViewSettings.write(cameraViewKey, "cam131", {
    mirrorX: true,
    flipY: false,
    rotation: 180,
    fit: "cover",
    guide: "crosshair",
  });
  await withLaboratoryView(async (container) => {
    const viewport = container.querySelector<HTMLElement>(
      '[data-slot="camera-playback-viewport"]',
    )!;
    const video = viewport.querySelector("video")!;
    expect({ ...viewport.dataset }).toMatchObject({
      cameraMirrorX: "true",
      cameraFlipY: "false",
      cameraRotation: "180",
      cameraFit: "cover",
      cameraGuide: "crosshair",
    });
    expect(video.style.transform).toBe("scale(-1, 1) rotate(180deg)");
    expect(
      viewport
        .querySelector('[data-slot="camera-guide-overlay"]')
        ?.getAttribute("data-guide-mode"),
    ).toBe("crosshair");
  });
});

it("preserves unsaved edit-mode draft changes across viewport breakpoint changes", async () => {
  const resizeObserver = installMockResizeObserver();
  try {
    await withLaboratoryView(async (container) => {
      expect(gridColumns(container)).toBe("12");
      expect(panelById(container, "widget:summary")).not.toBeNull();

      await clickLabel(container, "edit");
      await clickLabel(panelById(container, "widget:summary")!, "remove");
      expect(panelById(container, "widget:summary")).toBeNull();
      expect(dashboardSettings.read(DEFAULT_LAYOUT_ID)).toBeUndefined();

      await resizeObserver.emitWidth(640);
      expect(gridColumns(container)).toBe("6");
      expect(hasButton(container, "save")).toBe(true);
      expect(dashboardSettings.read(DEFAULT_LAYOUT_ID)).toBeUndefined();

      await resizeObserver.emitWidth(1120);
      expect(gridColumns(container)).toBe("12");
      expect(hasButton(container, "save")).toBe(true);
      expect(panelById(container, "widget:summary")).toBeNull();

      await clickLabel(container, "save");
      expect(
        dashboardSettings
          .read(DEFAULT_LAYOUT_ID)
          ?.some((panel) => panel.sourceId === "widget:summary"),
      ).toBe(false);
    });
  } finally {
    resizeObserver.restore();
  }
});

it("renders worker card status and sample timestamp on the right side and guards non-finite and negative telemetry", async () => {
  inventory.workers = [
    {
      id: "gamma",
      available: true,
      os: "linux",
      cpu_percent: 24,
      memory_used_bytes: 2 ** 30,
      memory_total_bytes: 4 * 2 ** 30,
      sampled_at_ms: Date.UTC(2026, 11, 11, 8, 30, 0),
    },
    {
      id: "bad-telemetry",
      available: true,
      os: "windows",
      cpu_percent: Number.NaN,
      memory_used_bytes: Number.POSITIVE_INFINITY,
      memory_total_bytes: 4 * 2 ** 30,
    },
    {
      id: "negworker",
      available: true,
      os: "linux",
      cpu_percent: -15,
      memory_used_bytes: -1024,
      memory_total_bytes: 4 * 2 ** 30,
    },
    {
      id: "idle-worker",
      available: true,
      os: "macos",
      cpu_percent: 0.4,
      memory_used_bytes: 0,
      memory_total_bytes: 4 * 2 ** 30,
    },
  ];
  await withLaboratoryView(async (container) => {
    const workerCard = workerCardById(container, "gamma")!;
    const header = workerCard.querySelector<HTMLElement>(
      '[data-slot="worker-card-header"]',
    )!;
    expect(header.className).toContain("osdl:justify-between");
    expect(header.children).toHaveLength(2);

    const identitySide = header.children[0] as HTMLElement;
    const statusSide = header.children[1] as HTMLElement;
    expect(identitySide.dataset.slot).toBe("worker-card-identity");
    expect(statusSide.dataset.slot).toBe("worker-card-status");
    expect(identitySide.textContent).toContain("gamma");
    expect(identitySide.textContent).toContain("Linux");
    expect(identitySide.textContent).not.toContain("onlineBadge");
    expect(identitySide.querySelector("time")).toBeNull();
    expect(statusSide.textContent).toContain("onlineBadge");
    expect(statusSide.querySelector("time")).not.toBeNull();
    expect(statusSide.textContent).not.toContain("gamma");

    const osIconSlot = identitySide.querySelector<HTMLElement>(
      '[data-slot="worker-os-icon"]',
    )!;
    expect(osIconSlot).not.toBeNull();
    expect(osIconSlot.className).not.toContain("osdl:bg-");
    expect(osIconSlot.querySelector("svg")?.getAttribute("class")).toContain(
      "osdl:size-6",
    );
    expect(workerCard.querySelector("circle")).toBeNull();

    const badCard = workerCardById(container, "bad-telemetry")!;
    expect(badCard.textContent).toContain("—");
    expect(badCard.querySelector("circle")).toBeNull();
    expect(workerCard.className).toContain("osdl:@container/worker");
    expect(workerCard.innerHTML).toContain("osdl:@[320px]/worker:grid-cols-2");
    expect(workerLoadLevels(workerCard)).toEqual(["normal", "normal"]);
    expect(workerFillWidths(workerCard)).toEqual(["24%", "25%"]);

    expect(workerLoadLevels(badCard)).toEqual(["unavailable", "unavailable"]);
    expect(workerFillWidths(badCard)).toEqual(["0%", "0%"]);

    const negativeCard = workerCardById(container, "negworker")!;
    expect(negativeCard.textContent).not.toContain("-");
    expect(negativeCard.textContent).not.toContain("%");
    expect(negativeCard.textContent).toContain("—");
    expect(workerFillWidths(negativeCard)).toEqual(["0%", "0%"]);

    const idleCard = workerCardById(container, "idle-worker")!;
    expect(workerFillWidths(idleCard)).toEqual(["2%", "0%"]);
  });
});

it("renders accessible topology fallback entries grouped by parent worker and highlights warning/critical node load bars", async () => {
  inventory.devices = [
    {
      device_id: "gamma:sc9300",
      device_type: "prcxi.sc9300",
      description: "PRCXI",
      online: true,
      actions: [],
      last_status: null,
    },
    {
      device_id: "gamma:axis-x",
      device_type: "stepper_motor.laiyu_xyz.X",
      description: "Axis X",
      online: true,
      actions: [],
      last_status: null,
    },
    {
      device_id: "gamma:sensor",
      device_type: "custom.sensor",
      description: "Custom Sensor",
      online: false,
      actions: [],
      last_status: null,
    },
  ];
  inventory.workers = [
    {
      id: "gamma",
      available: true,
      os: "linux",
      cpu_percent: 75,
      memory_used_bytes: 95,
      memory_total_bytes: 100,
      sampled_at_ms: Date.UTC(2026, 11, 11, 8, 30, 0),
    },
    {
      id: "lab-ctl",
      available: false,
      os: "windows",
    },
  ];
  await withLaboratoryView(async (container) => {
    const sc9300Node = container.querySelector<HTMLElement>(
      '[data-topology-node="gamma:sc9300"]',
    )!;
    const axisNode = container.querySelector<HTMLElement>(
      '[data-topology-node="gamma:axis-x"]',
    )!;
    const sensorNode = container.querySelector<HTMLElement>(
      '[data-topology-node="gamma:sensor"]',
    )!;
    expect(sc9300Node.dataset.topologyParentWorker).toBe("gamma");
    expect(sc9300Node.textContent).toContain("PRCXI");
    expect(axisNode.dataset.topologyParentWorker).toBe("gamma");
    expect(axisNode.textContent).toContain("Axis X");
    expect(sensorNode.dataset.topologyParentWorker).toBe("gamma");
    expect(sensorNode.textContent).toContain("Custom Sensor");
    expect(
      container.querySelector('[data-topology-worker="gamma"]'),
    ).not.toBeNull();

    const gammaCard = workerCardById(container, "gamma")!;
    expect(workerLoadLevels(gammaCard)).toEqual(["warning", "critical"]);
    expect(workerFillWidths(gammaCard)).toEqual(["75%", "95%"]);

    const offlineCard = workerCardById(container, "lab-ctl")!;
    expect(offlineCard.textContent).toContain("offlineBadge");
    expect(workerLoadLevels(offlineCard)).toEqual([
      "unavailable",
      "unavailable",
    ]);
    expect(workerFillWidths(offlineCard)).toEqual(["0%", "0%"]);
  });
});

it("does not freeze untouched default breakpoints on edit and save", async () => {
  const sixColKey = `6:${DEFAULT_LAYOUT_ID}`;
  const writeSpy = vi.spyOn(dashboardSettings, "write");
  const writeManySpy = vi.spyOn(dashboardSettings, "writeMany");
  const resizeObserver = installMockResizeObserver();
  try {
    await withLaboratoryView(async (container) => {
      await clickLabel(container, "edit");
      await clickLabel(container, "save");
      expect(dashboardSettings.read(DEFAULT_LAYOUT_ID)).toBeUndefined();
      expect(writeSpy).not.toHaveBeenCalled();
      expect(writeManySpy).not.toHaveBeenCalled();

      await clickLabel(container, "edit");
      await clickLabel(panelById(container, "widget:summary")!, "remove");
      await resizeObserver.emitWidth(640);
      await clickLabel(container, "save");
      expect(dashboardSettings.read(DEFAULT_LAYOUT_ID)).toBeDefined();
      expect(dashboardSettings.read(sixColKey)).toBeUndefined();
      expect(writeManySpy).toHaveBeenCalledTimes(1);
    });
  } finally {
    resizeObserver.restore();
    writeSpy.mockRestore();
    writeManySpy.mockRestore();
  }
});

it("handles prototype-key layoutIds without crashing or dropping saved layouts", async () => {
  const entries: readonly LaboratoryEntry[] = [
    { id: "cam131", camera: { id: "cam131", description: "ScienceOL camera" } },
  ];
  for (const layoutId of ["toString", "__proto__"]) {
    settingsStore.clear();
    const renderOverview = () => (
      <LaboratoryDeviceOverview
        layoutId={layoutId}
        settings={dashboardSettings}
        entries={entries}
        onSelect={vi.fn()}
      />
    );
    await mountElement(renderOverview, async (container) => {
      await clickLabel(container, "edit");
      expect(panelById(container, "widget:summary")).not.toBeNull();
      await clickLabel(container, "save");
      expect(dashboardSettings.read(layoutId)).toBeUndefined();
      expect(panelById(container, "widget:summary")).not.toBeNull();

      await clickLabel(container, "edit");
      await clickLabel(panelById(container, "widget:summary")!, "remove");
      expect(dashboardSettings.read(layoutId)).toBeUndefined();
      await clickLabel(container, "save");

      const saved = dashboardSettings.read(layoutId);
      expect(saved).toBeDefined();
      expect(saved?.length).toBeGreaterThan(0);
      expect(saved?.some((panel) => panel.sourceId === "widget:summary")).toBe(
        false,
      );
      expect(Object.hasOwn(Object.prototype, "0")).toBe(false);
    });

    await mountElement(renderOverview, async (container) => {
      expect(panelById(container, "widget:summary")).toBeNull();
      expect(panelById(container, "cam131")).not.toBeNull();
    });
  }
});

it("stops removed camera playback on reset and clears paused state for removed panels", async () => {
  inventory.cameras.push({ id: "cam53", description: "Second camera" });
  dashboardSettings.write(DEFAULT_LAYOUT_ID, [
    { sourceId: "cam131", grid: { x: 0, y: 0, w: 6, h: 5 } },
    { sourceId: "cam53", grid: { x: 6, y: 0, w: 6, h: 5 } },
  ]);
  await withLaboratoryView(async (container) => {
    const secondCameraPanel = panelById(container, "cam53")!;
    expect(secondCameraPanel.querySelector("video")).not.toBeNull();
    await clickLabel(secondCameraPanel, "stopWatching");
    expect(secondCameraPanel.querySelector("video")).toBeNull();

    await clickLabel(container, "edit");
    await clickLabel(container, "resetLayout");
    expect(panelById(container, "cam53")).toBeNull();
    expect(
      panelById(container, "cam131")?.querySelector("video"),
    ).not.toBeNull();

    await clickLabel(container, "cancel");
    expect(panelById(container, "cam53")).not.toBeNull();
    expect(
      panelById(container, "cam53")?.querySelector("video"),
    ).not.toBeNull();
  });
});

it("propagates viewport visibility to topology animation state and pauses camera playback without SMIL or blur filters when hidden or offscreen", async () => {
  const observer = installMockIntersectionObserver();
  let visible = true;
  let active = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const queryClient = createTestQueryClient();
  const renderView = () =>
    act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <ViewActiveProvider visible={visible} active={active}>
            <LaboratoryView
              dashboardSettings={dashboardSettings}
              cameraViewSettings={cameraViewSettings}
            />
          </ViewActiveProvider>
        </QueryClientProvider>,
      ),
    );
  try {
    await renderView();
    const topologyRoot = container.querySelector<HTMLElement>(
      '[data-slot="laboratory-topology"]',
    )!;
    expect(topologyRoot).not.toBeNull();
    expect(
      topologyRoot.querySelectorAll("animate, animateTransform, animateMotion"),
    ).toHaveLength(0);
    expect(topologyRoot.querySelector('[data-slot="radar-sweep"]')).toBeNull();
    expect(topologyRoot.innerHTML).not.toContain("backdrop-blur");
    expect(topologyRoot.innerHTML).not.toContain("osdl:blur-md");
    expect(topologyRoot.innerHTML).not.toContain("drop-shadow");

    const cameraPanel = panelById(container, "cam131")!;
    expect(cameraPanel.innerHTML).not.toContain("backdrop-blur");

    const cameraViewport = cameraPanel.querySelector<HTMLElement>(
      '[data-slot="camera-playback-viewport"]',
    )!;

    expect(topologyRoot.dataset.animationsActive).toBe("false");
    expect(inventory.playback).toHaveBeenLastCalledWith(null);

    await act(() => observer.emit(true, 600, 300, topologyRoot));
    await act(() => observer.emit(true, 400, 240, cameraViewport));
    expect(topologyRoot.dataset.animationsActive).toBe("true");
    expect(inventory.playback).toHaveBeenLastCalledWith("cam131");

    active = false;
    await renderView();
    expect(topologyRoot.dataset.animationsActive).toBe("true");
    expect(inventory.playback).toHaveBeenLastCalledWith("cam131");

    visible = false;
    await renderView();
    expect(topologyRoot.dataset.animationsActive).toBe("false");
    expect(inventory.playback).toHaveBeenLastCalledWith(null);
    expect(observer.activeTargetCount).toBe(0);

    visible = true;
    active = true;
    await renderView();
    expect(topologyRoot.dataset.animationsActive).toBe("false");
    expect(inventory.playback).toHaveBeenLastCalledWith(null);
    await act(() => observer.emit(true, 600, 300, topologyRoot));
    await act(() => observer.emit(true, 400, 240, cameraViewport));
    expect(topologyRoot.dataset.animationsActive).toBe("true");
    expect(inventory.playback).toHaveBeenLastCalledWith("cam131");

    await act(() => observer.emit(false, 600, 300, topologyRoot));
    await act(() => observer.emit(false, 400, 240, cameraViewport));
    expect(topologyRoot.dataset.animationsActive).toBe("false");
    expect(inventory.playback).toHaveBeenLastCalledWith(null);

    await act(() => observer.emit(true, 600, 300, topologyRoot));
    await act(() => observer.emit(true, 400, 240, cameraViewport));
    expect(topologyRoot.dataset.animationsActive).toBe("true");
    expect(inventory.playback).toHaveBeenLastCalledWith("cam131");

    await act(() => setDocumentVisibilityState("hidden"));
    expect(topologyRoot.dataset.animationsActive).toBe("false");
    expect(inventory.playback).toHaveBeenLastCalledWith(null);
    expect(observer.activeTargetCount).toBe(0);

    await act(() => setDocumentVisibilityState("visible"));
    expect(inventory.playback).toHaveBeenLastCalledWith(null);
    await act(() => observer.emit(true, 600, 300, topologyRoot));
    await act(() => observer.emit(true, 400, 240, cameraViewport));
    expect(topologyRoot.dataset.animationsActive).toBe("true");
    expect(inventory.playback).toHaveBeenLastCalledWith("cam131");
  } finally {
    setDocumentVisibilityState("visible");
    observer.restore();
    await act(() => root.unmount());
    queryClient.clear();
  }
});
