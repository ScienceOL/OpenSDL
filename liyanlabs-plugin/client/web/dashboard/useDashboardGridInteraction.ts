import {
  useCallback,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  GRID_GAP,
  GRID_ROW_HEIGHT,
  MAX_PANEL_HEIGHT,
  MAX_PANEL_Y,
  compactGrid,
  gridColumnWidth,
  gridRectToPixels,
  gridTotalHeight,
  moveGridItem,
  placedLayoutsEqual,
  resizeGridItem,
  stepGridItemByKeyboard,
  type GridColumns,
  type PixelRect,
  type PlacedGridPanel,
} from "../../shared/core/dashboardGrid";

export type ResizeDirection = "se" | "e" | "s";
export type InteractionMode = "drag" | ResizeDirection;

interface ActiveInteraction {
  readonly mode: InteractionMode;
  readonly sourceId: string;
  readonly pointerId: number;
  readonly captureTarget: HTMLElement;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startPixels: PixelRect;
  readonly columns: GridColumns;
  readonly containerWidth: number;
  readonly baseItems: readonly PlacedGridPanel[];
  previewItems: readonly PlacedGridPanel[];
  lastSnapPrimary: number;
  lastSnapSecondary: number;
  latestClientX: number;
  latestClientY: number;
  lastAppliedClientX: number;
  lastAppliedClientY: number;
  rafId: number;
  activated: boolean;
}

interface WindowInteractionListeners {
  readonly onPointerMove: (event: PointerEvent) => void;
  readonly onPointerUp: (event: PointerEvent) => void;
  readonly onPointerCancel: (event: PointerEvent) => void;
  readonly onBlur: () => void;
}

type InteractionPreviewStep =
  | {
      readonly kind: "drag";
      readonly rawLeft: number;
      readonly rawTop: number;
      readonly activeOverlayBottom: number;
      readonly previewChanged: boolean;
    }
  | {
      readonly kind: "resize";
      readonly rawWidth: number;
      readonly rawHeight: number;
      readonly activeOverlayBottom: number;
      readonly previewChanged: boolean;
    };

const DRAG_THRESHOLD_PX = 4;

