import {
  OPENSDL_DASHBOARD_COLUMNS,
  OPENSDL_DASHBOARD_MAX_HEIGHT,
  OPENSDL_DASHBOARD_MAX_Y,
  type OpenSDLDashboardGridRect,
  type OpenSDLDashboardPanel,
} from "./openSDLDashboardLayout";
import type { LaboratoryEntry } from "./laboratoryDevices";

export const WIDGET_TOPOLOGY = "widget:topology";
export const WIDGET_SUMMARY = "widget:summary";
export const WIDGET_DEVICES = "widget:devices";
export const WIDGET_NODES = "widget:nodes";

export const DASHBOARD_WIDGET_IDS = [
  WIDGET_TOPOLOGY,
  WIDGET_SUMMARY,
  WIDGET_DEVICES,
  WIDGET_NODES,
] as const;

export type DashboardWidgetId = (typeof DASHBOARD_WIDGET_IDS)[number];
export type GridColumns = 12 | 6 | 1;

export const GRID_COLUMNS = OPENSDL_DASHBOARD_COLUMNS;
export const MAX_PANEL_HEIGHT = OPENSDL_DASHBOARD_MAX_HEIGHT;
export const MAX_PANEL_Y = OPENSDL_DASHBOARD_MAX_Y;
export const GRID_ROW_HEIGHT = 56;
export const GRID_GAP = 12;

export interface PanelConstraints {
  readonly defaultW: number;
  readonly defaultH: number;
  readonly minW: number;
  readonly minH: number;
}

export interface PlacedGridPanel {
  readonly sourceId: string;
  readonly rect: OpenSDLDashboardGridRect;
  readonly constraints: PanelConstraints;
}

export interface PixelRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export function isDashboardWidgetId(
  sourceId: string,
): sourceId is DashboardWidgetId {
  return (DASHBOARD_WIDGET_IDS as readonly string[]).includes(sourceId);
}

export function resolveGridColumns(containerWidth: number): GridColumns {
  if (containerWidth >= 860) return 12;
  if (containerWidth >= 520) return 6;
  return 1;
}

export function dashboardStorageKey(
  layoutId: string,
  columns: GridColumns,
  scope?: "native",
): string {
  if (scope === "native") return `native:${columns}:${layoutId}`;
  return columns === GRID_COLUMNS ? layoutId : `${columns}:${layoutId}`;
}

export function isPanelWide(
  rect: OpenSDLDashboardGridRect,
  columns: number,
): boolean {
  return rect.w >= Math.ceil((columns * 2) / 3);
}

export function panelConstraints(
  sourceId: string,
  entry?: LaboratoryEntry,
  columns: GridColumns = GRID_COLUMNS,
): PanelConstraints {
  const scaleWidth = (value: number) =>
    columns === 1
      ? 1
      : Math.max(
          1,
          Math.min(columns, Math.round((value * columns) / GRID_COLUMNS)),
        );
  switch (sourceId) {
    case WIDGET_TOPOLOGY:
      return {
        defaultW: scaleWidth(12),
        defaultH: 7,
        minW: scaleWidth(4),
        minH: 5,
      };
    case WIDGET_SUMMARY:
      return {
        defaultW: scaleWidth(12),
        defaultH: 2,
        minW: scaleWidth(3),
        minH: 2,
      };
    case WIDGET_DEVICES:
      return {
        defaultW: columns === 6 ? 3 : scaleWidth(7),
        defaultH: 6,
        minW: scaleWidth(4),
        minH: 4,
      };
    case WIDGET_NODES:
      return {
        defaultW: columns === 6 ? 3 : scaleWidth(5),
        defaultH: 6,
        minW: scaleWidth(3),
        minH: 3,
      };
    default:
      if (entry?.camera) {
        return {
          defaultW: scaleWidth(6),
          defaultH: 5,
          minW: scaleWidth(3),
          minH: 4,
        };
      }
      return {
        defaultW: scaleWidth(4),
        defaultH: 4,
        minW: scaleWidth(3),
        minH: 3,
      };
  }
}

export function rectsOverlap(
  first: OpenSDLDashboardGridRect,
  second: OpenSDLDashboardGridRect,
): boolean {
  return (
    first.x < second.x + second.w &&
    first.x + first.w > second.x &&
    first.y < second.y + second.h &&
    first.y + first.h > second.y
  );
}

function finiteInteger(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.round(value) : fallback;
}

