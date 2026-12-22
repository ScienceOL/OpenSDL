// @vitest-environment jsdom
import { act, useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  isPanelWide,
  panelConstraints,
  type PlacedGridPanel,
} from "../../shared/core/dashboardGrid";
import {
  DashboardGrid,
  useDashboardContainerMetrics,
  type DashboardPanelRenderControls,
} from "./DashboardGrid";
import { DashboardPanelFrame } from "./DashboardPanelFrame";
import {
  installMockAnimationFrames,
  installMockResizeObserver,
} from "./__fixtures__/gridTestHelpers";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key.split(".").at(-1) ?? key,
    i18n: { resolvedLanguage: "en" },
  }),
}));

function makePlacedPanel(
  sourceId: string,
  rect: PlacedGridPanel["rect"],
): PlacedGridPanel {
  return {
    sourceId,
    rect,
    constraints: panelConstraints(sourceId, undefined, 12),
  };
}

function TestDashboardGrid({
  initialItems,
  editing = false,
  onCommit,
  headerActionPanelId,
  onRenderPanel,
}: {
  initialItems: readonly PlacedGridPanel[];
  editing?: boolean;
  onCommit: (nextItems: readonly PlacedGridPanel[]) => void;
  headerActionPanelId?: string;
  onRenderPanel?: (sourceId: string) => void;
}) {
  const { containerRef, containerWidth, columns } =
    useDashboardContainerMetrics();
  const [items, setItems] = useState<readonly PlacedGridPanel[]>(initialItems);
  const handleCommit = useCallback(
    (nextItems: readonly PlacedGridPanel[]) => {
      setItems(nextItems);
      onCommit(nextItems);
    },
    [onCommit],
  );
  const renderPanel = useCallback(
    (item: PlacedGridPanel, controls: DashboardPanelRenderControls) => {
      onRenderPanel?.(item.sourceId);
      return (
        <DashboardPanelFrame
          panelId={item.sourceId}
          wide={isPanelWide(item.rect, columns)}
          canResizeWidth={controls.columns > 1}
          title={item.sourceId}
          headerExtra={
            item.sourceId === headerActionPanelId ? (
              <button type="button" data-header-action="openDetails">
                <svg aria-hidden="true" viewBox="0 0 12 12" />
                openDetails
              </button>
            ) : undefined
          }
          onDragHandlePointerDown={controls.onDragHandlePointerDown}
          onKeyboardStep={controls.onKeyboardStep}
        >
          <div>{item.sourceId}</div>
        </DashboardPanelFrame>
      );
    },
    [columns, headerActionPanelId, onRenderPanel],
  );

  return (
    <div ref={containerRef}>
      <DashboardGrid
        items={items}
        containerWidth={containerWidth}
        columns={columns}
        editing={editing}
        onCommit={handleCommit}
        renderPanel={renderPanel}
      />
    </div>
  );
}

async function mountTestGrid(
  props: {
    initialItems: readonly PlacedGridPanel[];
    editing?: boolean;
    headerActionPanelId?: string;
    onRenderPanel?: (sourceId: string) => void;
  },
  run: (context: {
    container: HTMLDivElement;
    onCommit: ReturnType<
      typeof vi.fn<(items: readonly PlacedGridPanel[]) => void>
    >;
  }) => Promise<void>,
) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onCommit = vi.fn<(items: readonly PlacedGridPanel[]) => void>();
  try {
    await act(() =>
      root.render(<TestDashboardGrid {...props} onCommit={onCommit} />),
    );
    await run({ container, onCommit });
  } finally {
    await act(() => root.unmount());
  }
}

function dispatchPointer(
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerup",
  pointerId: number,
  clientX: number,
  clientY: number,
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      ...(type === "pointerdown" ? { button: 0 } : {}),
      pointerId,
      clientX,
      clientY,
    }),
  );
}

