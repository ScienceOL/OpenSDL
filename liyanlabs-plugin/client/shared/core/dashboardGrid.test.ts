import { describe, expect, it } from "vitest";
import {
  OPENSDL_DASHBOARD_COLUMNS,
  OPENSDL_DASHBOARD_MAX_HEIGHT,
  OPENSDL_DASHBOARD_MAX_Y,
} from "./openSDLDashboardLayout";
import type { LaboratoryEntry } from "./laboratoryDevices";
import {
  GRID_COLUMNS,
  MAX_PANEL_HEIGHT,
  MAX_PANEL_Y,
  WIDGET_DEVICES,
  WIDGET_NODES,
  WIDGET_SUMMARY,
  WIDGET_TOPOLOGY,
  clampGridRect,
  compactGrid,
  createDefaultDashboardPanels,
  dashboardStorageKey,
  findNextFreeRect,
  gridRectToPixels,
  isPanelWide,
  moveGridItem,
  normalizeDashboardPanels,
  panelConstraints,
  panelsToPlaced,
  placedLayoutsEqual,
  rectsOverlap,
  resizeGridItem,
  resolveGridColumns,
  stepGridItemByKeyboard,
  swapGridItems,
  togglePanelWidth,
  type PlacedGridPanel,
} from "./dashboardGrid";

const sampleEntries: LaboratoryEntry[] = [
  {
    id: "gamma:cam131",
    camera: { id: "gamma:cam131", description: "PTZ camera" },
    device: {
      device_id: "gamma:cam131",
      device_type: "onvif_camera_ptz",
      description: "PTZ camera",
      online: true,
      actions: [],
      last_status: null,
    },
  },
];