function clampMinConstraints(
  constraints: PanelConstraints,
  columns: GridColumns,
): { minW: number; minH: number } {
  return {
    minW: Math.min(Math.max(1, finiteInteger(constraints.minW, 1)), columns),
    minH: Math.max(
      1,
      Math.min(MAX_PANEL_HEIGHT, finiteInteger(constraints.minH, 1)),
    ),
  };
}

export function clampGridRect(
  rect: OpenSDLDashboardGridRect,
  constraints: PanelConstraints,
  columns: GridColumns = GRID_COLUMNS,
): OpenSDLDashboardGridRect {
  const { minW, minH } = clampMinConstraints(constraints, columns);
  const clampedW = Math.max(
    minW,
    Math.min(columns, finiteInteger(rect.w, minW)),
  );
  const clampedH = Math.max(
    minH,
    Math.min(MAX_PANEL_HEIGHT, finiteInteger(rect.h, minH)),
  );
  const clampedX = Math.max(
    0,
    Math.min(columns - clampedW, finiteInteger(rect.x, 0)),
  );
  const clampedY = Math.min(MAX_PANEL_Y, Math.max(0, finiteInteger(rect.y, 0)));
  return { x: clampedX, y: clampedY, w: clampedW, h: clampedH };
}

export function comparePanelsByReadingOrder(
  first: { readonly sourceId: string; readonly rect: OpenSDLDashboardGridRect },
  second: {
    readonly sourceId: string;
    readonly rect: OpenSDLDashboardGridRect;
  },
): number {
  if (first.rect.y !== second.rect.y) return first.rect.y - second.rect.y;
  if (first.rect.x !== second.rect.x) return first.rect.x - second.rect.x;
  return first.sourceId.localeCompare(second.sourceId);
}

function findFirstOverlap(
  placed: readonly PlacedGridPanel[],
  rect: OpenSDLDashboardGridRect,
): PlacedGridPanel | undefined {
  for (const other of placed) {
    if (rectsOverlap(rect, other.rect)) return other;
  }
  return undefined;
}

function findCeilingY(
  placed: readonly PlacedGridPanel[],
  rect: OpenSDLDashboardGridRect,
): number {
  let ceiling = 0;
  for (const other of placed) {
    if (
      other.rect.x < rect.x + rect.w &&
      other.rect.x + other.rect.w > rect.x &&
      other.rect.y + other.rect.h <= rect.y
    ) {
      ceiling = Math.max(ceiling, other.rect.y + other.rect.h);
    }
  }
  return ceiling;
}

function placeWithoutOverlap(
  placed: readonly PlacedGridPanel[],
  rect: OpenSDLDashboardGridRect,
  columns: GridColumns,
): OpenSDLDashboardGridRect {
  let nextRect = {
    ...rect,
    y: Math.min(MAX_PANEL_Y, Math.max(0, finiteInteger(rect.y, 0))),
  };
  let blocker = findFirstOverlap(placed, nextRect);
  if (!blocker) {
    return {
      ...nextRect,
      y: Math.min(MAX_PANEL_Y, findCeilingY(placed, nextRect)),
    };
  }
  while (blocker) {
    const candidateY = blocker.rect.y + blocker.rect.h;
    if (candidateY > MAX_PANEL_Y) {
      return findNextFreeRect(
        placed.map((item) => item.rect),
        nextRect.w,
        nextRect.h,
        columns,
      );
    }
    nextRect = { ...nextRect, y: candidateY };
    blocker = findFirstOverlap(placed, nextRect);
  }
  return nextRect;
}

export function compactGrid(
  items: readonly PlacedGridPanel[],
  columns: GridColumns = GRID_COLUMNS,
  priorityId?: string,
  pinPriority = false,
): PlacedGridPanel[] {
  const clamped = items.map((item) => ({
    ...item,
    rect: clampGridRect(item.rect, item.constraints, columns),
  }));
  const priorityItem = priorityId
    ? clamped.find((item) => item.sourceId === priorityId)
    : undefined;
  const remaining = (
    priorityItem
      ? clamped.filter((item) => item.sourceId !== priorityItem.sourceId)
      : clamped
  ).sort(comparePanelsByReadingOrder);

  const placed: PlacedGridPanel[] = [];
  if (priorityItem) {
    placed.push(priorityItem);
  }
  for (const item of remaining) {
    placed.push({
      ...item,
      rect: placeWithoutOverlap(placed, item.rect, columns),
    });
  }

  if (priorityItem && !pinPriority && priorityItem.rect.y > 0) {
    return compactGrid(placed, columns);
  }

  return placed.sort(comparePanelsByReadingOrder);
}