it("resizes a panel via the SE resize handle and commits updated dimensions", async () => {
  const animationFrames = installMockAnimationFrames({ immediate: true });
  try {
    await mountTestGrid(
      {
        initialItems: [
          makePlacedPanel("widget:topology", { x: 0, y: 0, w: 12, h: 7 }),
          makePlacedPanel("cam131", { x: 0, y: 7, w: 6, h: 5 }),
        ],
      },
      async ({ container, onCommit }) => {
        const topologyCell = container.querySelector<HTMLElement>(
          '[data-grid-item="widget:topology"]',
        )!;
        const eastHandle = topologyCell.querySelector<HTMLElement>(
          '[data-dashboard-resize-handle="e"]',
        )!;
        const southHandle = topologyCell.querySelector<HTMLElement>(
          '[data-dashboard-resize-handle="s"]',
        )!;
        const resizeHandle = topologyCell.querySelector<HTMLElement>(
          '[data-dashboard-resize-handle="se"]',
        )!;
        for (const handle of [eastHandle, southHandle, resizeHandle]) {
          expect(handle.tagName).toBe("DIV");
          expect(handle.getAttribute("aria-hidden")).toBe("true");
          expect(handle.getAttribute("role")).toBeNull();
        }
        expect(
          container.querySelector("button[data-dashboard-resize-handle]"),
        ).toBeNull();
        expect(
          container.querySelector(
            '[data-dashboard-resize-handle][role="separator"]',
          ),
        ).toBeNull();
        await act(async () => {
          dispatchPointer(resizeHandle, "pointerdown", 1, 1120, 460);
          dispatchPointer(window, "pointermove", 1, 740, 590);
          dispatchPointer(window, "pointerup", 1, 740, 590);
        });
        expect(onCommit).toHaveBeenCalledTimes(1);
        const committedTopology = onCommit.mock.calls[0][0].find(
          (panel) => panel.sourceId === "widget:topology",
        );
        expect(committedTopology?.rect.w).toBeLessThan(12);
        expect(committedTopology?.rect.h).toBeGreaterThan(7);
      },
    );
  } finally {
    animationFrames.restore();
  }
});

it("starts drag from the grip handle and ignores pointer drags on header button SVG icons", async () => {
  const animationFrames = installMockAnimationFrames({ immediate: true });
  try {
    await mountTestGrid(
      {
        initialItems: [
          makePlacedPanel("cam131", { x: 0, y: 0, w: 6, h: 5 }),
          makePlacedPanel("widget:summary", { x: 6, y: 0, w: 6, h: 2 }),
        ],
        headerActionPanelId: "cam131",
      },
      async ({ container, onCommit }) => {
        const grid = container.querySelector<HTMLElement>(
          '[data-slot="dashboard-grid"]',
        )!;
        const cameraPanel = container.querySelector<HTMLElement>(
          '[data-panel-id="cam131"]',
        )!;
        const buttonSvg = cameraPanel.querySelector(
          'header button[data-header-action="openDetails"] svg',
        );
        expect(buttonSvg).not.toBeNull();

        await act(async () => {
          dispatchPointer(buttonSvg!, "pointerdown", 1, 400, 20);
          dispatchPointer(window, "pointermove", 1, 820, 20);
        });
        expect(grid.dataset.gridInteracting).toBeUndefined();
        await act(async () => {
          dispatchPointer(window, "pointerup", 1, 820, 20);
        });
        expect(onCommit).not.toHaveBeenCalled();

        const dragHandle = cameraPanel.querySelector<HTMLElement>(
          '[data-drag-handle="true"]',
        );
        expect(dragHandle).not.toBeNull();
        await act(async () => {
          dispatchPointer(dragHandle!, "pointerdown", 2, 40, 20);
          dispatchPointer(window, "pointermove", 2, 620, 20);
        });
        expect(grid.dataset.gridInteracting).toBe("true");
        await act(async () => {
          dispatchPointer(window, "pointerup", 2, 620, 20);
        });
        expect(grid.dataset.gridInteracting).toBeUndefined();
        expect(onCommit).toHaveBeenCalledTimes(1);
        const committedCamera = onCommit.mock.calls[0][0].find(
          (panel) => panel.sourceId === "cam131",
        );
        expect(committedCamera?.rect.x).toBeGreaterThan(0);
      },
    );
  } finally {
    animationFrames.restore();
  }
});

