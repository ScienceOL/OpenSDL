// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HubTopologyNode, WorkerTopologyNode } from "../laboratoryTopologyLayout";
import { workerNodeId } from "../laboratoryTopologyLayout";
import {
  createFallbackControlPlaneTexture,
  createHubLabelTexture,
  createWorkerBadgeTexture,
} from "./topologySprites";
import {
  buildSampleTopologyLayout,
  createFakeCanvasContext,
  SAMPLE_TOPOLOGY_ENTRIES,
} from "./topologyTestFixtures";
import { resolveTopologyThemePalette } from "./topologyTheme";

const originalCanvasGetContext = HTMLCanvasElement.prototype.getContext;
let latestCanvasContext: ReturnType<typeof createFakeCanvasContext> | null =
  null;

beforeEach(() => {
  latestCanvasContext = null;
  HTMLCanvasElement.prototype.getContext = vi.fn(() => {
    latestCanvasContext = createFakeCanvasContext();
    return latestCanvasContext;
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalCanvasGetContext;
});

type Point2d = readonly [number, number];

function isSimpleConvexQuad(vertices: readonly Point2d[]): boolean {
  if (vertices.length !== 4) return false;
  let windingSign = 0;
  for (let vertexIndex = 0; vertexIndex < 4; vertexIndex += 1) {
    const current = vertices[vertexIndex];
    const next = vertices[(vertexIndex + 1) % 4];
    const afterNext = vertices[(vertexIndex + 2) % 4];
    const firstEdgeX = next[0] - current[0];
    const firstEdgeY = next[1] - current[1];
    const secondEdgeX = afterNext[0] - next[0];
    const secondEdgeY = afterNext[1] - next[1];
    const cross = firstEdgeX * secondEdgeY - firstEdgeY * secondEdgeX;
    if (cross === 0) return false;
    const currentSign = cross > 0 ? 1 : -1;
    if (windingSign === 0) {
      windingSign = currentSign;
    } else if (windingSign !== currentSign) {
      return false;
    }
  }
  return true;
}

describe("topologySprites control plane textures", () => {
  it("draws isometric control-plane server with 4 drive bays, convex faces, theme repaint, and null headless fallback", () => {
    const darkPalette = resolveTopologyThemePalette(true, "physical");
    const lightPalette = resolveTopologyThemePalette(false, "physical");
    const capturedPolygons: Point2d[][] = [];
    let currentPolygon: Point2d[] | null = null;
    const arcColors: string[] = [];
    const fillStyles: string[] = [];

    HTMLCanvasElement.prototype.getContext = vi.fn(() => {
      const ctx = createFakeCanvasContext();
      ctx.moveTo = vi.fn((coordX: number, coordY: number) => {
        currentPolygon = [[coordX, coordY]];
      });
      ctx.lineTo = vi.fn((coordX: number, coordY: number) => {
        currentPolygon?.push([coordX, coordY]);
      });
      ctx.closePath = vi.fn(() => {
        if (currentPolygon && currentPolygon.length === 4) {
          capturedPolygons.push(currentPolygon);
        }
        currentPolygon = null;
      });
      ctx.arc = vi.fn(() => {
        arcColors.push(String(ctx.fillStyle));
      });
      ctx.fill = vi.fn(() => {
        fillStyles.push(String(ctx.fillStyle));
      });
      latestCanvasContext = ctx;
      return ctx;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const asset = createFallbackControlPlaneTexture(darkPalette, 4)!;
    expect(asset).not.toBeNull();
    expect(asset.canvas.width).toBe(256);
    expect(asset.canvas.height).toBe(256);
    expect(capturedPolygons).toHaveLength(2);
    for (const quad of capturedPolygons) {
      expect(isSimpleConvexQuad(quad)).toBe(true);
    }
    expect(arcColors).toHaveLength(4);
    expect(arcColors.every((color) => color === darkPalette.hubAccent)).toBe(
      true,
    );
    expect(fillStyles).toContain("#131e32");

    arcColors.length = 0;
    fillStyles.length = 0;
    const versionBefore = asset.texture.version;
    asset.repaint(lightPalette);
    expect(asset.texture.version).toBeGreaterThan(versionBefore);
    expect(arcColors).toHaveLength(4);
    expect(arcColors.every((color) => color === lightPalette.hubAccent)).toBe(
      true,
    );
    expect(fillStyles).toContain("#e2e8f0");
    asset.texture.dispose();

    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => null,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    expect(createFallbackControlPlaneTexture(darkPalette, 4)).toBeNull();
  });

  it("renders co-hosted Hub label (512x248) with non-overlapping CP pill, shrunk load metrics, warn/critical borders, offline banner, and footer", () => {
    const palette = resolveTopologyThemePalette(true, "physical");
    const renderedTexts: Array<{
      readonly text: string;
      readonly coordX: number;
      readonly coordY: number;
      readonly align: string;
      readonly font: string;
      readonly color: string;
    }> = [];
    const strokeColors: string[] = [];
    const pillRects: Array<{
      readonly left: number;
      readonly width: number;
      readonly top: number;
      readonly height: number;
    }> = [];

    HTMLCanvasElement.prototype.getContext = vi.fn(() => {
      const ctx = createFakeCanvasContext();
      ctx.fillText = vi.fn(
        (text: string, coordX: number, coordY: number) => {
          renderedTexts.push({
            text,
            coordX,
            coordY,
            align: ctx.textAlign,
            font: ctx.font,
            color: String(ctx.fillStyle),
          });
        },
      );
      ctx.stroke = vi.fn(() => {
        strokeColors.push(String(ctx.strokeStyle));
      });
      ctx.roundRect = vi.fn(
        (left: number, top: number, width: number, height: number) => {
          pillRects.push({ left, top, width, height });
        },
      );
      latestCanvasContext = ctx;
      return ctx;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const buildCoHostedHub = (overrides: {
      readonly id: string;
      readonly available: boolean;
      readonly cpu_percent?: number;
      readonly memory_used_bytes?: number;
      readonly memory_total_bytes?: number;
    }): HubTopologyNode => {
      const layout = buildSampleTopologyLayout(
        [
          {
            id: overrides.id,
            available: overrides.available,
            os: "ubuntu",
            control_plane: true,
            cpu_percent: overrides.cpu_percent,
            memory_used_bytes: overrides.memory_used_bytes,
            memory_total_bytes: overrides.memory_total_bytes,
          },
        ],
        SAMPLE_TOPOLOGY_ENTRIES.slice(0, 2),
        "physical",
      );
      return layout.nodeById.get("hub") as HubTopologyNode;
    };

    const criticalNode = buildCoHostedHub({
      id: "very-long-control-plane-host-identifier-alpha-01",
      available: true,
      cpu_percent: 96,
      memory_used_bytes: 15 * 2 ** 30,
      memory_total_bytes: 16 * 2 ** 30,
    });
    const asset = createHubLabelTexture(
      criticalNode,
      "2/2 online",
      false,
      palette,
      4,
    )!;
    expect(asset.canvas.width).toBe(512);
    expect(asset.canvas.height).toBe(248);
    expect(asset.aspect).toBeCloseTo(512 / 248, 4);
    expect(strokeColors[0]).toBe(palette.badgeCriticalBorder);

    const row1Texts = renderedTexts.filter((item) => item.coordY >= 60 && item.coordY <= 68);
    const osTagItem = row1Texts.find((item) => item.align === "right")!;
    const hostNameItem = row1Texts.find((item) => item.align === "left")!;
    const pillItem = row1Texts.find((item) => item.align === "center")!;
    expect(osTagItem.text).toBe("Ubuntu");
    expect(hostNameItem.text.endsWith("…")).toBe(true);
    expect(pillItem.text).toBe("CP");

    const pillRect = pillRects.find(
      (rect) => rect.width < 120 && rect.height < 40,
    )!;
    expect(pillRect).toBeDefined();
    const osTagWidth = osTagItem.text.length * 24 * 0.62;
    const osTagLeft = osTagItem.coordX - osTagWidth;
    expect(pillRect.left + pillRect.width).toBeLessThanOrEqual(osTagLeft);

    const row2Texts = renderedTexts.filter((item) => item.coordY === 134);
    expect(row2Texts.map((item) => item.text).join("")).toContain("CPU ");
    expect(row2Texts.map((item) => item.text).join("")).toContain("Memory ");
    expect(row2Texts.some((item) => item.color === palette.cpuHot)).toBe(true);
    const metricFontSize = Number(/(\d+)px/.exec(row2Texts[0].font)?.[1] ?? 0);
    expect(metricFontSize).toBeGreaterThanOrEqual(20);

    const footerTexts = renderedTexts.filter((item) => item.coordY === 208);
    const footerCombined = footerTexts.map((item) => item.text).join("");
    expect(footerCombined).toContain("Lab 516");
    expect(footerCombined).toContain("● 2/2 online");

    renderedTexts.length = 0;
    strokeColors.length = 0;
    const offlineNode = buildCoHostedHub({
      id: "gamma",
      available: false,
    });
    asset.repaint(offlineNode, "0/2 online", false, palette);
    expect(strokeColors[0]).toBe(palette.badgeWarnBorder);
    const offlineRow2 = renderedTexts.filter((item) => item.coordY === 134);
    expect(offlineRow2).toHaveLength(1);
    expect(offlineRow2[0].text).toBe("Worker offline");
    expect(offlineRow2[0].color).toBe(palette.cpuWarn);

    renderedTexts.length = 0;
    strokeColors.length = 0;
    const onlineNoLoadNode = buildCoHostedHub({
      id: "gamma",
      available: true,
    });
    asset.repaint(onlineNoLoadNode, "2/2 online", false, palette);
    const subtitleRow2 = renderedTexts.filter((item) => item.coordY === 134);
    expect(subtitleRow2).toHaveLength(1);
    expect(subtitleRow2[0].text).toBe(onlineNoLoadNode.controlPlaneHost!.subtitle);
    expect(subtitleRow2[0].color).toBe(palette.labelSubtext);
    asset.texture.dispose();
  });

  it("renders dedicated physical Hub label (512x156) with Control Plane pill and virtual Hub label (512x128)", () => {
    const palette = resolveTopologyThemePalette(true, "physical");
    const dedicatedLayout = buildSampleTopologyLayout(
      [],
      SAMPLE_TOPOLOGY_ENTRIES,
      "physical",
    );
    const dedicatedHub = dedicatedLayout.nodeById.get("hub") as HubTopologyNode;
    const dedicatedAsset = createHubLabelTexture(
      dedicatedHub,
      "3/4 online",
      false,
      palette,
      4,
    )!;
    expect(dedicatedAsset.canvas.width).toBe(512);
    expect(dedicatedAsset.canvas.height).toBe(156);
    const dedicatedTexts = latestCanvasContext!.fillText.mock.calls.map((call) =>
      String(call[0]),
    );
    expect(dedicatedTexts).toContain("Lab 516");
    expect(dedicatedTexts).toContain("Control Plane");
    expect(dedicatedTexts).toContain("● 3/4 online");
    dedicatedAsset.texture.dispose();

    const virtualLayout = buildSampleTopologyLayout(
      [],
      SAMPLE_TOPOLOGY_ENTRIES,
      "virtual",
    );
    const virtualHub = virtualLayout.nodeById.get("hub") as HubTopologyNode;
    const virtualAsset = createHubLabelTexture(
      virtualHub,
      "3/4 online",
      false,
      resolveTopologyThemePalette(true, "virtual"),
      4,
    )!;
    expect(virtualAsset.canvas.width).toBe(512);
    expect(virtualAsset.canvas.height).toBe(128);
    const virtualTexts = latestCanvasContext!.fillText.mock.calls.map((call) =>
      String(call[0]),
    );
    expect(virtualTexts).not.toContain("Control Plane");
    virtualAsset.texture.dispose();
  });

  it("renders HA control-plane pill on worker badges without colliding with long worker IDs or OS tags", () => {
    const palette = resolveTopologyThemePalette(true, "physical");
    const renderedTexts: Array<{
      readonly text: string;
      readonly coordX: number;
      readonly coordY: number;
      readonly align: string;
      readonly font: string;
    }> = [];
    const roundedRects: Array<{
      readonly left: number;
      readonly width: number;
      readonly height: number;
    }> = [];

    HTMLCanvasElement.prototype.getContext = vi.fn(() => {
      const ctx = createFakeCanvasContext();
      ctx.fillText = vi.fn(
        (text: string, coordX: number, coordY: number) => {
          renderedTexts.push({
            text,
            coordX,
            coordY,
            align: ctx.textAlign,
            font: ctx.font,
          });
        },
      );
      ctx.roundRect = vi.fn(
        (left: number, _top: number, width: number, height: number) => {
          roundedRects.push({ left, width, height });
        },
      );
      latestCanvasContext = ctx;
      return ctx;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const haLayout = buildSampleTopologyLayout(
      [
        {
          id: "super-long-ha-control-plane-worker-node-primary",
          available: true,
          os: "ubuntu",
          control_plane: true,
          cpu_percent: 32,
        },
        {
          id: "ha-cp-secondary",
          available: true,
          os: "macos",
          control_plane: true,
        },
      ],
      [],
      "physical",
    );
    const cpWorker = haLayout.nodeById.get(
      workerNodeId("super-long-ha-control-plane-worker-node-primary"),
    ) as WorkerTopologyNode;
    expect(cpWorker.isControlPlane).toBe(true);

    const asset = createWorkerBadgeTexture(cpWorker, false, palette, 4)!;
    const headerTexts = renderedTexts.filter((item) => item.coordY >= 86 && item.coordY <= 94);
    const osTagItem = headerTexts.find((item) => item.align === "right")!;
    const workerNameItem = headerTexts.find((item) => item.align === "left")!;
    const pillItem = headerTexts.find((item) => item.align === "center")!;
    expect(osTagItem.text).toBe("Ubuntu");
    expect(workerNameItem.text.endsWith("…")).toBe(true);
    expect(pillItem.text).toBe("CP");

    const pillRect = roundedRects.find(
      (rect) => rect.width < 120 && rect.height < 42,
    )!;
    expect(pillRect).toBeDefined();
    const workerNameFontSize = Number(
      /(\d+)px/.exec(workerNameItem.font)?.[1] ?? 0,
    );
    const osTagFontSize = Number(/(\d+)px/.exec(osTagItem.font)?.[1] ?? 0);
    expect(osTagFontSize).toBe(30);
    const workerNameWidth = workerNameItem.text.length * workerNameFontSize * 0.62;
    const osTagWidth = osTagItem.text.length * osTagFontSize * 0.62;
    expect(workerNameItem.coordX + workerNameWidth).toBeLessThanOrEqual(
      pillRect.left,
    );
    expect(pillRect.left + pillRect.width).toBeLessThanOrEqual(
      osTagItem.coordX - osTagWidth,
    );
    asset.texture.dispose();
  });

  it("keeps Japanese control-plane pills and Windows OS tags non-overlapping across compact/full and clamps long dedicated Hub pills", () => {
    const palette = resolveTopologyThemePalette(true, "physical");
    const renderedTexts: Array<{
      readonly text: string;
      readonly coordX: number;
      readonly coordY: number;
      readonly align: string;
      readonly font: string;
    }> = [];
    const roundedRects: Array<{
      readonly left: number;
      readonly width: number;
      readonly height: number;
    }> = [];

    HTMLCanvasElement.prototype.getContext = vi.fn(() => {
      const ctx = createFakeCanvasContext();
      ctx.fillText = vi.fn(
        (text: string, coordX: number, coordY: number) => {
          renderedTexts.push({
            text,
            coordX,
            coordY,
            align: ctx.textAlign,
            font: ctx.font,
          });
        },
      );
      ctx.roundRect = vi.fn(
        (left: number, _top: number, width: number, height: number) => {
          roundedRects.push({ left, width, height });
        },
      );
      latestCanvasContext = ctx;
      return ctx;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const haLayout = buildSampleTopologyLayout(
      [
        {
          id: "windows-primary-control-plane-host-node-01",
          available: true,
          os: "windows",
          control_plane: true,
          cpu_percent: 45,
        },
        {
          id: "windows-secondary-cp",
          available: true,
          os: "windows",
          control_plane: true,
        },
      ],
      [],
      "physical",
    );
    const baseWorker = haLayout.nodeById.get(
      workerNodeId("windows-primary-control-plane-host-node-01"),
    ) as WorkerTopologyNode;
    const jaWorker: WorkerTopologyNode = {
      ...baseWorker,
      controlPlaneShortLabel: "主制御",
    };

    for (const compactMode of [false, true]) {
      renderedTexts.length = 0;
      roundedRects.length = 0;
      const workerAsset = createWorkerBadgeTexture(
        jaWorker,
        compactMode,
        palette,
        4,
      )!;
      const headerTexts = renderedTexts.filter(
        (item) => item.coordY >= 86 && item.coordY <= 94,
      );
      const osTagItem = headerTexts.find((item) => item.align === "right")!;
      const workerNameItem = headerTexts.find((item) => item.align === "left")!;
      const pillItem = headerTexts.find((item) => item.align === "center")!;
      expect(osTagItem.text).toBe(compactMode ? "WIN" : "Windows");
      expect(pillItem.text).toBe("主制御");
      const pillRect = roundedRects.find(
        (rect) => rect.width < 200 && rect.height < 42,
      )!;
      expect(pillRect).toBeDefined();
      const nameFontSize = Number(
        /(\d+)px/.exec(workerNameItem.font)?.[1] ?? 0,
      );
      const tagFontSize = Number(/(\d+)px/.exec(osTagItem.font)?.[1] ?? 0);
      const nameWidth = workerNameItem.text.length * nameFontSize * 0.62;
      const tagWidth = osTagItem.text.length * tagFontSize * 0.62;
      expect(workerNameItem.coordX + nameWidth).toBeLessThanOrEqual(
        pillRect.left,
      );
      expect(pillRect.left + pillRect.width).toBeLessThanOrEqual(
        osTagItem.coordX - tagWidth,
      );
      workerAsset.texture.dispose();
    }

    renderedTexts.length = 0;
    roundedRects.length = 0;
    const dedicatedLayout = buildSampleTopologyLayout(
      [],
      SAMPLE_TOPOLOGY_ENTRIES,
      "physical",
    );
    const dedicatedHub: HubTopologyNode = {
      ...(dedicatedLayout.nodeById.get("hub") as HubTopologyNode),
      controlPlaneLabel:
        "Extremely Long Localized Control Plane Cluster Management Banner Title",
    };
    const dedicatedAsset = createHubLabelTexture(
      dedicatedHub,
      "3/4 online",
      false,
      palette,
      4,
    )!;
    const dedicatedPillRect = roundedRects.find((rect) => rect.height < 40)!;
    expect(dedicatedPillRect).toBeDefined();
    expect(dedicatedPillRect.width).toBeLessThanOrEqual(512 - 64);
    expect(dedicatedPillRect.left).toBeGreaterThanOrEqual(32);
    expect(dedicatedPillRect.left + dedicatedPillRect.width).toBeLessThanOrEqual(
      512 - 32,
    );
    const dedicatedPillText = renderedTexts.find(
      (item) => item.coordY >= 86 && item.coordY <= 91,
    )!;
    expect(dedicatedPillText.text.endsWith("…")).toBe(true);
    dedicatedAsset.texture.dispose();
  });
});