export function moveGridItem(
  items: readonly PlacedGridPanel[],
  sourceId: string,
  targetX: number,
  targetY: number,
  columns: GridColumns = GRID_COLUMNS,
  pinActive = false,
): PlacedGridPanel[] {
  const current = items.find((item) => item.sourceId === sourceId);
  if (!current) return [...items];
  const desired = clampGridRect(
    {
      ...current.rect,
      x: finiteInteger(targetX, 0),
      y: finiteInteger(targetY, 0),
    },
    current.constraints,
    columns,
  );
  if (
    desired.x === current.rect.x &&
    desired.y === current.rect.y &&
    desired.w === current.rect.w &&
    desired.h === current.rect.h
  ) {
    return [...items];
  }
  const updated = items.map((item) =>
    item.sourceId === sourceId ? { ...item, rect: desired } : item,
  );
  return compactGrid(updated, columns, sourceId, pinActive);
}

export function resizeGridItem(
  items: readonly PlacedGridPanel[],
  sourceId: string,
  targetW: number,
  targetH: number,
  columns: GridColumns = GRID_COLUMNS,
  pinActive = false,
): PlacedGridPanel[] {
  const current = items.find((item) => item.sourceId === sourceId);
  if (!current) return [...items];
  const { minW, minH } = clampMinConstraints(current.constraints, columns);
  const maxW = Math.max(minW, columns - current.rect.x);
  const safeW = finiteInteger(targetW, minW);
  const safeH = finiteInteger(targetH, minH);
  const desired = clampGridRect(
    {
      ...current.rect,
      w: Math.min(maxW, safeW),
      h: safeH,
    },
    current.constraints,
    columns,
  );
  if (
    desired.w === current.rect.w &&
    desired.h === current.rect.h &&
    desired.x === current.rect.x &&
    desired.y === current.rect.y
  ) {
    return [...items];
  }
  const updated = items.map((item) =>
    item.sourceId === sourceId ? { ...item, rect: desired } : item,
  );
  return compactGrid(updated, columns, sourceId, pinActive);
}

export function togglePanelWidth(
  items: readonly PlacedGridPanel[],
  panelId: string,
  columns: GridColumns = GRID_COLUMNS,
  wide?: boolean,
): PlacedGridPanel[] {
  const target = items.find((item) => item.sourceId === panelId);
  if (!target || columns === 1) return [...items];
  const makeWide = wide ?? !isPanelWide(target.rect, columns);
  const wideTarget = isDashboardWidgetId(panelId)
    ? columns
    : Math.max(Math.ceil((columns * 2) / 3), target.constraints.defaultW);
  const standardTarget = Math.min(
    Math.max(target.constraints.minW, Math.floor(columns / 2)),
    target.constraints.defaultW,
  );
  const desiredW = makeWide ? wideTarget : standardTarget;
  const adjusted =
    target.rect.x + desiredW > columns
      ? items.map((item) =>
          item.sourceId === panelId
            ? {
                ...item,
                rect: {
                  ...item.rect,
                  x: Math.max(0, columns - desiredW),
                },
              }
            : item,
        )
      : items;
  return resizeGridItem(adjusted, panelId, desiredW, target.rect.h, columns);
}

function matchesReadingOrder(
  result: readonly PlacedGridPanel[],
  expectedIds: readonly string[],
): boolean {
  return (
    result.length === expectedIds.length &&
    result.every((item, index) => item.sourceId === expectedIds[index])
  );
}

function placeMonotonicallyAfter(
  placed: readonly PlacedGridPanel[],
  item: PlacedGridPanel,
  columns: GridColumns,
): OpenSDLDashboardGridRect {
  const clamped = clampGridRect(item.rect, item.constraints, columns);
  if (placed.length === 0) {
    return { ...clamped, x: 0, y: 0 };
  }
  const previous = placed[placed.length - 1];
  const maxBottom = Math.min(
    MAX_PANEL_Y,
    placed.reduce(
      (bottom, entry) => Math.max(bottom, entry.rect.y + entry.rect.h),
      0,
    ),
  );
  for (let row = previous.rect.y; row <= maxBottom; row += 1) {
    const startCol = row === previous.rect.y ? previous.rect.x + 1 : 0;
    for (let col = startCol; col <= columns - clamped.w; col += 1) {
      const candidate: OpenSDLDashboardGridRect = {
        ...clamped,
        x: col,
        y: row,
      };
      if (findFirstOverlap(placed, candidate)) continue;
      const settledY = findCeilingY(placed, candidate);
      if (
        settledY > previous.rect.y ||
        (settledY === previous.rect.y && col > previous.rect.x)
      ) {
        return { ...candidate, y: settledY };
      }
    }
  }
  return findNextFreeRect(
    placed.map((entry) => entry.rect),
    clamped.w,
    clamped.h,
    columns,
  );
}