it("batches pointermove updates into a single animation frame and flushes pending work on pointerup", async () => {
  const animationFrames = installMockAnimationFrames();
  try {
    await mountTestGrid(
      {
        initialItems: [
          makePlacedPanel("widget:topology", { x: 0, y: 0, w: 12, h: 7 }),
        ],
      },
      async ({ container, onCommit }) => {
        const topologyCell = container.querySelector<HTMLElement>(
          '[data-grid-item="widget:topology"]',
        )!;
        const grid = container.querySelector<HTMLElement>(
          '[data-slot="dashboard-grid"]',
        )!;
        const placeholder = container.querySelector<HTMLElement>(
          '[data-slot="dashboard-grid-placeholder"]',
        )!;
        const resizeHandle = topologyCell.querySelector<HTMLElement>(
          '[data-dashboard-resize-handle="se"]',
        )!;
        const observedTransientAttrs: string[] = [];
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            if (record.attributeName) {
              observedTransientAttrs.push(
                `${(record.target as HTMLElement).dataset.slot ?? (record.target as HTMLElement).dataset.gridItem}:${record.attributeName}`,
              );
            }
          }
        });
        observer.observe(grid, {
          attributes: true,
          attributeFilter: ["data-grid-interacting"],
        });
        observer.observe(topologyCell, {
          attributes: true,
          attributeFilter: ["data-grid-active"],
        });
        observer.observe(placeholder, {
          attributes: true,
          attributeFilter: ["style"],
        });
        await act(async () => {
          dispatchPointer(resizeHandle, "pointerdown", 1, 1120, 460);
          dispatchPointer(window, "pointermove", 1, 960, 510);
          dispatchPointer(window, "pointermove", 1, 740, 590);
          expect(animationFrames.pendingCount).toBe(1);
          dispatchPointer(window, "pointerup", 1, 740, 590);
        });
        for (const record of observer.takeRecords()) {
          if (record.attributeName) {
            observedTransientAttrs.push(
              `${(record.target as HTMLElement).dataset.slot ?? (record.target as HTMLElement).dataset.gridItem}:${record.attributeName}`,
            );
          }
        }
        observer.disconnect();
        expect(observedTransientAttrs).toEqual([]);
        expect(placeholder.style.opacity).toBe("");
        expect(grid.dataset.gridInteracting).toBeUndefined();
        expect(topologyCell.dataset.gridActive).toBeUndefined();
        expect(animationFrames.pendingCount).toBe(0);
        expect(onCommit).toHaveBeenCalledTimes(1);
        const committedTopology = onCommit.mock.calls[0][0].find(
          (panel) => panel.sourceId === "widget:topology",
        );
        expect(committedTopology?.rect.w).toBeLessThan(12);
        expect(committedTopology?.rect.h).toBeGreaterThan(7);
      },
    );
  } finally {
    animationFrames.restore();
  }
});

it("applies the final pointerup delta even when no animation frame is pending", async () => {
  const animationFrames = installMockAnimationFrames();
  try {
    await mountTestGrid(
      {
        initialItems: [
          makePlacedPanel("widget:topology", { x: 0, y: 0, w: 12, h: 7 }),
        ],
      },
      async ({ container, onCommit }) => {
        const topologyCell = container.querySelector<HTMLElement>(
          '[data-grid-item="widget:topology"]',
        )!;
        const resizeHandle = topologyCell.querySelector<HTMLElement>(
          '[data-dashboard-resize-handle="se"]',
        )!;
        await act(async () => {
          dispatchPointer(resizeHandle, "pointerdown", 7, 1120, 460);
          dispatchPointer(window, "pointermove", 7, 1080, 470);
          expect(animationFrames.flushAll()).toBe(1);
          expect(animationFrames.pendingCount).toBe(0);
          dispatchPointer(window, "pointerup", 7, 680, 660);
        });
        expect(onCommit).toHaveBeenCalledTimes(1);
        const committedTopology = onCommit.mock.calls[0][0].find(
          (panel) => panel.sourceId === "widget:topology",
        );
        expect(committedTopology?.rect.w).toBeLessThan(10);
        expect(committedTopology?.rect.h).toBeGreaterThan(8);
      },
    );
  } finally {
    animationFrames.restore();
  }
});

it("commits keyboard panel resizes and moves through DashboardGrid controls without duplicate hook handlers", async () => {
  await mountTestGrid(
    {
      initialItems: [
        makePlacedPanel("widget:topology", { x: 0, y: 0, w: 12, h: 7 }),
        makePlacedPanel("cam131", { x: 0, y: 7, w: 6, h: 5 }),
      ],
    },
    async ({ container, onCommit }) => {
      const topologyGrip = container.querySelector<HTMLButtonElement>(
        '[data-panel-id="widget:topology"] [data-drag-handle="true"]',
      )!;
      await act(async () => {
        topologyGrip.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowLeft",
            shiftKey: true,
            bubbles: true,
          }),
        );
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      const resizedTopology = onCommit.mock.calls[0][0].find(
        (panel) => panel.sourceId === "widget:topology",
      );
      expect(resizedTopology?.rect.w).toBe(11);

      const cameraGrip = container.querySelector<HTMLButtonElement>(
        '[data-panel-id="cam131"] [data-drag-handle="true"]',
      )!;
      await act(async () => {
        cameraGrip.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowRight",
            bubbles: true,
          }),
        );
      });
      expect(onCommit).toHaveBeenCalledTimes(2);
      const movedCamera = onCommit.mock.calls[1][0].find(
        (panel) => panel.sourceId === "cam131",
      );
      expect(movedCamera?.rect.x).toBe(1);
    },
  );
});

