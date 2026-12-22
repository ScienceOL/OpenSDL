import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  GRID_GAP,
  GRID_ROW_HEIGHT,
  gridRectToPixels,
  gridTotalHeight,
  resolveGridColumns,
  type GridColumns,
  type PixelRect,
  type PlacedGridPanel,
} from "../../shared/core/dashboardGrid";
import {
  useDashboardGridInteraction,
  type InteractionMode,
} from "./useDashboardGridInteraction";

export interface DashboardPanelRenderControls {
  readonly index: number;
  readonly columns: number;
  readonly onDragHandlePointerDown: (
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  readonly onKeyboardStep: (
    deltaCol: number,
    deltaRow: number,
    resize?: boolean,
  ) => void;
}

interface DashboardGridCellProps {
  readonly item: PlacedGridPanel;
  readonly index: number;
  readonly pixels: PixelRect;
  readonly columns: GridColumns;
  readonly editing: boolean;
  readonly registerElement: (
    sourceId: string,
    element: HTMLElement | null,
  ) => void;
  readonly beginInteraction: (
    mode: InteractionMode,
    sourceId: string,
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  readonly onKeyboardStep: (
    sourceId: string,
    deltaCol: number,
    deltaRow: number,
    resize?: boolean,
  ) => void;
  readonly renderPanel: (
    item: PlacedGridPanel,
    controls: DashboardPanelRenderControls,
  ) => ReactNode;
}

const FALLBACK_WIDTH = 1120;

export function useDashboardContainerMetrics(): {
  containerRef: RefObject<HTMLDivElement | null>;
  containerWidth: number;
  columns: GridColumns;
} {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(FALLBACK_WIDTH);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const measured = element.clientWidth;
      if (measured > 0) setContainerWidth(Math.round(measured));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((observerEntries) => {
      const width =
        observerEntries[0]?.contentRect.width ?? element.clientWidth;
      if (width > 0) setContainerWidth(Math.round(width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const columns = useMemo(
    () => resolveGridColumns(containerWidth),
    [containerWidth],
  );
  return { containerRef, containerWidth, columns };
}

export function DashboardGrid({
  items,
  containerWidth,
  columns,
  editing,
  onCommit,
  renderPanel,
}: {
  items: readonly PlacedGridPanel[];
  containerWidth: number;
  columns: GridColumns;
  editing: boolean;
  onCommit: (nextItems: readonly PlacedGridPanel[]) => void;
  renderPanel: (
    item: PlacedGridPanel,
    controls: DashboardPanelRenderControls,
  ) => ReactNode;
}) {
  const {
    gridRef,
    placeholderRef,
    placeholderBadgeRef,
    registerItemElement,
    beginInteraction,
    handleKeyboardStep,
  } = useDashboardGridInteraction({
    items,
    containerWidth,
    columns,
    onCommit,
  });

  const totalHeight = useMemo(
    () => gridTotalHeight(items, GRID_ROW_HEIGHT, GRID_GAP),
    [items],
  );

  return (
    <div
      ref={gridRef}
      data-slot="dashboard-grid"
      data-grid-columns={columns}
      className="osdl:group/grid osdl:relative osdl:w-full osdl:data-[grid-interacting=true]:select-none"
      style={{ height: `${totalHeight}px` }}
    >
      <div
        ref={placeholderRef}
        aria-hidden="true"
        data-slot="dashboard-grid-placeholder"
        className="osdl:pointer-events-none osdl:absolute osdl:top-0 osdl:left-0 osdl:z-0 osdl:flex osdl:items-end osdl:justify-end osdl:rounded-sm osdl:border osdl:border-dashed osdl:border-primary/45 osdl:bg-primary/5 osdl:p-2 osdl:opacity-0 osdl:transition-[transform,width,height,opacity] osdl:duration-150 osdl:ease-out"
      >
        <span
          ref={placeholderBadgeRef}
          className="osdl:rounded-[3px] osdl:bg-card/90 osdl:px-1.5 osdl:py-0.5 osdl:font-mono osdl:text-2xs osdl:text-foreground osdl:border osdl:border-border/80"
        />
      </div>

      {items.map((item, index) => {
        const pixels = gridRectToPixels(
          item.rect,
          containerWidth,
          columns,
          GRID_ROW_HEIGHT,
          GRID_GAP,
        );
        return (
          <DashboardGridCell
            key={item.sourceId}
            item={item}
            index={index}
            pixels={pixels}
            columns={columns}
            editing={editing}
            registerElement={registerItemElement}
            beginInteraction={beginInteraction}
            onKeyboardStep={handleKeyboardStep}
            renderPanel={renderPanel}
          />
        );
      })}
    </div>
  );
}

function DashboardGridCell({
  item,
  index,
  pixels,
  columns,
  editing,
  registerElement,
  beginInteraction,
  onKeyboardStep,
  renderPanel,
}: DashboardGridCellProps) {
  const setCellRef = useCallback(
    (element: HTMLDivElement | null) => {
      registerElement(item.sourceId, element);
    },
    [item.sourceId, registerElement],
  );
  const handleDragHandlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      beginInteraction("drag", item.sourceId, event);
    },
    [beginInteraction, item.sourceId],
  );
  const handleCellKeyboardStep = useCallback(
    (deltaCol: number, deltaRow: number, resize?: boolean) => {
      onKeyboardStep(item.sourceId, deltaCol, deltaRow, resize);
    },
    [item.sourceId, onKeyboardStep],
  );

  return (
    <div
      ref={setCellRef}
      data-grid-item={item.sourceId}
      data-grid-rect={`${item.rect.x},${item.rect.y},${item.rect.w},${item.rect.h}`}
      className="osdl:group/panel osdl:@container/panel osdl:absolute osdl:top-0 osdl:left-0 osdl:z-10 osdl:transition-transform osdl:duration-150 osdl:ease-out osdl:data-[grid-active=true]:rounded-sm osdl:data-[grid-active=true]:ring-2 osdl:data-[grid-active=true]:ring-ring osdl:data-[grid-active=true]:shadow-lg"
      style={{
        transform: `translate3d(${pixels.left}px, ${pixels.top}px, 0)`,
        width: `${pixels.width}px`,
        height: `${pixels.height}px`,
        contain: "layout style",
      }}
    >
      <div className="osdl:h-full osdl:w-full osdl:group-data-[grid-interacting=true]/grid:pointer-events-none">
        {renderPanel(item, {
          index,
          columns,
          onDragHandlePointerDown: handleDragHandlePointerDown,
          onKeyboardStep: handleCellKeyboardStep,
        })}
      </div>

      {columns > 1 && (
        <div
          aria-hidden="true"
          data-dashboard-resize-handle="e"
          onPointerDown={(event) => beginInteraction("e", item.sourceId, event)}
          className="osdl:absolute osdl:top-3 osdl:right-0 osdl:bottom-4 osdl:z-20 osdl:w-1.5 osdl:cursor-ew-resize osdl:touch-none osdl:rounded-full osdl:opacity-0 osdl:select-none osdl:transition-opacity osdl:hover:bg-primary/40 osdl:hover:opacity-100"
        />
      )}
      <div
        aria-hidden="true"
        data-dashboard-resize-handle="s"
        onPointerDown={(event) => beginInteraction("s", item.sourceId, event)}
        className={`osdl:absolute osdl:bottom-0 osdl:left-3 osdl:z-20 osdl:h-1.5 osdl:cursor-ns-resize osdl:touch-none osdl:rounded-full osdl:opacity-0 osdl:select-none osdl:transition-opacity osdl:hover:bg-primary/40 osdl:hover:opacity-100 ${
          columns > 1 ? "osdl:right-4" : "osdl:right-3"
        }`}
      />
      {columns > 1 && (
        <div
          aria-hidden="true"
          data-dashboard-resize-handle="se"
          onPointerDown={(event) =>
            beginInteraction("se", item.sourceId, event)
          }
          className={`osdl:absolute osdl:right-0.5 osdl:bottom-0.5 osdl:z-30 osdl:grid osdl:size-5 osdl:cursor-nwse-resize osdl:touch-none osdl:place-items-center osdl:rounded-br-sm osdl:text-muted-foreground/70 osdl:select-none osdl:transition-opacity osdl:hover:text-foreground ${
            editing
              ? "osdl:opacity-100"
              : "osdl:opacity-35 osdl:group-hover/panel:opacity-100"
          }`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 12 12"
            className="osdl:size-3"
            fill="none"
          >
            <path
              d="M4 10.5L10.5 4M7.5 10.5L10.5 7.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      )}
    </div>
  );
}