function compactWithSwappedRects(
  ordered: readonly PlacedGridPanel[],
  firstId: string,
  firstRect: OpenSDLDashboardGridRect,
  secondId: string,
  secondRect: OpenSDLDashboardGridRect,
  columns: GridColumns,
): PlacedGridPanel[] {
  return compactGrid(
    ordered.map((item) => {
      if (item.sourceId === firstId) return { ...item, rect: firstRect };
      if (item.sourceId === secondId) return { ...item, rect: secondRect };
      return item;
    }),
    columns,
  );
}

export function swapGridItems(
  items: readonly PlacedGridPanel[],
  panelId: string,
  delta: number,
  columns: GridColumns = GRID_COLUMNS,
): PlacedGridPanel[] {
  if (delta === 0) return [...items];
  const ordered = [...items].sort(comparePanelsByReadingOrder);
  const fromIndex = ordered.findIndex((item) => item.sourceId === panelId);
  if (fromIndex < 0) return [...items];
  const targetIndex = fromIndex + delta;
  if (targetIndex < 0 || targetIndex >= ordered.length) return [...items];
  const earlierIndex = Math.min(fromIndex, targetIndex);
  const laterIndex = Math.max(fromIndex, targetIndex);
  const earlier = ordered[earlierIndex];
  const later = ordered[laterIndex];
  const others = ordered.filter(
    (item) =>
      item.sourceId !== earlier.sourceId && item.sourceId !== later.sourceId,
  );
  const targetOrder = [
    ...ordered.slice(0, earlierIndex),
    later,
    ...ordered.slice(earlierIndex + 1, laterIndex),
    earlier,
    ...ordered.slice(laterIndex + 1),
  ];
  const expectedIds = targetOrder.map((item) => item.sourceId);

  if (
    earlier.rect.y === later.rect.y &&
    laterIndex === earlierIndex + 1 &&
    earlier.rect.x + earlier.rect.w === later.rect.x
  ) {
    const rowY = earlier.rect.y;
    const newLaterX = Math.max(
      0,
      Math.min(columns - later.rect.w, earlier.rect.x),
    );
    const newLaterRect: OpenSDLDashboardGridRect = {
      ...later.rect,
      x: newLaterX,
      y: rowY,
    };
    const newEarlierRect: OpenSDLDashboardGridRect = {
      ...earlier.rect,
      x: newLaterX + later.rect.w,
      y: rowY,
    };
    if (
      newLaterX + later.rect.w + earlier.rect.w <= columns &&
      !findFirstOverlap(others, newLaterRect) &&
      !findFirstOverlap(others, newEarlierRect)
    ) {
      const candidate = compactWithSwappedRects(
        ordered,
        later.sourceId,
        newLaterRect,
        earlier.sourceId,
        newEarlierRect,
        columns,
      );
      if (matchesReadingOrder(candidate, expectedIds)) {
        return candidate;
      }
    }
  }

  const laterAtEarlier = clampGridRect(
    { ...later.rect, x: earlier.rect.x, y: earlier.rect.y },
    later.constraints,
    columns,
  );
  const earlierAtLater = clampGridRect(
    { ...earlier.rect, x: later.rect.x, y: later.rect.y },
    earlier.constraints,
    columns,
  );
  if (
    !findFirstOverlap(others, laterAtEarlier) &&
    !findFirstOverlap(others, earlierAtLater) &&
    !rectsOverlap(laterAtEarlier, earlierAtLater)
  ) {
    const direct = compactWithSwappedRects(
      ordered,
      later.sourceId,
      laterAtEarlier,
      earlier.sourceId,
      earlierAtLater,
      columns,
    );
    if (matchesReadingOrder(direct, expectedIds)) {
      return direct;
    }
  }

  const placed: PlacedGridPanel[] = compactGrid(
    ordered.slice(0, earlierIndex),
    columns,
  );
  for (const item of targetOrder.slice(earlierIndex)) {
    placed.push({
      ...item,
      rect: placeMonotonicallyAfter(placed, item, columns),
    });
  }
  return compactGrid(placed, columns);
}