it("reconciles panel DOM styles to the new containerWidth and cancels interaction when resized mid-drag", async () => {
  const animationFrames = installMockAnimationFrames({ immediate: true });
  const resizeObserver = installMockResizeObserver();
  try {
    await mountTestGrid(
      {
        initialItems: [
          makePlacedPanel("widget:topology", { x: 0, y: 0, w: 12, h: 7 }),
        ],
      },
      async ({ container, onCommit }) => {
        const grid = container.querySelector<HTMLElement>(
          '[data-slot="dashboard-grid"]',
        )!;
        expect(grid.className).not.toContain(" osdl:select-none");
        expect(grid.className).toContain(
          "osdl:data-[grid-interacting=true]:select-none",
        );
        const topologyCell = container.querySelector<HTMLElement>(
          '[data-grid-item="widget:topology"]',
        )!;
        const dragHandle = topologyCell.querySelector<HTMLElement>(
          '[data-drag-handle="true"]',
        )!;

        await act(async () => {
          dispatchPointer(dragHandle, "pointerdown", 5, 40, 20);
          dispatchPointer(window, "pointermove", 5, 120, 160);
        });
        expect(grid.dataset.gridInteracting).toBe("true");
        expect(topologyCell.style.width).toBe("1120px");

        await resizeObserver.emitWidth(900);
        expect(grid.dataset.gridInteracting).toBeUndefined();
        expect(topologyCell.style.width).toBe("900px");
        expect(topologyCell.style.transform).toBe("translate3d(0px, 0px, 0)");
        expect(onCommit).not.toHaveBeenCalled();
      },
    );
  } finally {
    resizeObserver.restore();
    animationFrames.restore();
  }
});

it("toggles data-grid-active imperatively during pointer drag and resize without re-rendering panel content", async () => {
  const animationFrames = installMockAnimationFrames({ immediate: true });
  const onRenderPanel = vi.fn<(sourceId: string) => void>();
  try {
    await mountTestGrid(
      {
        initialItems: [
          makePlacedPanel("cam131", { x: 0, y: 0, w: 6, h: 5 }),
          makePlacedPanel("widget:summary", { x: 6, y: 0, w: 6, h: 2 }),
        ],
        onRenderPanel,
      },
      async ({ container, onCommit }) => {
        const grid = container.querySelector<HTMLElement>(
          '[data-slot="dashboard-grid"]',
        )!;
        const cameraCell = container.querySelector<HTMLElement>(
          '[data-grid-item="cam131"]',
        )!;
        const dragHandle = cameraCell.querySelector<HTMLElement>(
          '[data-drag-handle="true"]',
        )!;
        const resizeHandle = cameraCell.querySelector<HTMLElement>(
          '[data-dashboard-resize-handle="se"]',
        )!;

        const initialRenderCalls = onRenderPanel.mock.calls.length;
        expect(initialRenderCalls).toBe(2);

        await act(async () => {
          dispatchPointer(dragHandle, "pointerdown", 10, 40, 20);
          dispatchPointer(window, "pointermove", 10, 220, 20);
        });
        expect(grid.dataset.gridInteracting).toBe("true");
        expect(cameraCell.dataset.gridActive).toBe("true");
        expect(onRenderPanel).toHaveBeenCalledTimes(initialRenderCalls);

        await act(async () => {
          dispatchPointer(window, "pointermove", 10, 40, 20);
          dispatchPointer(window, "pointerup", 10, 40, 20);
        });
        expect(grid.dataset.gridInteracting).toBeUndefined();
        expect(cameraCell.dataset.gridActive).toBeUndefined();
        expect(onCommit).not.toHaveBeenCalled();
        expect(onRenderPanel).toHaveBeenCalledTimes(initialRenderCalls);

        await act(async () => {
          dispatchPointer(resizeHandle, "pointerdown", 11, 550, 340);
          dispatchPointer(window, "pointermove", 11, 700, 420);
        });
        expect(grid.dataset.gridInteracting).toBe("true");
        expect(cameraCell.dataset.gridActive).toBe("true");
        expect(onRenderPanel).toHaveBeenCalledTimes(initialRenderCalls);

        await act(async () => {
          dispatchPointer(window, "pointermove", 11, 550, 340);
          dispatchPointer(window, "pointerup", 11, 550, 340);
        });
        expect(grid.dataset.gridInteracting).toBeUndefined();
        expect(cameraCell.dataset.gridActive).toBeUndefined();
        expect(onCommit).not.toHaveBeenCalled();
        expect(onRenderPanel).toHaveBeenCalledTimes(initialRenderCalls);
      },
    );
  } finally {
    animationFrames.restore();
  }
});