function advanceInteractionPreview(
  interaction: ActiveInteraction,
): InteractionPreviewStep | null {
  const deltaX = interaction.latestClientX - interaction.startClientX;
  const deltaY = interaction.latestClientY - interaction.startClientY;
  interaction.lastAppliedClientX = interaction.latestClientX;
  interaction.lastAppliedClientY = interaction.latestClientY;

  const colWidth = gridColumnWidth(
    interaction.containerWidth,
    interaction.columns,
    GRID_GAP,
  );
  const stepX = colWidth + GRID_GAP;
  const stepY = GRID_ROW_HEIGHT + GRID_GAP;

  if (interaction.mode === "drag") {
    const rawLeft = Math.max(
      0,
      Math.min(
        interaction.containerWidth - interaction.startPixels.width,
        interaction.startPixels.left + deltaX,
      ),
    );
    const rawTop = Math.max(
      0,
      Math.min(MAX_PANEL_Y * stepY, interaction.startPixels.top + deltaY),
    );
    const snapX = Math.round(rawLeft / stepX);
    const snapY = Math.round(rawTop / stepY);
    let previewChanged = false;
    if (
      snapX !== interaction.lastSnapPrimary ||
      snapY !== interaction.lastSnapSecondary
    ) {
      interaction.lastSnapPrimary = snapX;
      interaction.lastSnapSecondary = snapY;
      interaction.previewItems = moveGridItem(
        interaction.baseItems,
        interaction.sourceId,
        snapX,
        snapY,
        interaction.columns,
        true,
      );
      previewChanged = true;
    }
    return {
      kind: "drag",
      rawLeft,
      rawTop,
      activeOverlayBottom: Math.round(
        rawTop + interaction.startPixels.height + GRID_GAP,
      ),
      previewChanged,
    };
  }

  const activeItem = interaction.baseItems.find(
    (item) => item.sourceId === interaction.sourceId,
  );
  if (!activeItem) return null;

  const clampedMinW = Math.min(
    activeItem.constraints.minW,
    interaction.columns,
  );
  const minWidthPx =
    clampedMinW * colWidth + Math.max(clampedMinW - 1, 0) * GRID_GAP;
  const maxWidthPx = interaction.containerWidth - interaction.startPixels.left;
  const minHeightPx =
    activeItem.constraints.minH * GRID_ROW_HEIGHT +
    Math.max(activeItem.constraints.minH - 1, 0) * GRID_GAP;
  const maxHeightPx =
    MAX_PANEL_HEIGHT * GRID_ROW_HEIGHT + (MAX_PANEL_HEIGHT - 1) * GRID_GAP;

  const allowWidth = interaction.mode === "se" || interaction.mode === "e";
  const allowHeight = interaction.mode === "se" || interaction.mode === "s";
  const rawWidth = allowWidth
    ? Math.max(
        minWidthPx,
        Math.min(maxWidthPx, interaction.startPixels.width + deltaX),
      )
    : interaction.startPixels.width;
  const rawHeight = allowHeight
    ? Math.max(
        minHeightPx,
        Math.min(maxHeightPx, interaction.startPixels.height + deltaY),
      )
    : interaction.startPixels.height;

  const snapW = allowWidth
    ? Math.round((rawWidth + GRID_GAP) / stepX)
    : activeItem.rect.w;
  const snapH = allowHeight
    ? Math.round((rawHeight + GRID_GAP) / stepY)
    : activeItem.rect.h;

  let previewChanged = false;
  if (
    snapW !== interaction.lastSnapPrimary ||
    snapH !== interaction.lastSnapSecondary
  ) {
    interaction.lastSnapPrimary = snapW;
    interaction.lastSnapSecondary = snapH;
    interaction.previewItems = resizeGridItem(
      interaction.baseItems,
      interaction.sourceId,
      snapW,
      snapH,
      interaction.columns,
      true,
    );
    previewChanged = true;
  }
  return {
    kind: "resize",
    rawWidth,
    rawHeight,
    activeOverlayBottom: Math.round(
      interaction.startPixels.top + rawHeight + GRID_GAP,
    ),
    previewChanged,
  };
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-drag-handle="true"]')) return false;
  return Boolean(
    target.closest(
      'button, a, input, select, textarea, [role="button"], [data-no-drag="true"]',
    ),
  );
}

function applyRectToElement(
  element: HTMLElement,
  pixels: PixelRect,
  includeSize: boolean,
) {
  element.style.transform = `translate3d(${pixels.left}px, ${pixels.top}px, 0)`;
  if (includeSize) {
    element.style.width = `${pixels.width}px`;
    element.style.height = `${pixels.height}px`;
  }
}

function trySetPointerCapture(target: HTMLElement, pointerId: number): boolean {
  try {
    target.setPointerCapture(pointerId);
    return true;
  } catch {
    return false;
  }
}

function tryReleasePointerCapture(
  target: HTMLElement,
  pointerId: number,
): boolean {
  try {
    if (!target.hasPointerCapture(pointerId)) return false;
    target.releasePointerCapture(pointerId);
    return true;
  } catch {
    return false;
  }
}