export function stepGridItemByKeyboard(
  items: readonly PlacedGridPanel[],
  sourceId: string,
  deltaX: number,
  deltaY: number,
  resize: boolean,
  columns: GridColumns = GRID_COLUMNS,
): PlacedGridPanel[] {
  const current = items.find((item) => item.sourceId === sourceId);
  if (!current) return [...items];
  const safeDeltaX = finiteInteger(deltaX, 0);
  const safeDeltaY = finiteInteger(deltaY, 0);
  if (safeDeltaX === 0 && safeDeltaY === 0) return [...items];
  if (resize) {
    return resizeGridItem(
      items,
      sourceId,
      current.rect.w + safeDeltaX,
      current.rect.h + safeDeltaY,
      columns,
    );
  }
  let nextItems: PlacedGridPanel[] = [...items];
  if (safeDeltaY !== 0) {
    const neighbor = nextItems
      .filter(
        (other) =>
          other.sourceId !== sourceId &&
          other.rect.x < current.rect.x + current.rect.w &&
          current.rect.x < other.rect.x + other.rect.w,
      )
      .map((other) => ({
        other,
        distance:
          safeDeltaY > 0
            ? other.rect.y - (current.rect.y + current.rect.h)
            : current.rect.y - (other.rect.y + other.rect.h),
      }))
      .filter((entry) => entry.distance >= 0)
      .sort(
        (left, right) =>
          left.distance - right.distance ||
          comparePanelsByReadingOrder(left.other, right.other),
      )[0]?.other;
    if (neighbor) {
      const swapped = nextItems.map((item) => {
        if (item.sourceId === sourceId) {
          return { ...item, rect: { ...item.rect, y: neighbor.rect.y } };
        }
        if (item.sourceId === neighbor.sourceId) {
          return { ...item, rect: { ...item.rect, y: current.rect.y } };
        }
        return item;
      });
      nextItems = compactGrid(swapped, columns);
    }
  }
  if (safeDeltaX !== 0) {
    const updatedCurrent = nextItems.find((item) => item.sourceId === sourceId);
    if (updatedCurrent) {
      nextItems = moveGridItem(
        nextItems,
        sourceId,
        updatedCurrent.rect.x + safeDeltaX,
        updatedCurrent.rect.y,
        columns,
      );
    }
  }
  return nextItems;
}

export function findNextFreeRect(
  existing: readonly OpenSDLDashboardGridRect[],
  width: number,
  height: number,
  columns: GridColumns = GRID_COLUMNS,
): OpenSDLDashboardGridRect {
  const clampedW = Math.max(1, Math.min(columns, finiteInteger(width, 1)));
  const clampedH = Math.max(
    1,
    Math.min(MAX_PANEL_HEIGHT, finiteInteger(height, 1)),
  );
  const maxY = Math.min(
    MAX_PANEL_Y,
    existing.reduce((bottom, rect) => {
      const safeY = Math.max(0, finiteInteger(rect.y, 0));
      const safeH = Math.max(1, finiteInteger(rect.h, 1));
      return Math.max(bottom, safeY + safeH);
    }, 0),
  );
  for (let row = 0; row <= Math.min(MAX_PANEL_Y, maxY + 1); row += 1) {
    for (let column = 0; column <= columns - clampedW; column += 1) {
      const candidate: OpenSDLDashboardGridRect = {
        x: column,
        y: row,
        w: clampedW,
        h: clampedH,
      };
      if (!existing.some((rect) => rectsOverlap(candidate, rect))) {
        return candidate;
      }
    }
  }
  return { x: 0, y: maxY, w: clampedW, h: clampedH };
}

export function pickStarterEntry(
  entries: readonly LaboratoryEntry[],
): LaboratoryEntry | undefined {
  return (
    entries.find(({ camera, device }) => camera && device?.online !== false) ??
    entries.find(({ camera }) => camera) ??
    entries[0]
  );
}