it("exits early on non-activated clicks without mutating panel styles and commits fast drag flicks cleanly", async () => {
  const animationFrames = installMockAnimationFrames();
  try {
    await mountTestGrid(
      {
        initialItems: [
          makePlacedPanel("cam131", { x: 0, y: 0, w: 6, h: 5 }),
          makePlacedPanel("widget:summary", { x: 6, y: 0, w: 6, h: 2 }),
        ],
      },
      async ({ container, onCommit }) => {
        const grid = container.querySelector<HTMLElement>(
          '[data-slot="dashboard-grid"]',
        )!;
        const placeholder = container.querySelector<HTMLElement>(
          '[data-slot="dashboard-grid-placeholder"]',
        )!;
        const cameraCell = container.querySelector<HTMLElement>(
          '[data-grid-item="cam131"]',
        )!;
        const summaryCell = container.querySelector<HTMLElement>(
          '[data-grid-item="widget:summary"]',
        )!;
        const dragHandle = cameraCell.querySelector<HTMLElement>(
          '[data-drag-handle="true"]',
        )!;
        const resizeHandle = cameraCell.querySelector<HTMLElement>(
          '[data-dashboard-resize-handle="se"]',
        )!;

        const clickMutations: string[] = [];
        const clickObserver = new MutationObserver((records) => {
          for (const record of records) {
            if (record.attributeName) {
              clickMutations.push(record.attributeName);
            }
          }
        });
        for (const node of [grid, placeholder, cameraCell, summaryCell]) {
          clickObserver.observe(node, {
            attributes: true,
            attributeFilter: [
              "style",
              "data-grid-interacting",
              "data-grid-active",
            ],
          });
        }
        await act(async () => {
          dispatchPointer(dragHandle, "pointerdown", 20, 40, 20);
          dispatchPointer(window, "pointermove", 20, 42, 21);
          dispatchPointer(window, "pointerup", 20, 42, 21);
          dispatchPointer(resizeHandle, "pointerdown", 22, 550, 340);
          dispatchPointer(window, "pointerup", 22, 550, 340);
        });
        for (const record of clickObserver.takeRecords()) {
          if (record.attributeName) {
            clickMutations.push(record.attributeName);
          }
        }
        clickObserver.disconnect();
        expect(clickMutations).toEqual([]);
        expect(onCommit).not.toHaveBeenCalled();

        const transientFlickAttrs: string[] = [];
        const flickObserver = new MutationObserver((records) => {
          for (const record of records) {
            if (record.attributeName) {
              transientFlickAttrs.push(record.attributeName);
            }
          }
        });
        flickObserver.observe(grid, {
          attributes: true,
          attributeFilter: ["data-grid-interacting"],
        });
        flickObserver.observe(cameraCell, {
          attributes: true,
          attributeFilter: ["data-grid-active"],
        });
        flickObserver.observe(placeholder, {
          attributes: true,
          attributeFilter: ["style"],
        });

        await act(async () => {
          dispatchPointer(dragHandle, "pointerdown", 21, 40, 20);
          dispatchPointer(window, "pointermove", 21, 620, 20);
          expect(animationFrames.pendingCount).toBe(1);
          dispatchPointer(window, "pointerup", 21, 620, 20);
        });
        for (const record of flickObserver.takeRecords()) {
          if (record.attributeName) {
            transientFlickAttrs.push(record.attributeName);
          }
        }
        flickObserver.disconnect();
        expect(transientFlickAttrs).toEqual([]);
        expect(placeholder.style.opacity).toBe("");
        expect(cameraCell.style.willChange).toBe("");
        expect(animationFrames.pendingCount).toBe(0);
        expect(onCommit).toHaveBeenCalledTimes(1);
        const committedCamera = onCommit.mock.calls[0][0].find(
          (panel) => panel.sourceId === "cam131",
        );
        expect(committedCamera?.rect.x).toBeGreaterThan(0);
      },
    );
  } finally {
    animationFrames.restore();
  }
});