export interface DashboardGridInteractionController {
  readonly gridRef: RefObject<HTMLDivElement | null>;
  readonly placeholderRef: RefObject<HTMLDivElement | null>;
  readonly placeholderBadgeRef: RefObject<HTMLSpanElement | null>;
  readonly registerItemElement: (
    sourceId: string,
    element: HTMLElement | null,
  ) => void;
  readonly beginInteraction: (
    mode: InteractionMode,
    sourceId: string,
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  readonly handleKeyboardStep: (
    sourceId: string,
    deltaCol: number,
    deltaRow: number,
    resize?: boolean,
  ) => void;
}

export function useDashboardGridInteraction({
  items,
  containerWidth,
  columns,
  onCommit,
}: {
  items: readonly PlacedGridPanel[];
  containerWidth: number;
  columns: GridColumns;
  onCommit: (nextItems: readonly PlacedGridPanel[]) => void;
}): DashboardGridInteractionController {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const placeholderRef = useRef<HTMLDivElement | null>(null);
  const placeholderBadgeRef = useRef<HTMLSpanElement | null>(null);
  const itemElementsRef = useRef(new Map<string, HTMLElement>());
  const interactionRef = useRef<ActiveInteraction | null>(null);
  const windowListenersRef = useRef<WindowInteractionListeners | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const containerWidthRef = useRef(containerWidth);
  containerWidthRef.current = containerWidth;
  const columnsRef = useRef(columns);
  columnsRef.current = columns;

  const registerItemElement = useCallback(
    (sourceId: string, element: HTMLElement | null) => {
      if (element) {
        itemElementsRef.current.set(sourceId, element);
      } else {
        itemElementsRef.current.delete(sourceId);
      }
    },
    [],
  );

  const detachWindowListeners = useCallback(() => {
    const listeners = windowListenersRef.current;
    if (!listeners) return;
    windowListenersRef.current = null;
    window.removeEventListener("pointermove", listeners.onPointerMove);
    window.removeEventListener("pointerup", listeners.onPointerUp);
    window.removeEventListener("pointercancel", listeners.onPointerCancel);
    window.removeEventListener("blur", listeners.onBlur);
  }, []);

  const syncSiblingsAndPlaceholder = useCallback(
    (interaction: ActiveInteraction, activeOverlayBottom: number) => {
      const gridElement = gridRef.current;
      const placeholder = placeholderRef.current;
      const badge = placeholderBadgeRef.current;
      for (const item of interaction.previewItems) {
        const pixels = gridRectToPixels(
          item.rect,
          interaction.containerWidth,
          interaction.columns,
          GRID_ROW_HEIGHT,
          GRID_GAP,
        );
        if (item.sourceId === interaction.sourceId) {
          if (placeholder) {
            applyRectToElement(placeholder, pixels, true);
            placeholder.style.opacity = "1";
          }
          if (badge) {
            badge.textContent = `${item.rect.w} × ${item.rect.h}`;
          }
        } else {
          const siblingElement = itemElementsRef.current.get(item.sourceId);
          if (siblingElement) {
            applyRectToElement(siblingElement, pixels, false);
          }
        }
      }
      if (gridElement) {
        const layoutHeight = gridTotalHeight(
          interaction.previewItems,
          GRID_ROW_HEIGHT,
          GRID_GAP,
        );
        gridElement.style.height = `${Math.max(layoutHeight, activeOverlayBottom)}px`;
      }
    },
    [],
  );

  const applyInteractionFrame = useCallback(
    (interaction: ActiveInteraction) => {
      const activeElement = itemElementsRef.current.get(interaction.sourceId);
      if (!activeElement) return;

      const deltaX = interaction.latestClientX - interaction.startClientX;
      const deltaY = interaction.latestClientY - interaction.startClientY;
      const justActivated = !interaction.activated;

      if (justActivated) {
        if (
          interaction.mode === "drag" &&
          Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX
        ) {
          interaction.lastAppliedClientX = interaction.latestClientX;
          interaction.lastAppliedClientY = interaction.latestClientY;
          return;
        }
        interaction.activated = true;
        const gridElement = gridRef.current;
        if (gridElement) gridElement.dataset.gridInteracting = "true";
        activeElement.dataset.gridActive = "true";
        activeElement.style.transition = "none";
        activeElement.style.zIndex = "40";
        activeElement.style.willChange = "transform, width, height";
        trySetPointerCapture(interaction.captureTarget, interaction.pointerId);
      }

      const step = advanceInteractionPreview(interaction);
      if (!step) return;

      if (step.kind === "drag") {
        activeElement.style.transform = `translate3d(${Math.round(step.rawLeft)}px, ${Math.round(step.rawTop)}px, 0)`;
      } else {
        activeElement.style.width = `${Math.round(step.rawWidth)}px`;
        activeElement.style.height = `${Math.round(step.rawHeight)}px`;
      }

      if (justActivated || step.previewChanged) {
        syncSiblingsAndPlaceholder(
          interaction,
          step.previewChanged
            ? step.activeOverlayBottom
            : interaction.startPixels.top + interaction.startPixels.height,
        );
      }
    },
    [syncSiblingsAndPlaceholder],
  );

  const flushFrame = useCallback(() => {
    const interaction = interactionRef.current;
    if (!interaction) return;
    interaction.rafId = 0;
    applyInteractionFrame(interaction);
  }, [applyInteractionFrame]);

  const finishInteraction = useCallback(
    (cancelled: boolean) => {
      const interaction = interactionRef.current;
      if (!interaction) return;
      if (interaction.rafId !== 0) {
        cancelAnimationFrame(interaction.rafId);
        interaction.rafId = 0;
      }
      interactionRef.current = null;
      detachWindowListeners();
      tryReleasePointerCapture(
        interaction.captureTarget,
        interaction.pointerId,
      );

      const hasPendingPointerDelta =
        interaction.latestClientX !== interaction.lastAppliedClientX ||
        interaction.latestClientY !== interaction.lastAppliedClientY;

      if (!interaction.activated) {
        if (cancelled || !hasPendingPointerDelta) {
          return;
        }
        const deltaX = interaction.latestClientX - interaction.startClientX;
        const deltaY = interaction.latestClientY - interaction.startClientY;
        if (
          interaction.mode === "drag" &&
          Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        const step = advanceInteractionPreview(interaction);
        if (!step || !step.previewChanged) {
          return;
        }
        const settledItems = compactGrid(
          interaction.previewItems,
          interaction.columns,
        );
        if (!placedLayoutsEqual(interaction.baseItems, settledItems)) {
          onCommitRef.current(settledItems);
        }
        return;
      }

      if (!cancelled && hasPendingPointerDelta) {
        advanceInteractionPreview(interaction);
      }

      const gridElement = gridRef.current;
      const placeholder = placeholderRef.current;
      const activeElement = itemElementsRef.current.get(interaction.sourceId);

      if (gridElement) {
        delete gridElement.dataset.gridInteracting;
      }
      if (placeholder) {
        placeholder.style.opacity = "0";
      }
      if (activeElement) {
        delete activeElement.dataset.gridActive;
        activeElement.style.transition = "";
        activeElement.style.zIndex = "";
        activeElement.style.willChange = "";
      }

      const settledItems = cancelled
        ? itemsRef.current
        : compactGrid(interaction.previewItems, interaction.columns);
      const reconcileWidth = cancelled
        ? containerWidthRef.current
        : interaction.containerWidth;
      const reconcileColumns = cancelled
        ? columnsRef.current
        : interaction.columns;

      for (const item of settledItems) {
        const element = itemElementsRef.current.get(item.sourceId);
        if (!element) continue;
        const pixels = gridRectToPixels(
          item.rect,
          reconcileWidth,
          reconcileColumns,
          GRID_ROW_HEIGHT,
          GRID_GAP,
        );
        applyRectToElement(element, pixels, true);
      }
      if (gridElement) {
        gridElement.style.height = `${gridTotalHeight(settledItems, GRID_ROW_HEIGHT, GRID_GAP)}px`;
      }
      if (
        !cancelled &&
        !placedLayoutsEqual(interaction.baseItems, settledItems)
      ) {
        onCommitRef.current(settledItems);
      }
    },
    [detachWindowListeners],
  );

  useEffect(() => {
    const interaction = interactionRef.current;
    if (!interaction) return;
    if (
      interaction.containerWidth !== containerWidth ||
      interaction.columns !== columns ||
      !placedLayoutsEqual(interaction.baseItems, items)
    ) {
      finishInteraction(true);
    }
  }, [columns, containerWidth, finishInteraction, items]);

  useEffect(() => {
    return () => {
      detachWindowListeners();
      const interaction = interactionRef.current;
      if (!interaction) return;
      interactionRef.current = null;
      if (interaction.rafId !== 0) {
        cancelAnimationFrame(interaction.rafId);
      }
      tryReleasePointerCapture(
        interaction.captureTarget,
        interaction.pointerId,
      );
    };
  }, [detachWindowListeners]);

  const beginInteraction = useCallback(
    (
      mode: InteractionMode,
      sourceId: string,
      event: ReactPointerEvent<HTMLElement>,
    ) => {
      if (event.button !== 0) return;
      if ((mode === "e" || mode === "se") && columns === 1) return;
      if (mode === "drag" && isInteractiveTarget(event.target)) return;
      if (interactionRef.current) {
        finishInteraction(true);
      }
      const currentItems = itemsRef.current;
      const item = currentItems.find(
        (candidate) => candidate.sourceId === sourceId,
      );
      if (!item) return;
      const startPixels = gridRectToPixels(
        item.rect,
        containerWidth,
        columns,
        GRID_ROW_HEIGHT,
        GRID_GAP,
      );
      if (mode !== "drag") {
        event.preventDefault();
        event.stopPropagation();
        trySetPointerCapture(event.currentTarget, event.pointerId);
      }
      const interaction: ActiveInteraction = {
        mode,
        sourceId,
        pointerId: event.pointerId,
        captureTarget: event.currentTarget,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPixels,
        columns,
        containerWidth,
        baseItems: currentItems,
        previewItems: currentItems,
        lastSnapPrimary: mode === "drag" ? item.rect.x : item.rect.w,
        lastSnapSecondary: mode === "drag" ? item.rect.y : item.rect.h,
        latestClientX: event.clientX,
        latestClientY: event.clientY,
        lastAppliedClientX: event.clientX,
        lastAppliedClientY: event.clientY,
        rafId: 0,
        activated: false,
      };
      interactionRef.current = interaction;

      const onPointerMove = (moveEvent: PointerEvent) => {
        const active = interactionRef.current;
        if (!active || moveEvent.pointerId !== active.pointerId) return;
        active.latestClientX = moveEvent.clientX;
        active.latestClientY = moveEvent.clientY;
        if (active.rafId === 0) {
          let frameCompleted = false;
          const frameId = requestAnimationFrame(() => {
            frameCompleted = true;
            flushFrame();
          });
          if (!frameCompleted && interactionRef.current === active) {
            active.rafId = frameId;
          }
        }
      };
      const onPointerUp = (upEvent: PointerEvent) => {
        const active = interactionRef.current;
        if (!active || upEvent.pointerId !== active.pointerId) return;
        active.latestClientX = upEvent.clientX;
        active.latestClientY = upEvent.clientY;
        finishInteraction(false);
      };
      const onPointerCancel = (cancelEvent: PointerEvent) => {
        const active = interactionRef.current;
        if (!active || cancelEvent.pointerId !== active.pointerId) return;
        finishInteraction(true);
      };
      const onBlur = () => {
        finishInteraction(true);
      };
      windowListenersRef.current = {
        onPointerMove,
        onPointerUp,
        onPointerCancel,
        onBlur,
      };
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      window.addEventListener("blur", onBlur);
    },
    [columns, containerWidth, finishInteraction, flushFrame],
  );

  const handleKeyboardStep = useCallback(
    (sourceId: string, deltaCol: number, deltaRow: number, resize = false) => {
      const currentItems = itemsRef.current;
      const nextItems = stepGridItemByKeyboard(
        currentItems,
        sourceId,
        deltaCol,
        deltaRow,
        resize,
        columns,
      );
      if (!placedLayoutsEqual(currentItems, nextItems)) {
        onCommitRef.current(nextItems);
      }
    },
    [columns],
  );

  return {
    gridRef,
    placeholderRef,
    placeholderBadgeRef,
    registerItemElement,
    beginInteraction,
    handleKeyboardStep,
  };
}