export function createDefaultDashboardPanels(
  entries: readonly LaboratoryEntry[],
  columns: GridColumns = GRID_COLUMNS,
  includeWidgets = true,
): OpenSDLDashboardPanel[] {
  const starter = pickStarterEntry(entries);
  const sourceIds: string[] = includeWidgets ? [...DASHBOARD_WIDGET_IDS] : [];
  if (starter) sourceIds.push(starter.id);

  const panels: OpenSDLDashboardPanel[] = [];
  const placedRects: OpenSDLDashboardGridRect[] = [];
  for (const sourceId of sourceIds) {
    const entry = starter && sourceId === starter.id ? starter : undefined;
    const constraints = panelConstraints(sourceId, entry, columns);
    const grid = findNextFreeRect(
      placedRects,
      constraints.defaultW,
      constraints.defaultH,
      columns,
    );
    placedRects.push(grid);
    panels.push({ sourceId, grid });
  }
  return panels;
}

export function placedToPanels(
  placed: readonly PlacedGridPanel[],
): OpenSDLDashboardPanel[] {
  return [...placed]
    .sort(comparePanelsByReadingOrder)
    .map((item) => ({ sourceId: item.sourceId, grid: item.rect }));
}

export function panelsToPlaced(
  panels: readonly OpenSDLDashboardPanel[],
  entries: readonly LaboratoryEntry[],
  columns: GridColumns = GRID_COLUMNS,
): PlacedGridPanel[] {
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  const unique: PlacedGridPanel[] = [];
  for (const panel of panels) {
    if (!panel.sourceId || seen.has(panel.sourceId)) continue;
    seen.add(panel.sourceId);
    const constraints = panelConstraints(
      panel.sourceId,
      entryById.get(panel.sourceId),
      columns,
    );
    unique.push({
      sourceId: panel.sourceId,
      rect: clampGridRect(panel.grid, constraints, columns),
      constraints,
    });
  }
  return compactGrid(unique, columns);
}

export function normalizeDashboardPanels(
  saved: readonly OpenSDLDashboardPanel[] | undefined,
  entries: readonly LaboratoryEntry[],
  columns: GridColumns = GRID_COLUMNS,
  includeWidgets = true,
): PlacedGridPanel[] {
  if (saved === undefined) {
    return panelsToPlaced(
      createDefaultDashboardPanels(entries, columns, includeWidgets),
      entries,
      columns,
    );
  }
  if (saved.length === 0) return [];
  return panelsToPlaced(saved, entries, columns);
}

export function placedLayoutsEqual(
  first: readonly PlacedGridPanel[],
  second: readonly PlacedGridPanel[],
): boolean {
  if (first.length !== second.length) return false;
  const secondById = new Map(second.map((item) => [item.sourceId, item.rect]));
  if (secondById.size !== second.length) return false;
  const seenFirst = new Set<string>();
  return first.every((item) => {
    if (seenFirst.has(item.sourceId)) return false;
    seenFirst.add(item.sourceId);
    const other = secondById.get(item.sourceId);
    return (
      other !== undefined &&
      item.rect.x === other.x &&
      item.rect.y === other.y &&
      item.rect.w === other.w &&
      item.rect.h === other.h
    );
  });
}

export function gridColumnWidth(
  containerWidth: number,
  columns: GridColumns,
  gap = GRID_GAP,
): number {
  const usable = Math.max(
    containerWidth - gap * Math.max(columns - 1, 0),
    columns,
  );
  return usable / columns;
}

export function gridRectToPixels(
  rect: OpenSDLDashboardGridRect,
  containerWidth: number,
  columns: GridColumns,
  rowHeight = GRID_ROW_HEIGHT,
  gap = GRID_GAP,
): PixelRect {
  const colWidth = gridColumnWidth(containerWidth, columns, gap);
  return {
    left: Math.round(rect.x * (colWidth + gap)),
    top: Math.round(rect.y * (rowHeight + gap)),
    width: Math.round(rect.w * colWidth + Math.max(rect.w - 1, 0) * gap),
    height: Math.round(rect.h * rowHeight + Math.max(rect.h - 1, 0) * gap),
  };
}

export function gridTotalHeight(
  items: readonly PlacedGridPanel[],
  rowHeight = GRID_ROW_HEIGHT,
  gap = GRID_GAP,
): number {
  const maxBottom = items.reduce(
    (bottom, item) => Math.max(bottom, item.rect.y + item.rect.h),
    0,
  );
  if (maxBottom === 0) return 0;
  return maxBottom * rowHeight + Math.max(maxBottom - 1, 0) * gap;
}
