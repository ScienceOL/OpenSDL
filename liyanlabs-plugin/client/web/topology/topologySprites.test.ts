// @vitest-environment jsdom
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OsdlWorkerOs } from "../../shared/contract";
import type { LaboratoryEntry } from "../../shared/core/laboratoryDevices";
import { entryNodeId, workerNodeId } from "../laboratoryTopologyLayout";
import {
  createTopologyImageCache,
  getCanvas2dContext,
} from "./topologyResources";
import {
  createDeviceLabelTexture,
  createFallbackDeviceIconTexture,
  createFallbackWorkerHostTexture,
  createHaloTexture,
  createHubLabelTexture,
  createVirtualHubIconTexture,
  createWorkerBadgeTexture,
} from "./topologySprites";
import {
  buildSampleTopologyLayout,
  createFakeCanvasContext,
  installMockImage,
  SAMPLE_TOPOLOGY_WORKERS,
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

function averageHexLuminance(
  styles: readonly string[],
  excludedColor: string,
): number {
  const hexStyles = styles.filter(
    (style) => style !== excludedColor && /^#[0-9a-f]{6}$/i.test(style),
  );
  expect(hexStyles.length).toBeGreaterThan(0);
  const total = hexStyles.reduce((sum, hex) => {
    const red = Number.parseInt(hex.slice(1, 3), 16);
    const green = Number.parseInt(hex.slice(3, 5), 16);
    const blue = Number.parseInt(hex.slice(5, 7), 16);
    return sum + 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }, 0);
  return total / hexStyles.length;
}

function buildEntryNode(entry: LaboratoryEntry) {
  const layout = buildSampleTopologyLayout(SAMPLE_TOPOLOGY_WORKERS, [entry]);
  const node = layout.nodeById.get(entryNodeId(entry.id))!;
  if (node.kind !== "device" && node.kind !== "camera") {
    throw new Error(`Expected entry node for ${entry.id}`);
  }
  return node;
}

describe("topologySprites", () => {
  it("renders compact worker OS tags across OS variants, clips localized metrics, and reuses the stored context on repaint", () => {
    const palette = resolveTopologyThemePalette(true, "physical");
    const getContextSpy = HTMLCanvasElement.prototype
      .getContext as unknown as ReturnType<typeof vi.fn>;
    const compactCases: readonly {
      readonly os: OsdlWorkerOs | undefined;
      readonly expectedTag: string | null;
    }[] = [
      { os: "windows", expectedTag: "WIN" },
      { os: "ubuntu", expectedTag: "UBU" },
      { os: "linux", expectedTag: "LNX" },
      { os: "macos", expectedTag: "MAC" },
      { os: undefined, expectedTag: null },
    ];

    for (const testCase of compactCases) {
      const layout = buildSampleTopologyLayout([
        {
          id: "worker-os",
          available: true,
          os: testCase.os,
          cpu_percent: 35,
          memory_used_bytes: 400,
          memory_total_bytes: 1000,
        },
      ]);
      const node = layout.nodeById.get(workerNodeId("worker-os"))!;
      if (node.kind !== "worker") throw new Error("Expected worker node");
      const asset = createWorkerBadgeTexture(node, true, palette, 4)!;
      expect(asset).not.toBeNull();
      const drawnTexts = latestCanvasContext!.fillText.mock.calls.map(
        ([text]) => String(text),
      );
      if (testCase.expectedTag) {
        expect(drawnTexts).toContain(testCase.expectedTag);
      } else {
        expect(drawnTexts).not.toContain("WIN");
        expect(drawnTexts).not.toContain("UBU");
        expect(drawnTexts).not.toContain("LNX");
        expect(drawnTexts).not.toContain("MAC");
      }
      asset.texture.dispose();
    }

    const strokeStylesOnStroke: string[] = [];
    const trackedContext = createFakeCanvasContext();
    trackedContext.stroke.mockImplementation(() => {
      strokeStylesOnStroke.push(trackedContext.strokeStyle);
    });
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => trackedContext,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const trackedGetContextSpy = HTMLCanvasElement.prototype
      .getContext as unknown as ReturnType<typeof vi.fn>;

    const warningLayout = buildSampleTopologyLayout([
      {
        id: "gamma",
        available: true,
        os: "ubuntu",
        cpu_percent: 75,
        memory_used_bytes: 500,
        memory_total_bytes: 1000,
      },
    ]);
    const warningWorker = warningLayout.nodeById.get(workerNodeId("gamma"))!;
    if (warningWorker.kind !== "worker") throw new Error("Expected worker");

    const badgeAsset = createWorkerBadgeTexture(
      warningWorker,
      false,
      palette,
      4,
    )!;
    expect(badgeAsset.context).toBe(trackedContext);
    expect(trackedGetContextSpy).toHaveBeenCalledTimes(1);
    expect(strokeStylesOnStroke[0]).toBe(palette.badgeWarnBorder);
    const gradientStops = trackedContext.createLinearGradient.mock.results[0]
      .value.addColorStop.mock.calls as [number, string][];
    expect(gradientStops[0]).toEqual([0, "rgba(0, 0, 0, 0)"]);
    expect(gradientStops[2]).toEqual([1, "rgba(0, 0, 0, 0)"]);

    const criticalLayout = buildSampleTopologyLayout([
      {
        id: "gamma",
        available: true,
        os: "ubuntu",
        cpu_percent: 99.9,
        memory_used_bytes: 999,
        memory_total_bytes: 1000,
      },
    ]);
    const criticalWorker = criticalLayout.nodeById.get(workerNodeId("gamma"))!;
    if (criticalWorker.kind !== "worker") throw new Error("Expected worker");
    const localizedCriticalWorker = {
      ...criticalWorker,
      cpuTitle: "CPU",
      memoryTitle: "内存",
    };

    strokeStylesOnStroke.length = 0;
    trackedContext.fillText.mockClear();
    trackedContext.clip.mockClear();
    const versionBeforeRepaint = badgeAsset.texture.version;
    badgeAsset.repaint(localizedCriticalWorker, false, palette);
    expect(trackedGetContextSpy).toHaveBeenCalledTimes(1);
    expect(badgeAsset.texture.version).toBeGreaterThan(versionBeforeRepaint);
    expect(strokeStylesOnStroke[0]).toBe(palette.badgeCriticalBorder);
    expect(trackedContext.clip).toHaveBeenCalledTimes(1);

    const maxRightEdge = 512 - 12 - 24;
    const metricsFillCalls = trackedContext.fillText.mock.calls.filter(
      ([, , rowY]) => rowY === 172,
    );
    expect(metricsFillCalls.length).toBeGreaterThanOrEqual(4);
    expect(metricsFillCalls.some(([text]) => String(text) === "内存 ")).toBe(
      true,
    );
    const finalCall = metricsFillCalls[metricsFillCalls.length - 1];
    expect(
      Number(finalCall[1]) +
        trackedContext.measureText(String(finalCall[0])).width,
    ).toBeLessThanOrEqual(maxRightEdge + 1);

    const offlineLayout = buildSampleTopologyLayout([
      { id: "gamma", available: false, os: "windows" },
    ]);
    const offlineWorker = offlineLayout.nodeById.get(workerNodeId("gamma"))!;
    if (offlineWorker.kind !== "worker") throw new Error("Expected worker");
    strokeStylesOnStroke.length = 0;
    trackedContext.fillText.mockClear();
    badgeAsset.repaint(offlineWorker, false, palette);
    expect(trackedGetContextSpy).toHaveBeenCalledTimes(1);
    expect(strokeStylesOnStroke[0]).toBe(palette.badgeOfflineBorder);
    expect(
      trackedContext.fillText.mock.calls.some(
        ([text]) => String(text) === offlineWorker.subtitle,
      ),
    ).toBe(true);
    badgeAsset.texture.dispose();
    expect(getContextSpy).toHaveBeenCalled();
  });

  it("renders device labels with subtitle in full mode, hides subtitle in compact mode, and truncates long labels", () => {
    const lightPalette = resolveTopologyThemePalette(false, "physical");
    const entryNode = buildEntryNode({
      id: "gamma:long-device",
      device: {
        device_id: "gamma:long-device",
        device_type: "custom.sensor",
        description:
          "Ultra Long Precision Liquid Handling Analytical Workstation 9000",
        online: true,
        actions: [],
        last_status: null,
      },
    });
    const labelContext = createFakeCanvasContext();
    const getContextMock = vi.fn(() => labelContext);
    HTMLCanvasElement.prototype.getContext =
      getContextMock as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const labelAsset = createDeviceLabelTexture(
      entryNode,
      false,
      lightPalette,
      4,
    )!;
    expect(labelAsset.context).toBe(labelContext);
    expect(getContextMock).toHaveBeenCalledTimes(1);
    expect(labelContext.stroke).toHaveBeenCalledTimes(1);
    const fullTexts = labelContext.fillText.mock.calls.map(([text]) =>
      String(text),
    );
    expect(fullTexts[0].endsWith("…")).toBe(true);
    expect(fullTexts.length).toBe(2);

    labelContext.fillText.mockClear();
    labelAsset.repaint(entryNode, true, lightPalette);
    expect(getContextMock).toHaveBeenCalledTimes(1);
    const compactTexts = labelContext.fillText.mock.calls.map(([text]) =>
      String(text),
    );
    expect(compactTexts).toHaveLength(1);
    expect(compactTexts[0].endsWith("…")).toBe(true);
    labelAsset.texture.dispose();
  });

  it("renders hub labels, virtual hub icons, and falls back to quadraticCurveTo when roundRect is absent", () => {
    const darkVirtualPalette = resolveTopologyThemePalette(true, "virtual");
    const lightVirtualPalette = resolveTopologyThemePalette(false, "virtual");
    const fallbackContext = createFakeCanvasContext();
    const contextWithoutRoundRect = {
      ...fallbackContext,
      roundRect: undefined,
    };
    const fillStylesOnText: string[] = [];
    contextWithoutRoundRect.fillText.mockImplementation(() => {
      fillStylesOnText.push(contextWithoutRoundRect.fillStyle);
    });
    const getContextMock = vi.fn(() => contextWithoutRoundRect);
    HTMLCanvasElement.prototype.getContext =
      getContextMock as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const layout = buildSampleTopologyLayout(
      SAMPLE_TOPOLOGY_WORKERS,
      undefined,
      "virtual",
    );
    const hubNode = layout.nodes[0];
    if (hubNode.kind !== "hub") throw new Error("Expected hub node");

    const hubLabelAsset = createHubLabelTexture(
      hubNode,
      "3/4 online",
      false,
      darkVirtualPalette,
      4,
    )!;
    expect(getContextMock).toHaveBeenCalledTimes(1);
    expect(contextWithoutRoundRect.quadraticCurveTo).toHaveBeenCalledTimes(4);
    expect(fillStylesOnText[1]).toBe(darkVirtualPalette.deviceDotOnline);

    fillStylesOnText.length = 0;
    hubLabelAsset.repaint(
      { ...hubNode, onlineCount: 0, totalCount: 4 },
      "0/4 online",
      true,
      lightVirtualPalette,
    );
    expect(getContextMock).toHaveBeenCalledTimes(1);
    expect(fillStylesOnText[1]).toBe(lightVirtualPalette.offlineDot);
    hubLabelAsset.texture.dispose();

    const virtualIconAsset = createVirtualHubIconTexture(
      darkVirtualPalette,
      4,
    )!;
    expect(getContextMock).toHaveBeenCalledTimes(2);
    const versionBefore = virtualIconAsset.texture.version;
    virtualIconAsset.repaint(lightVirtualPalette);
    expect(getContextMock).toHaveBeenCalledTimes(2);
    expect(virtualIconAsset.texture.version).toBeGreaterThan(versionBefore);
    virtualIconAsset.texture.dispose();
  });

  it("renders fallback device icons for axis, Manufacturer.shortName, camera, and generic device, and returns null without 2D canvas", () => {
    const palette = resolveTopologyThemePalette(true, "physical");
    const manufacturerCases: readonly {
      readonly entry: LaboratoryEntry;
      readonly expectedText: string;
    }[] = [
      {
        entry: {
          id: "gamma:axis-x",
          device: {
            device_id: "gamma:axis-x",
            device_type: "stepper_motor.laiyu_xyz.X",
            description: "Axis X",
            online: true,
            actions: [],
            last_status: null,
          },
        },
        expectedText: "X",
      },
      {
        entry: {
          id: "gamma:elite",
          device: {
            device_id: "gamma:elite",
            device_type: "elite.es66",
            description: "Elite ES66",
            online: true,
            actions: [],
            last_status: null,
          },
        },
        expectedText: "ELITE",
      },
      {
        entry: {
          id: "gamma:jlm",
          device: {
            device_id: "gamma:jlm",
            device_type: "jialeme.qpcr",
            description: "qPCR",
            online: true,
            actions: [],
            last_status: null,
          },
        },
        expectedText: "JLM",
      },
      {
        entry: {
          id: "gamma:orbbec",
          device: {
            device_id: "gamma:orbbec",
            device_type: "v4l2.depth_camera",
            description: "Orbbec Gemini 335",
            online: true,
            actions: [],
            last_status: null,
          },
        },
        expectedText: "ORBBEC",
      },
      {
        entry: {
          id: "gamma:prcxi",
          device: {
            device_id: "gamma:prcxi",
            device_type: "prcxi.sc9300",
            description: "Pipetting Station",
            online: true,
            actions: [],
            last_status: null,
          },
        },
        expectedText: "PRCXI",
      },
    ];

    for (const testCase of manufacturerCases) {
      const asset = createFallbackDeviceIconTexture(
        buildEntryNode(testCase.entry),
        palette,
        4,
      )!;
      expect(asset).not.toBeNull();
      const texts = latestCanvasContext!.fillText.mock.calls.map(([text]) =>
        String(text),
      );
      expect(texts).toEqual([testCase.expectedText]);
      asset.texture.dispose();
    }

    const cameraAsset = createFallbackDeviceIconTexture(
      buildEntryNode({
        id: "cam131",
        camera: { id: "cam131", description: "Bench Camera" },
      }),
      palette,
      4,
    )!;
    expect(latestCanvasContext!.fillText).not.toHaveBeenCalled();
    expect(latestCanvasContext!.lineTo).toHaveBeenCalled();
    cameraAsset.texture.dispose();

    const genericAsset = createFallbackDeviceIconTexture(
      buildEntryNode({
        id: "gamma:sensor",
        device: {
          device_id: "gamma:sensor",
          device_type: "custom.sensor",
          description: "Generic Sensor",
          online: false,
          actions: [],
          last_status: null,
        },
      }),
      palette,
      4,
    )!;
    expect(latestCanvasContext!.fillText).not.toHaveBeenCalled();
    expect(latestCanvasContext!.moveTo).toHaveBeenCalled();
    genericAsset.texture.dispose();

    HTMLCanvasElement.prototype.getContext = vi.fn(() => {
      throw new Error("canvas unavailable");
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    expect(
      createHaloTexture(palette.hubHaloInner, palette.hubHaloMid),
    ).toBeNull();
    expect(createVirtualHubIconTexture(palette, 4)).toBeNull();
    const headlessGamma = buildSampleTopologyLayout().nodeById.get(
      workerNodeId("gamma"),
    )!;
    if (headlessGamma.kind !== "worker") {
      throw new Error("Expected worker node");
    }
    expect(
      createFallbackWorkerHostTexture(headlessGamma, palette, 4),
    ).toBeNull();
  });

  it("renders fallback PC workstation host textures across OS variants, themes, and online state", () => {
    const darkPalette = resolveTopologyThemePalette(true, "physical");
    const lightPalette = resolveTopologyThemePalette(false, "physical");
    const hostCases: readonly {
      readonly os: OsdlWorkerOs | undefined;
      readonly available: boolean;
      readonly palette: ReturnType<typeof resolveTopologyThemePalette>;
      readonly expectedAccent: string;
      readonly unexpectedAccent?: string;
      readonly expectsMonolith: boolean;
    }[] = [
      {
        os: "ubuntu",
        available: true,
        palette: darkPalette,
        expectedAccent: darkPalette.osAccents.ubuntu,
        unexpectedAccent: darkPalette.offlineDot,
        expectsMonolith: false,
      },
      {
        os: "windows",
        available: true,
        palette: lightPalette,
        expectedAccent: lightPalette.osAccents.windows,
        unexpectedAccent: lightPalette.offlineDot,
        expectsMonolith: false,
      },
      {
        os: "macos",
        available: true,
        palette: darkPalette,
        expectedAccent: darkPalette.osAccents.macos,
        unexpectedAccent: darkPalette.offlineDot,
        expectsMonolith: true,
      },
      {
        os: "linux",
        available: false,
        palette: darkPalette,
        expectedAccent: darkPalette.offlineDot,
        unexpectedAccent: darkPalette.osAccents.linux,
        expectsMonolith: false,
      },
      {
        os: undefined,
        available: true,
        palette: lightPalette,
        expectedAccent: lightPalette.osAccents.fallback,
        unexpectedAccent: lightPalette.offlineDot,
        expectsMonolith: false,
      },
    ];

    for (const hostCase of hostCases) {
      const fillStylesUsed: string[] = [];
      const strokeLineStyles: [string, string][] = [];
      const roundRectSizes: [number, number][] = [];
      const closedPolygons: Point2d[][] = [];
      let activePolygon: Point2d[] = [];
      const trackedContext = createFakeCanvasContext();
      trackedContext.fill.mockImplementation(() => {
        fillStylesUsed.push(String(trackedContext.fillStyle));
      });
      trackedContext.stroke.mockImplementation(() => {
        strokeLineStyles.push([
          trackedContext.lineJoin,
          trackedContext.lineCap,
        ]);
      });
      trackedContext.roundRect.mockImplementation(
        (_left: number, _top: number, width: number, height: number) => {
          roundRectSizes.push([width, height]);
        },
      );
      trackedContext.beginPath.mockImplementation(() => {
        activePolygon = [];
      });
      trackedContext.moveTo.mockImplementation(
        (coordX: number, coordY: number) => {
          activePolygon.push([coordX, coordY]);
        },
      );
      trackedContext.lineTo.mockImplementation(
        (coordX: number, coordY: number) => {
          activePolygon.push([coordX, coordY]);
        },
      );
      trackedContext.closePath.mockImplementation(() => {
        if (activePolygon.length >= 3) {
          closedPolygons.push(activePolygon);
        }
        activePolygon = [];
      });
      const getContextMock = vi.fn(() => trackedContext);
      HTMLCanvasElement.prototype.getContext =
        getContextMock as unknown as typeof HTMLCanvasElement.prototype.getContext;

      const layout = buildSampleTopologyLayout([
        { id: "host-node", available: hostCase.available, os: hostCase.os },
      ]);
      const workerNode = layout.nodeById.get(workerNodeId("host-node"))!;
      if (workerNode.kind !== "worker") throw new Error("Expected worker node");
      const asset = createFallbackWorkerHostTexture(
        workerNode,
        hostCase.palette,
        4,
      )!;
      expect(asset).not.toBeNull();
      expect(asset.aspect).toBe(1);
      expect(getContextMock).toHaveBeenCalledTimes(1);
      expect(trackedContext.lineJoin).toBe("round");
      expect(trackedContext.lineCap).toBe("round");
      expect(strokeLineStyles.length).toBeGreaterThan(0);
      for (const [lineJoin, lineCap] of strokeLineStyles) {
        expect(lineJoin).toBe("round");
        expect(lineCap).toBe("round");
      }
      expect(fillStylesUsed).toContain(hostCase.expectedAccent);
      if (hostCase.unexpectedAccent) {
        expect(fillStylesUsed).not.toContain(hostCase.unexpectedAccent);
      }
      if (hostCase.expectsMonolith) {
        expect(closedPolygons).toHaveLength(1);
        const [topFace] = closedPolygons;
        expect(isSimpleConvexQuad(topFace)).toBe(true);
        for (const [vertexX] of topFace) {
          expect(vertexX).toBeGreaterThanOrEqual(72);
          expect(vertexX).toBeLessThanOrEqual(184);
        }
        const [frontLeft, backLeft, backRight, frontRight] = topFace;
        expect(frontLeft[1]).toBeGreaterThanOrEqual(118);
        expect(frontRight[1]).toBeGreaterThanOrEqual(118);
        expect(backLeft[1]).toBeLessThan(118);
        expect(backRight[1]).toBeLessThan(118);
        expect(backLeft[1]).toBe(backRight[1]);
        expect(roundRectSizes).toContainEqual([132, 82]);
        expect(roundRectSizes).toContainEqual([96, 12]);
        expect(roundRectSizes).not.toContainEqual([48, 8]);
      } else {
        expect(closedPolygons).toHaveLength(2);
        const [sideFace, topFace] = closedPolygons;
        expect(isSimpleConvexQuad(sideFace)).toBe(true);
        expect(isSimpleConvexQuad(topFace)).toBe(true);
        const [frontTop, backTop, backBottom, frontBottom] = sideFace;
        expect([backTop[0] - frontTop[0], backTop[1] - frontTop[1]]).toEqual([
          40, -16,
        ]);
        expect([
          backBottom[0] - frontBottom[0],
          backBottom[1] - frontBottom[1],
        ]).toEqual([40, -16]);
        const [topFrontLeft, topBackLeft, topBackRight, topFrontRight] =
          topFace;
        expect([
          topBackLeft[0] - topFrontLeft[0],
          topBackLeft[1] - topFrontLeft[1],
        ]).toEqual([40, -16]);
        expect([
          topBackRight[0] - topFrontRight[0],
          topBackRight[1] - topFrontRight[1],
        ]).toEqual([40, -16]);
        expect(topBackRight).toEqual(backTop);
        expect(topFrontRight).toEqual(frontTop);
        expect(topFrontLeft).toEqual([72, 48]);
        expect(roundRectSizes).toContainEqual([92, 166]);
        expect(
          roundRectSizes.filter(
            ([width, height]) => width === 48 && height === 8,
          ),
        ).toHaveLength(5);
      }

      const initialFillStyles = [...fillStylesUsed];
      fillStylesUsed.length = 0;
      const alternatePalette =
        hostCase.palette === darkPalette ? lightPalette : darkPalette;
      const versionBefore = asset.texture.version;
      asset.repaint(workerNode, alternatePalette);
      expect(getContextMock).toHaveBeenCalledTimes(1);
      expect(asset.texture.version).toBeGreaterThan(versionBefore);
      const initialLuminance = averageHexLuminance(
        initialFillStyles,
        hostCase.expectedAccent,
      );
      const alternateAccent = hostCase.available
        ? hostCase.os
          ? alternatePalette.osAccents[hostCase.os]
          : alternatePalette.osAccents.fallback
        : alternatePalette.offlineDot;
      const alternateLuminance = averageHexLuminance(
        fillStylesUsed,
        alternateAccent,
      );
      if (hostCase.palette.dark) {
        expect(initialLuminance).toBeLessThan(alternateLuminance);
      } else {
        expect(initialLuminance).toBeGreaterThan(alternateLuminance);
      }
      asset.texture.dispose();
    }
  });
});

describe("topologyResources", () => {
  const originalImage = globalThis.Image;

  afterEach(() => {
    globalThis.Image = originalImage;
  });

  it("handles throwing getContext, synchronous cache hits, synchronous Image-unavailable failures, and prune", () => {
    HTMLCanvasElement.prototype.getContext = vi.fn(() => {
      throw new Error("boom");
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    expect(getCanvas2dContext(document.createElement("canvas"))).toBeNull();

    globalThis.Image = undefined as unknown as typeof Image;
    const cache = createTopologyImageCache(4);
    const onLoaded = vi.fn();
    const onError = vi.fn();
    const firstSub = cache.request("https://example.invalid/missing.png", {
      onLoaded,
      onError,
    });
    expect(firstSub.settled).toBe(true);
    expect(onLoaded).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(cache.hasFailed("https://example.invalid/missing.png")).toBe(true);

    const cachedFailSub = cache.request("https://example.invalid/missing.png", {
      onLoaded,
      onError,
    });
    expect(cachedFailSub.settled).toBe(true);
    expect(onError).toHaveBeenCalledTimes(2);

    cache.prune(new Set(["https://example.invalid/keep.png"]));
    expect(cache.hasFailed("https://example.invalid/missing.png")).toBe(false);
    cache.dispose();

    const mockImage = installMockImage();
    try {
      const hitCache = createTopologyImageCache(4);
      const firstLoaded = vi.fn();
      hitCache.request("data:image/png;base64,hit", {
        onLoaded: firstLoaded,
        onError: vi.fn(),
      });
      mockImage.createdImages[0].onload?.();
      expect(firstLoaded).toHaveBeenCalledTimes(1);

      const secondLoaded = vi.fn();
      const hitSub = hitCache.request("data:image/png;base64,hit", {
        onLoaded: secondLoaded,
        onError: vi.fn(),
      });
      expect(hitSub.settled).toBe(true);
      expect(secondLoaded).toHaveBeenCalledTimes(1);
      expect(mockImage.createdImages).toHaveLength(1);
      expect(secondLoaded.mock.calls[0][0].texture).toBeInstanceOf(
        THREE.Texture,
      );
      hitCache.dispose();
    } finally {
      mockImage.restore();
    }
  });

  it("handles multi-subscriber fan-out, async onerror, prune cancellation, reentrant dispose, and post-dispose requests", () => {
    const mockImage = installMockImage();
    try {
      const cache = createTopologyImageCache(4);
      const onLoadedSub1 = vi.fn();
      const onLoadedSub2 = vi.fn();
      const sub1 = cache.request("data:image/png;base64,shared", {
        onLoaded: onLoadedSub1,
        onError: vi.fn(),
      });
      const sub2 = cache.request("data:image/png;base64,shared", {
        onLoaded: onLoadedSub2,
        onError: vi.fn(),
      });
      expect(sub1.settled).toBe(false);
      expect(sub2.settled).toBe(false);
      expect(mockImage.createdImages).toHaveLength(1);
      sub1.unsubscribe();
      expect(mockImage.createdImages[0].onload).not.toBeNull();
      mockImage.createdImages[0].onload?.();
      expect(onLoadedSub1).not.toHaveBeenCalled();
      expect(onLoadedSub2).toHaveBeenCalledTimes(1);
      const sharedDisposeSpy = vi.spyOn(
        cache.peek("data:image/png;base64,shared")!.texture,
        "dispose",
      );

      const cancelSubA = cache.request("data:image/png;base64,cancel-all", {
        onLoaded: vi.fn(),
        onError: vi.fn(),
      });
      const cancelSubB = cache.request("data:image/png;base64,cancel-all", {
        onLoaded: vi.fn(),
        onError: vi.fn(),
      });
      const cancelImage = mockImage.createdImages[1];
      cancelSubA.unsubscribe();
      expect(cancelImage.onload).not.toBeNull();
      cancelSubB.unsubscribe();
      expect(cancelImage.onload).toBeNull();
      expect(cancelImage.onerror).toBeNull();

      const asyncErrSub1 = vi.fn();
      const asyncErrSub2 = vi.fn();
      cache.request("data:image/png;base64,broken", {
        onLoaded: vi.fn(),
        onError: asyncErrSub1,
      });
      cache.request("data:image/png;base64,broken", {
        onLoaded: vi.fn(),
        onError: asyncErrSub2,
      });
      mockImage.createdImages[2].onerror?.();
      expect(asyncErrSub1).toHaveBeenCalledTimes(1);
      expect(asyncErrSub2).toHaveBeenCalledTimes(1);
      expect(cache.hasFailed("data:image/png;base64,broken")).toBe(true);
      const cachedErrSub = vi.fn();
      expect(
        cache.request("data:image/png;base64,broken", {
          onLoaded: vi.fn(),
          onError: cachedErrSub,
        }).settled,
      ).toBe(true);
      expect(cachedErrSub).toHaveBeenCalledTimes(1);

      const onLoadedPruned = vi.fn();
      cache.request("data:image/png;base64,pruned", {
        onLoaded: onLoadedPruned,
        onError: vi.fn(),
      });
      const prunedImage = mockImage.createdImages[3];
      cache.prune(new Set(["data:image/png;base64,other"]));
      expect(prunedImage.onload).toBeNull();
      expect(prunedImage.onerror).toBeNull();
      expect(sharedDisposeSpy).toHaveBeenCalledTimes(1);
      expect(onLoadedPruned).not.toHaveBeenCalled();

      cache.dispose();
      const imagesBeforeDisposedRequest = mockImage.createdImages.length;
      const postDisposeLoaded = vi.fn();
      const postDisposeError = vi.fn();
      const postDisposeSub = cache.request("data:image/png;base64,after", {
        onLoaded: postDisposeLoaded,
        onError: postDisposeError,
      });
      expect(postDisposeSub.settled).toBe(true);
      expect(mockImage.createdImages).toHaveLength(imagesBeforeDisposedRequest);
      expect(postDisposeLoaded).not.toHaveBeenCalled();
      expect(postDisposeError).not.toHaveBeenCalled();

      const reentrantLoadCache = createTopologyImageCache(4);
      const skippedLoadListener = vi.fn();
      reentrantLoadCache.request("data:image/png;base64,reentrant-load", {
        onLoaded() {
          reentrantLoadCache.dispose();
        },
        onError: vi.fn(),
      });
      reentrantLoadCache.request("data:image/png;base64,reentrant-load", {
        onLoaded: skippedLoadListener,
        onError: vi.fn(),
      });
      mockImage.createdImages[mockImage.createdImages.length - 1].onload?.();
      expect(skippedLoadListener).not.toHaveBeenCalled();

      const reentrantErrorCache = createTopologyImageCache(4);
      const skippedErrorListener = vi.fn();
      reentrantErrorCache.request("data:image/png;base64,reentrant-err", {
        onLoaded: vi.fn(),
        onError() {
          reentrantErrorCache.dispose();
        },
      });
      reentrantErrorCache.request("data:image/png;base64,reentrant-err", {
        onLoaded: vi.fn(),
        onError: skippedErrorListener,
      });
      mockImage.createdImages[mockImage.createdImages.length - 1].onerror?.();
      expect(skippedErrorListener).not.toHaveBeenCalled();
    } finally {
      mockImage.restore();
    }
  });
});