describe("dashboardGrid", () => {
  it("matches the shared host settings schema bounds", () => {
    expect(GRID_COLUMNS).toBe(OPENSDL_DASHBOARD_COLUMNS);
    expect(MAX_PANEL_HEIGHT).toBe(OPENSDL_DASHBOARD_MAX_HEIGHT);
    expect(MAX_PANEL_Y).toBe(OPENSDL_DASHBOARD_MAX_Y);
  });

  it("clamps grid rect coordinates to column, height, and MAX_PANEL_Y bounds", () => {
    const constraints = panelConstraints("gamma:cam131", sampleEntries[0], 12);
    expect(
      clampGridRect({ x: 99, y: 9999, w: 99, h: 99 }, constraints, 12),
    ).toEqual({ x: 0, y: MAX_PANEL_Y, w: 12, h: MAX_PANEL_HEIGHT });
    expect(
      clampGridRect({ x: -5, y: -10, w: 1, h: 1 }, constraints, 12),
    ).toEqual({ x: 0, y: 0, w: constraints.minW, h: constraints.minH });
  });

  it("creates non-overlapping default layouts across 12, 6, 1 columns and native mode", () => {
    for (const columns of [12, 6, 1] as const) {
      const panels = createDefaultDashboardPanels(sampleEntries, columns, true);
      expect(panels.map((panel) => panel.sourceId)).toEqual([
        WIDGET_TOPOLOGY,
        WIDGET_SUMMARY,
        WIDGET_DEVICES,
        WIDGET_NODES,
        "gamma:cam131",
      ]);
      for (let firstIndex = 0; firstIndex < panels.length; firstIndex += 1) {
        expect(
          panels[firstIndex].grid.x + panels[firstIndex].grid.w,
        ).toBeLessThanOrEqual(columns);
        for (
          let secondIndex = firstIndex + 1;
          secondIndex < panels.length;
          secondIndex += 1
        ) {
          expect(
            rectsOverlap(panels[firstIndex].grid, panels[secondIndex].grid),
          ).toBe(false);
        }
      }
    }

    expect(createDefaultDashboardPanels(sampleEntries, 12, true)).toEqual([
      { sourceId: WIDGET_TOPOLOGY, grid: { x: 0, y: 0, w: 12, h: 7 } },
      { sourceId: WIDGET_SUMMARY, grid: { x: 0, y: 7, w: 12, h: 2 } },
      { sourceId: WIDGET_DEVICES, grid: { x: 0, y: 9, w: 7, h: 6 } },
      { sourceId: WIDGET_NODES, grid: { x: 7, y: 9, w: 5, h: 6 } },
      { sourceId: "gamma:cam131", grid: { x: 0, y: 15, w: 6, h: 5 } },
    ]);
    expect(createDefaultDashboardPanels(sampleEntries, 6, true)).toEqual([
      { sourceId: WIDGET_TOPOLOGY, grid: { x: 0, y: 0, w: 6, h: 7 } },
      { sourceId: WIDGET_SUMMARY, grid: { x: 0, y: 7, w: 6, h: 2 } },
      { sourceId: WIDGET_DEVICES, grid: { x: 0, y: 9, w: 3, h: 6 } },
      { sourceId: WIDGET_NODES, grid: { x: 3, y: 9, w: 3, h: 6 } },
      { sourceId: "gamma:cam131", grid: { x: 0, y: 15, w: 3, h: 5 } },
    ]);
    expect(createDefaultDashboardPanels(sampleEntries, 1, true)).toEqual([
      { sourceId: WIDGET_TOPOLOGY, grid: { x: 0, y: 0, w: 1, h: 7 } },
      { sourceId: WIDGET_SUMMARY, grid: { x: 0, y: 7, w: 1, h: 2 } },
      { sourceId: WIDGET_DEVICES, grid: { x: 0, y: 9, w: 1, h: 6 } },
      { sourceId: WIDGET_NODES, grid: { x: 0, y: 15, w: 1, h: 6 } },
      { sourceId: "gamma:cam131", grid: { x: 0, y: 21, w: 1, h: 5 } },
    ]);

    const nativePanels = createDefaultDashboardPanels(sampleEntries, 6, false);
    expect(nativePanels.map((panel) => panel.sourceId)).toEqual([
      "gamma:cam131",
    ]);
  });

  it("isolates storage keys per breakpoint and native scope", () => {
    expect(dashboardStorageKey("lab-1", 12)).toBe("lab-1");
    expect(dashboardStorageKey("lab-1", 6)).toBe("6:lab-1");
    expect(dashboardStorageKey("lab-1", 1)).toBe("1:lab-1");
    expect(dashboardStorageKey("lab-1", 6, "native")).toBe("native:6:lab-1");
  });

  it("preserves explicit empty dashboards", () => {
    expect(normalizeDashboardPanels([], sampleEntries, 12, true)).toEqual([]);
  });

  it("resolves collisions, preserves pinned drag target, and compacts on release", () => {
    const initial = panelsToPlaced(
      createDefaultDashboardPanels(sampleEntries, GRID_COLUMNS, true),
      sampleEntries,
      GRID_COLUMNS,
    );
    const preview = moveGridItem(
      initial,
      "gamma:cam131",
      3,
      10,
      GRID_COLUMNS,
      true,
    );
    const previewCamera = preview.find(
      (item) => item.sourceId === "gamma:cam131",
    )!;
    expect(previewCamera.rect.x).toBe(3);
    expect(previewCamera.rect.y).toBe(10);

    const moved = moveGridItem(initial, "gamma:cam131", 0, 0, GRID_COLUMNS);
    const camera = moved.find((item) => item.sourceId === "gamma:cam131")!;
    const topology = moved.find((item) => item.sourceId === WIDGET_TOPOLOGY)!;
    expect(camera.rect.y).toBe(0);
    expect(topology.rect.y).toBeGreaterThanOrEqual(camera.rect.h);
    expect(rectsOverlap(camera.rect, topology.rect)).toBe(false);

    const resized = resizeGridItem(moved, WIDGET_TOPOLOGY, 6, 6, GRID_COLUMNS);
    const resizedTopology = resized.find(
      (item) => item.sourceId === WIDGET_TOPOLOGY,
    )!;
    expect(resizedTopology.rect.w).toBe(6);
    expect(resizedTopology.rect.h).toBe(6);
  });

  it("handles pinned and unpinned priority compaction without overlapping or jumping above upper rows", () => {
    const constraints = { defaultW: 6, defaultH: 4, minW: 3, minH: 2 };
    const items: PlacedGridPanel[] = [
      { sourceId: "top", rect: { x: 0, y: 0, w: 12, h: 4 }, constraints },
      { sourceId: "mid", rect: { x: 0, y: 5, w: 12, h: 4 }, constraints },
      { sourceId: "priority", rect: { x: 0, y: 6, w: 12, h: 4 }, constraints },
    ];

    const pinned = compactGrid(items, 12, "priority", true);
    expect(pinned.find((item) => item.sourceId === "top")?.rect.y).toBe(0);
    expect(pinned.find((item) => item.sourceId === "priority")?.rect.y).toBe(6);
    expect(pinned.find((item) => item.sourceId === "mid")?.rect.y).toBe(10);

    const unpinned = compactGrid(items, 12, "priority", false);
    expect(unpinned.find((item) => item.sourceId === "top")?.rect.y).toBe(0);
    expect(unpinned.find((item) => item.sourceId === "priority")?.rect.y).toBe(
      4,
    );
    expect(unpinned.find((item) => item.sourceId === "mid")?.rect.y).toBe(8);

    const initial = panelsToPlaced(
      createDefaultDashboardPanels(sampleEntries, 12, true),
      sampleEntries,
      12,
    );
    const tallerDevices = resizeGridItem(initial, WIDGET_DEVICES, 7, 8, 12);
    expect(
      tallerDevices.find((item) => item.sourceId === WIDGET_TOPOLOGY)?.rect.y,
    ).toBe(0);
    expect(
      tallerDevices.find((item) => item.sourceId === WIDGET_DEVICES)?.rect.y,
    ).toBe(9);
    expect(
      tallerDevices.find((item) => item.sourceId === "gamma:cam131")?.rect.y,
    ).toBe(17);
  });

  it("toggles panel width cleanly across 12, 6, and 1 columns", () => {
    const initial12 = panelsToPlaced(
      createDefaultDashboardPanels(sampleEntries, 12, true),
      sampleEntries,
      12,
    );
    const wideCamera = togglePanelWidth(initial12, "gamma:cam131", 12, true);
    const wideCameraRect = wideCamera.find(
      (item) => item.sourceId === "gamma:cam131",
    )!.rect;
    expect(isPanelWide(wideCameraRect, 12)).toBe(true);
    expect(wideCameraRect.w).toBe(8);

    const standardCamera = togglePanelWidth(
      wideCamera,
      "gamma:cam131",
      12,
      false,
    );
    const standardCameraRect = standardCamera.find(
      (item) => item.sourceId === "gamma:cam131",
    )!.rect;
    expect(isPanelWide(standardCameraRect, 12)).toBe(false);
    expect(standardCameraRect.w).toBe(6);

    const widenedNodes = togglePanelWidth(initial12, WIDGET_NODES, 12, true);
    const widenedNodesRect = widenedNodes.find(
      (item) => item.sourceId === WIDGET_NODES,
    )!.rect;
    expect(widenedNodesRect.x).toBe(0);
    expect(widenedNodesRect.w).toBe(12);
    for (
      let firstIndex = 0;
      firstIndex < widenedNodes.length;
      firstIndex += 1
    ) {
      for (
        let secondIndex = firstIndex + 1;
        secondIndex < widenedNodes.length;
        secondIndex += 1
      ) {
        expect(
          rectsOverlap(
            widenedNodes[firstIndex].rect,
            widenedNodes[secondIndex].rect,
          ),
        ).toBe(false);
      }
    }

    const initial6 = panelsToPlaced(
      createDefaultDashboardPanels(sampleEntries, 6, true),
      sampleEntries,
      6,
    );
    const wideCamera6 = togglePanelWidth(initial6, "gamma:cam131", 6);
    expect(
      isPanelWide(
        wideCamera6.find((item) => item.sourceId === "gamma:cam131")!.rect,
        6,
      ),
    ).toBe(true);

    const initial1 = panelsToPlaced(
      createDefaultDashboardPanels(sampleEntries, 1, true),
      sampleEntries,
      1,
    );
    expect(togglePanelWidth(initial1, "gamma:cam131", 1, true)).toEqual(
      initial1,
    );
  });

  it("swaps grid items by reading-order delta without creating overlaps", () => {
    const initial = panelsToPlaced(
      createDefaultDashboardPanels(sampleEntries, 12, true),
      sampleEntries,
      12,
    );
    const swappedDown = swapGridItems(initial, WIDGET_TOPOLOGY, 1, 12);
    expect(swappedDown.map((item) => item.sourceId)).toEqual([
      WIDGET_SUMMARY,
      WIDGET_TOPOLOGY,
      WIDGET_DEVICES,
      WIDGET_NODES,
      "gamma:cam131",
    ]);

    const swappedRow = swapGridItems(initial, WIDGET_DEVICES, 1, 12);
    expect(swappedRow.map((item) => item.sourceId)).toEqual([
      WIDGET_TOPOLOGY,
      WIDGET_SUMMARY,
      WIDGET_NODES,
      WIDGET_DEVICES,
      "gamma:cam131",
    ]);

    expect(swapGridItems(initial, WIDGET_TOPOLOGY, -1, 12)).toEqual(initial);
    expect(swapGridItems(initial, "gamma:cam131", 1, 12)).toEqual(initial);
  });

  it("supports keyboard panel movement and resizing", () => {
    const initial = panelsToPlaced(
      createDefaultDashboardPanels(sampleEntries, GRID_COLUMNS, true),
      sampleEntries,
      GRID_COLUMNS,
    );
    const narrowed = stepGridItemByKeyboard(
      initial,
      WIDGET_TOPOLOGY,
      -2,
      1,
      true,
      GRID_COLUMNS,
    );
    const topology = narrowed.find(
      (item) => item.sourceId === WIDGET_TOPOLOGY,
    )!;
    expect(topology.rect.w).toBe(10);
    expect(topology.rect.h).toBe(8);

    const swapped = stepGridItemByKeyboard(
      initial,
      WIDGET_TOPOLOGY,
      0,
      1,
      false,
      GRID_COLUMNS,
    );
    const summaryAfter = swapped.find(
      (item) => item.sourceId === WIDGET_SUMMARY,
    )!;
    const topologyAfter = swapped.find(
      (item) => item.sourceId === WIDGET_TOPOLOGY,
    )!;
    expect(summaryAfter.rect.y).toBeLessThan(topologyAfter.rect.y);
  });

  it("computes responsive breakpoints and exact pixel rectangles", () => {
    expect(resolveGridColumns(1200)).toBe(12);
    expect(resolveGridColumns(640)).toBe(6);
    expect(resolveGridColumns(400)).toBe(1);
    const pixels = gridRectToPixels(
      { x: 0, y: 0, w: 12, h: 2 },
      1200,
      12,
      56,
      12,
    );
    expect(pixels).toEqual({ left: 0, top: 0, width: 1200, height: 124 });
  });

  it("swaps unequal-width same-row panels without creating overlaps", () => {
    const constraints = { defaultW: 4, defaultH: 4, minW: 2, minH: 2 };
    const twelveCol: PlacedGridPanel[] = [
      { sourceId: "panel-a", rect: { x: 0, y: 0, w: 4, h: 4 }, constraints },
      { sourceId: "panel-b", rect: { x: 4, y: 0, w: 6, h: 5 }, constraints },
    ];
    const swapped12 = swapGridItems(twelveCol, "panel-a", 1, 12);
    expect(swapped12.map((item) => item.sourceId)).toEqual([
      "panel-b",
      "panel-a",
    ]);
    expect(swapped12[0].rect).toEqual({ x: 0, y: 0, w: 6, h: 5 });
    expect(swapped12[1].rect).toEqual({ x: 6, y: 0, w: 4, h: 4 });
    expect(rectsOverlap(swapped12[0].rect, swapped12[1].rect)).toBe(false);

    const swappedBack12 = swapGridItems(swapped12, "panel-a", -1, 12);
    expect(swappedBack12.map((item) => item.sourceId)).toEqual([
      "panel-a",
      "panel-b",
    ]);
    expect(swappedBack12[0].rect).toEqual({ x: 0, y: 0, w: 4, h: 4 });
    expect(swappedBack12[1].rect).toEqual({ x: 4, y: 0, w: 6, h: 5 });

    const sixCol: PlacedGridPanel[] = [
      { sourceId: "panel-a", rect: { x: 0, y: 0, w: 2, h: 4 }, constraints },
      { sourceId: "panel-b", rect: { x: 2, y: 0, w: 3, h: 5 }, constraints },
      { sourceId: "panel-c", rect: { x: 0, y: 5, w: 2, h: 4 }, constraints },
    ];
    const swapped6 = swapGridItems(sixCol, "panel-a", 1, 6);
    expect(swapped6.map((item) => item.sourceId)).toEqual([
      "panel-b",
      "panel-a",
      "panel-c",
    ]);
    expect(swapped6[0].rect).toEqual({ x: 0, y: 0, w: 3, h: 5 });
    expect(swapped6[1].rect).toEqual({ x: 3, y: 0, w: 2, h: 4 });
    expect(swapped6[2].rect).toEqual({ x: 0, y: 5, w: 2, h: 4 });
    for (let firstIndex = 0; firstIndex < swapped6.length; firstIndex += 1) {
      for (
        let secondIndex = firstIndex + 1;
        secondIndex < swapped6.length;
        secondIndex += 1
      ) {
        expect(
          rectsOverlap(swapped6[firstIndex].rect, swapped6[secondIndex].rect),
        ).toBe(false);
      }
    }
  });

  it("keeps collision resolution within MAX_PANEL_Y bounds", () => {
    const constraints = { defaultW: 12, defaultH: 24, minW: 4, minH: 2 };
    const stacked: PlacedGridPanel[] = Array.from(
      { length: 24 },
      (_, index) => ({
        sourceId: `tall-${index}`,
        rect: { x: 0, y: index * 24, w: 12, h: 24 },
        constraints,
      }),
    );
    const compacted = compactGrid(stacked, 12);
    for (const item of compacted) {
      expect(Number.isInteger(item.rect.y)).toBe(true);
      expect(item.rect.y).toBeGreaterThanOrEqual(0);
      expect(item.rect.y).toBeLessThanOrEqual(MAX_PANEL_Y);
    }

    const pinnedNearBottom: PlacedGridPanel[] = [
      {
        sourceId: "pinned",
        rect: { x: 0, y: MAX_PANEL_Y - 1, w: 12, h: 6 },
        constraints,
      },
      {
        sourceId: "colliding",
        rect: { x: 0, y: MAX_PANEL_Y - 1, w: 12, h: 4 },
        constraints,
      },
    ];
    const resolved = compactGrid(pinnedNearBottom, 12, "pinned", true);
    for (const item of resolved) {
      expect(item.rect.y).toBeLessThanOrEqual(MAX_PANEL_Y);
    }
    expect(rectsOverlap(resolved[0].rect, resolved[1].rect)).toBe(false);
  });

  it("guards non-finite and fractional coordinates in rect helpers", () => {
    const constraints = { defaultW: 4, defaultH: 4, minW: 3, minH: 2 };
    expect(
      clampGridRect(
        {
          x: Number.NaN,
          y: Number.POSITIVE_INFINITY,
          w: Number.NEGATIVE_INFINITY,
          h: Number.NaN,
        },
        constraints,
        12,
      ),
    ).toEqual({ x: 0, y: 0, w: 3, h: 2 });

    expect(
      clampGridRect({ x: 1.6, y: 2.4, w: 3.7, h: 4.2 }, constraints, 12),
    ).toEqual({ x: 2, y: 2, w: 4, h: 4 });

    const freeFromNaN = findNextFreeRect(
      [],
      Number.NaN,
      Number.POSITIVE_INFINITY,
      12,
    );
    expect(freeFromNaN).toEqual({ x: 0, y: 0, w: 1, h: 1 });

    const freeFromFractional = findNextFreeRect(
      [{ x: 0, y: 0, w: 12, h: 2.6 }],
      4.4,
      3.6,
      12,
    );
    expect(freeFromFractional).toEqual({ x: 0, y: 3, w: 4, h: 4 });
    expect(freeFromFractional.y).toBeLessThanOrEqual(MAX_PANEL_Y);

    const base: PlacedGridPanel[] = [
      { sourceId: "panel-a", rect: { x: 2, y: 2, w: 4, h: 4 }, constraints },
    ];
    expect(
      moveGridItem(base, "panel-a", Number.NaN, Number.POSITIVE_INFINITY, 12)[0]
        .rect,
    ).toEqual({ x: 0, y: 0, w: 4, h: 4 });
    expect(
      resizeGridItem(
        base,
        "panel-a",
        Number.NaN,
        Number.NEGATIVE_INFINITY,
        12,
      )[0].rect,
    ).toEqual({ x: 2, y: 0, w: 3, h: 2 });
  });

  it("filters empty and duplicate sourceIds in panelsToPlaced and rejects duplicates in placedLayoutsEqual", () => {
    const placed = panelsToPlaced(
      [
        { sourceId: "", grid: { x: 0, y: 0, w: 4, h: 4 } },
        { sourceId: "gamma:cam131", grid: { x: 0, y: 0, w: 6, h: 5 } },
        { sourceId: "gamma:cam131", grid: { x: 6, y: 0, w: 4, h: 4 } },
        { sourceId: WIDGET_SUMMARY, grid: { x: 0, y: 5, w: 12, h: 2 } },
      ],
      sampleEntries,
      12,
    );
    expect(placed.map((item) => item.sourceId)).toEqual([
      "gamma:cam131",
      WIDGET_SUMMARY,
    ]);
    expect(placed[0].rect).toEqual({ x: 0, y: 0, w: 6, h: 5 });

    const constraints = { defaultW: 4, defaultH: 4, minW: 3, minH: 2 };
    const uniqueList: PlacedGridPanel[] = [
      { sourceId: "a", rect: { x: 0, y: 0, w: 4, h: 4 }, constraints },
      { sourceId: "b", rect: { x: 4, y: 0, w: 4, h: 4 }, constraints },
    ];
    const dupSecond: PlacedGridPanel[] = [
      { sourceId: "a", rect: { x: 0, y: 0, w: 4, h: 4 }, constraints },
      { sourceId: "a", rect: { x: 0, y: 0, w: 4, h: 4 }, constraints },
    ];
    expect(placedLayoutsEqual(uniqueList, dupSecond)).toBe(false);
    expect(placedLayoutsEqual(dupSecond, uniqueList)).toBe(false);
    expect(placedLayoutsEqual(dupSecond, dupSecond)).toBe(false);
  });

  it("reorders cross-row panels cleanly on the default 12-column dashboard and 6-column Native layouts", () => {
    const expectNoOverlaps = (items: readonly PlacedGridPanel[]) => {
      for (let firstIndex = 0; firstIndex < items.length; firstIndex += 1) {
        for (
          let secondIndex = firstIndex + 1;
          secondIndex < items.length;
          secondIndex += 1
        ) {
          expect(
            rectsOverlap(items[firstIndex].rect, items[secondIndex].rect),
          ).toBe(false);
        }
      }
    };

    const default12 = normalizeDashboardPanels(
      undefined,
      sampleEntries,
      12,
      true,
    );
    const defaultOrder = default12.map((item) => item.sourceId);
    expect(defaultOrder.indexOf(WIDGET_NODES)).toBeLessThan(
      defaultOrder.indexOf("gamma:cam131"),
    );

    const movedCamEarlier = swapGridItems(default12, "gamma:cam131", -1, 12);
    expectNoOverlaps(movedCamEarlier);
    const afterCamEarlier = movedCamEarlier.map((item) => item.sourceId);
    expect(afterCamEarlier.indexOf("gamma:cam131")).toBeLessThan(
      afterCamEarlier.indexOf(WIDGET_NODES),
    );

    const movedNodesLater = swapGridItems(default12, WIDGET_NODES, 1, 12);
    expectNoOverlaps(movedNodesLater);
    const afterNodesLater = movedNodesLater.map((item) => item.sourceId);
    expect(afterNodesLater.indexOf("gamma:cam131")).toBeLessThan(
      afterNodesLater.indexOf(WIDGET_NODES),
    );

    const swappedBack = swapGridItems(movedCamEarlier, "gamma:cam131", 1, 12);
    expectNoOverlaps(swappedBack);
    expect(
      swappedBack.map((item) => item.sourceId).indexOf(WIDGET_NODES),
    ).toBeLessThan(
      swappedBack.map((item) => item.sourceId).indexOf("gamma:cam131"),
    );

    const c2 = { defaultW: 2, defaultH: 4, minW: 2, minH: 2 };
    const c3 = { defaultW: 3, defaultH: 4, minW: 2, minH: 2 };
    const native6: PlacedGridPanel[] = [
      { sourceId: "p1", rect: { x: 0, y: 0, w: 2, h: 4 }, constraints: c2 },
      { sourceId: "p2", rect: { x: 2, y: 0, w: 2, h: 4 }, constraints: c2 },
      { sourceId: "p3", rect: { x: 4, y: 0, w: 2, h: 4 }, constraints: c2 },
      { sourceId: "p4", rect: { x: 0, y: 4, w: 3, h: 4 }, constraints: c3 },
    ];
    const nativeMovedEarlier = swapGridItems(native6, "p4", -1, 6);
    expectNoOverlaps(nativeMovedEarlier);
    expect(nativeMovedEarlier.map((item) => item.sourceId)).toEqual([
      "p1",
      "p2",
      "p4",
      "p3",
    ]);
    const nativeMovedLater = swapGridItems(native6, "p3", 1, 6);
    expectNoOverlaps(nativeMovedLater);
    expect(nativeMovedLater.map((item) => item.sourceId)).toEqual([
      "p1",
      "p2",
      "p4",
      "p3",
    ]);

    const c4 = { defaultW: 4, defaultH: 4, minW: 2, minH: 2 };
    const unblockedColumns: PlacedGridPanel[] = [
      { sourceId: "p1", rect: { x: 0, y: 0, w: 2, h: 4 }, constraints: c2 },
      { sourceId: "p2", rect: { x: 2, y: 0, w: 2, h: 4 }, constraints: c2 },
      { sourceId: "p3", rect: { x: 4, y: 0, w: 2, h: 4 }, constraints: c2 },
      { sourceId: "p4", rect: { x: 0, y: 4, w: 4, h: 4 }, constraints: c4 },
    ];
    const preventedFloatBack = swapGridItems(unblockedColumns, "p4", -1, 6);
    expectNoOverlaps(preventedFloatBack);
    expect(preventedFloatBack.map((item) => item.sourceId)).toEqual([
      "p1",
      "p2",
      "p4",
      "p3",
    ]);

    const splitConstraints = { defaultW: 3, defaultH: 2, minW: 3, minH: 2 };
    const splitAroundTall: PlacedGridPanel[] = [
      {
        sourceId: "TopLeft",
        rect: { x: 0, y: 0, w: 3, h: 2 },
        constraints: splitConstraints,
      },
      {
        sourceId: "Mid",
        rect: { x: 3, y: 0, w: 3, h: 6 },
        constraints: splitConstraints,
      },
      {
        sourceId: "TopRight",
        rect: { x: 6, y: 0, w: 3, h: 2 },
        constraints: splitConstraints,
      },
      {
        sourceId: "L",
        rect: { x: 0, y: 2, w: 3, h: 4 },
        constraints: splitConstraints,
      },
      {
        sourceId: "R",
        rect: { x: 6, y: 2, w: 3, h: 4 },
        constraints: splitConstraints,
      },
    ];
    const swappedSplit = swapGridItems(splitAroundTall, "L", 1, 12);
    expectNoOverlaps(swappedSplit);
    expect(swappedSplit.map((item) => item.sourceId)).toEqual([
      "TopLeft",
      "Mid",
      "TopRight",
      "R",
      "L",
    ]);
    expect(swappedSplit.find((item) => item.sourceId === "R")?.rect).toEqual({
      x: 0,
      y: 2,
      w: 3,
      h: 4,
    });
    expect(swappedSplit.find((item) => item.sourceId === "L")?.rect).toEqual({
      x: 6,
      y: 2,
      w: 3,
      h: 4,
    });

    const tallSidebarLayout: PlacedGridPanel[] = [
      {
        sourceId: "T",
        rect: { x: 0, y: 0, w: 4, h: 10 },
        constraints: { defaultW: 4, defaultH: 10, minW: 4, minH: 2 },
      },
      {
        sourceId: "M",
        rect: { x: 4, y: 0, w: 4, h: 2 },
        constraints: { defaultW: 4, defaultH: 2, minW: 4, minH: 2 },
      },
      {
        sourceId: "A",
        rect: { x: 8, y: 0, w: 4, h: 2 },
        constraints: { defaultW: 4, defaultH: 2, minW: 4, minH: 2 },
      },
      {
        sourceId: "B",
        rect: { x: 4, y: 2, w: 6, h: 2 },
        constraints: { defaultW: 6, defaultH: 2, minW: 6, minH: 2 },
      },
      {
        sourceId: "O",
        rect: { x: 4, y: 4, w: 8, h: 2 },
        constraints: { defaultW: 8, defaultH: 2, minW: 8, minH: 2 },
      },
    ];
    const swappedBesideTall = swapGridItems(tallSidebarLayout, "B", -1, 12);
    expectNoOverlaps(swappedBesideTall);
    expect(swappedBesideTall.map((item) => item.sourceId)).toEqual([
      "T",
      "M",
      "B",
      "A",
      "O",
    ]);
    expect(
      swappedBesideTall.find((item) => item.sourceId === "B")?.rect.y,
    ).toBeLessThan(10);

    const multiStepLayout: PlacedGridPanel[] = [
      {
        sourceId: "T",
        rect: { x: 0, y: 0, w: 5, h: 6 },
        constraints: { defaultW: 5, defaultH: 6, minW: 5, minH: 2 },
      },
      {
        sourceId: "A",
        rect: { x: 5, y: 0, w: 4, h: 2 },
        constraints: { defaultW: 4, defaultH: 2, minW: 4, minH: 2 },
      },
      {
        sourceId: "R",
        rect: { x: 9, y: 0, w: 3, h: 6 },
        constraints: { defaultW: 3, defaultH: 6, minW: 3, minH: 2 },
      },
      {
        sourceId: "O",
        rect: { x: 5, y: 2, w: 4, h: 4 },
        constraints: { defaultW: 4, defaultH: 4, minW: 4, minH: 2 },
      },
      {
        sourceId: "B",
        rect: { x: 0, y: 6, w: 5, h: 2 },
        constraints: { defaultW: 5, defaultH: 2, minW: 5, minH: 2 },
      },
    ];
    const swappedMultiStep = swapGridItems(multiStepLayout, "B", -3, 12);
    expectNoOverlaps(swappedMultiStep);
    expect(swappedMultiStep.map((item) => item.sourceId)).toEqual([
      "T",
      "B",
      "R",
      "O",
      "A",
    ]);
  });
});
