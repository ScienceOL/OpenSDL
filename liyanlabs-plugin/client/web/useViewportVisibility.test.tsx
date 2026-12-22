// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setDocumentVisibilityState } from "../shared/core/documentVisibility.testHelper";
import { ViewActiveProvider } from "../shared/core/viewActive";
import {
  ConnectionDiagram,
  DiagramMotion,
  DiagramTerminal,
  DiagramTransfer,
} from "./ConnectionDiagram";
import { useViewportVisibility } from "./useViewportVisibility";
import {
  installMockIntersectionObserver,
  installMockResizeObserver,
} from "./viewportVisibility.testHelper";

const motionFixture = vi.hoisted(() => ({
  reducedMotion: false,
}));

vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => motionFixture.reducedMotion,
}));

afterEach(() => {
  motionFixture.reducedMotion = false;
  setDocumentVisibilityState("visible");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useViewportVisibility", () => {
  it("requires an attached element when IntersectionObserver is unavailable and respects surface visibility", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const container = document.createElement("div");
    const root = createRoot(container);
    let latestVisible = false;
    function Probe({ mounted = true }: { mounted?: boolean }) {
      const { ref: elementRef, visible } =
        useViewportVisibility<HTMLDivElement>();
      latestVisible = visible;
      return mounted ? <div ref={elementRef} /> : null;
    }
    try {
      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={false}>
            <Probe mounted={false} />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(false);

      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={false}>
            <Probe mounted={true} />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(true);

      await act(() =>
        root.render(
          <ViewActiveProvider visible={false} active={false}>
            <Probe mounted={true} />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(false);

      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe mounted={true} />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(true);
    } finally {
      await act(() => root.unmount());
    }
  });

  it("starts false until the first IntersectionObserver entry and tracks bounds, document visibility, and split-pane visibility", async () => {
    const observer = installMockIntersectionObserver();
    const container = document.createElement("div");
    const root = createRoot(container);
    let latestVisible = false;
    function Probe() {
      const { ref: elementRef, visible } =
        useViewportVisibility<HTMLDivElement>();
      latestVisible = visible;
      return <div ref={elementRef} />;
    }
    try {
      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={false}>
            <Probe />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(false);
      expect(observer.observerCount).toBe(1);

      await act(() => observer.emit(true, 400, 300));
      expect(latestVisible).toBe(true);

      await act(() => observer.emit(false, 400, 300));
      expect(latestVisible).toBe(false);

      await act(() => observer.emit(true, 400, 300));
      expect(latestVisible).toBe(true);

      await act(() => observer.emit(true, 0, 300));
      expect(latestVisible).toBe(false);

      await act(() => observer.emit(true, 400, 0));
      expect(latestVisible).toBe(false);

      await act(() => observer.emit(true, 400, 300));
      expect(latestVisible).toBe(true);

      await act(() => setDocumentVisibilityState("hidden"));
      expect(latestVisible).toBe(false);
      expect(observer.activeTargetCount).toBe(0);

      await act(() => setDocumentVisibilityState("visible"));
      expect(latestVisible).toBe(false);
      await act(() => observer.emit(true, 400, 300));
      expect(latestVisible).toBe(true);

      await act(() =>
        root.render(
          <ViewActiveProvider visible={false} active={false}>
            <Probe />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(false);
      expect(observer.activeTargetCount).toBe(0);
    } finally {
      await act(() => root.unmount());
      observer.restore();
    }
  });

  it("transitions an intersecting zero-sized element to visible via ResizeObserver without another IntersectionObserver callback", async () => {
    const intersection = installMockIntersectionObserver();
    const resize = installMockResizeObserver();
    const container = document.createElement("div");
    const root = createRoot(container);
    let latestVisible = false;
    function Probe() {
      const { ref: elementRef, visible } =
        useViewportVisibility<HTMLDivElement>();
      latestVisible = visible;
      return <div ref={elementRef} data-slot="resizable-target" />;
    }
    try {
      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe />
          </ViewActiveProvider>,
        ),
      );
      const target = container.querySelector('[data-slot="resizable-target"]')!;
      expect(intersection.observerCount).toBe(1);
      expect(resize.observerCount).toBe(1);
      expect(resize.isObserving(target)).toBe(true);

      await act(() => intersection.emit(true, 0, 300, target));
      expect(latestVisible).toBe(false);

      await act(() => resize.emit(400, 300, target));
      expect(latestVisible).toBe(true);

      await act(() => resize.emit(400, 0, target));
      expect(latestVisible).toBe(false);

      await act(() => resize.emit(400, 300, target));
      expect(latestVisible).toBe(true);
    } finally {
      await act(() => root.unmount());
      expect(intersection.activeTargetCount).toBe(0);
      expect(resize.activeTargetCount).toBe(0);
      resize.restore();
      intersection.restore();
    }
  });

  it("shares one IntersectionObserver and ResizeObserver across components and tears both down when idle", async () => {
    const intersection = installMockIntersectionObserver();
    const resize = installMockResizeObserver();
    const container = document.createElement("div");
    const root = createRoot(container);
    const visibility = new Map<string, boolean>();
    function Probe({ slot }: { slot: string }) {
      const { ref: elementRef, visible } =
        useViewportVisibility<HTMLDivElement>();
      visibility.set(slot, visible);
      return <div ref={elementRef} data-slot={slot} />;
    }
    try {
      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe slot="first" />
            <Probe slot="second" />
          </ViewActiveProvider>,
        ),
      );
      const firstTarget = container.querySelector('[data-slot="first"]')!;
      const secondTarget = container.querySelector('[data-slot="second"]')!;
      expect(intersection.observerCount).toBe(1);
      expect(resize.observerCount).toBe(1);
      expect(intersection.activeTargetCount).toBe(2);
      expect(resize.activeTargetCount).toBe(2);

      await act(() => intersection.emit(true, 200, 120, firstTarget));
      expect(visibility.get("first")).toBe(true);
      expect(visibility.get("second")).toBe(false);

      await act(() => intersection.emit(true, 320, 180, secondTarget));
      expect(visibility.get("second")).toBe(true);

      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe slot="first" />
          </ViewActiveProvider>,
        ),
      );
      expect(intersection.activeTargetCount).toBe(1);
      expect(resize.activeTargetCount).toBe(1);
      expect(intersection.isObserving(firstTarget)).toBe(true);
      expect(intersection.isObserving(secondTarget)).toBe(false);
    } finally {
      await act(() => root.unmount());
      expect(intersection.activeTargetCount).toBe(0);
      expect(resize.activeTargetCount).toBe(0);
      resize.restore();
      intersection.restore();
    }
  });

  it("attaches IntersectionObserver when a late-mounted element appears and skips observer creation while hidden", async () => {
    const observer = installMockIntersectionObserver();
    const container = document.createElement("div");
    const root = createRoot(container);
    let latestVisible = false;
    function Probe({ mounted }: { mounted: boolean }) {
      const { ref: elementRef, visible } =
        useViewportVisibility<HTMLDivElement>();
      latestVisible = visible;
      return mounted ? <div ref={elementRef} data-slot="late-target" /> : null;
    }
    try {
      await act(() =>
        root.render(
          <ViewActiveProvider visible={false} active={false}>
            <Probe mounted={true} />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(false);
      expect(observer.observerCount).toBe(0);

      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe mounted={false} />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(false);
      expect(observer.observerCount).toBe(0);

      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe mounted={true} />
          </ViewActiveProvider>,
        ),
      );
      const target = container.querySelector('[data-slot="late-target"]')!;
      expect(observer.observerCount).toBe(1);
      expect(observer.isObserving(target)).toBe(true);
      expect(latestVisible).toBe(false);

      await act(() => observer.emit(true, 320, 180, target));
      expect(latestVisible).toBe(true);

      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe mounted={false} />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(false);
      expect(observer.activeTargetCount).toBe(0);
    } finally {
      await act(() => root.unmount());
      observer.restore();
    }
  });

  it("stops ConnectionDiagram SMIL animations when ViewActiveProvider becomes hidden while keeping visible unfocused panes running", async () => {
    const observer = installMockIntersectionObserver();
    const container = document.createElement("div");
    const root = createRoot(container);
    const renderDiagram = (visible: boolean, active: boolean) =>
      act(() =>
        root.render(
          <ViewActiveProvider visible={visible} active={active}>
            <ConnectionDiagram
              title="Diagram"
              description="Connection diagram"
              steps={["One", "Two", "Three"]}
            >
              {(gradient) => (
                <>
                  <DiagramTerminal
                    title="Host"
                    color={gradient}
                    command="lab auth invite"
                    output="token"
                  />
                  <DiagramTransfer color={gradient}>
                    <circle r="4" />
                  </DiagramTransfer>
                  <DiagramMotion fallback={<g data-slot="static-fallback" />}>
                    <g data-slot="animated-branch" />
                  </DiagramMotion>
                </>
              )}
            </ConnectionDiagram>
          </ViewActiveProvider>,
        ),
      );
    try {
      await renderDiagram(false, false);
      expect(observer.observerCount).toBe(0);
      expect(container.querySelectorAll("animateTransform")).toHaveLength(0);
      expect(container.querySelectorAll("animate")).toHaveLength(0);
      expect(container.querySelectorAll("animateMotion")).toHaveLength(0);
      expect(
        container.querySelector('[data-slot="static-fallback"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-slot="animated-branch"]'),
      ).toBeNull();

      await renderDiagram(true, false);
      expect(observer.observerCount).toBe(1);
      expect(container.querySelectorAll("animateTransform")).toHaveLength(0);
      expect(
        container.querySelector('[data-slot="static-fallback"]'),
      ).not.toBeNull();

      await act(() => observer.emit(true, 520, 168));
      expect(container.querySelectorAll("animateTransform")).toHaveLength(1);
      expect(container.querySelectorAll("animate")).toHaveLength(2);
      expect(container.querySelectorAll("animateMotion")).toHaveLength(1);
      expect(
        container.querySelector('[data-slot="static-fallback"]'),
      ).toBeNull();
      expect(
        container.querySelector('[data-slot="animated-branch"]'),
      ).not.toBeNull();

      await renderDiagram(false, false);
      expect(container.querySelectorAll("animateTransform")).toHaveLength(0);
      expect(container.querySelectorAll("animate")).toHaveLength(0);
      expect(container.querySelectorAll("animateMotion")).toHaveLength(0);
      expect(
        container.querySelector('[data-slot="static-fallback"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-slot="animated-branch"]'),
      ).toBeNull();
    } finally {
      await act(() => root.unmount());
      observer.restore();
    }
  });

  it("omits ConnectionDiagram SMIL nodes and renders only static fallbacks when reduced motion is enabled", async () => {
    motionFixture.reducedMotion = true;
    const observer = installMockIntersectionObserver();
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <ConnectionDiagram
              title="Diagram"
              description="Connection diagram"
              steps={["One", "Two", "Three"]}
            >
              {(gradient) => (
                <>
                  <DiagramTerminal
                    title="Host"
                    color={gradient}
                    command="lab auth invite"
                    output="token"
                  />
                  <DiagramTransfer color={gradient}>
                    <circle r="4" />
                  </DiagramTransfer>
                  <DiagramMotion fallback={<g data-slot="static-fallback" />}>
                    <g data-slot="animated-branch" />
                  </DiagramMotion>
                </>
              )}
            </ConnectionDiagram>
          </ViewActiveProvider>,
        ),
      );
      await act(() => observer.emit(true, 520, 168));
      expect(container.querySelectorAll("animateTransform")).toHaveLength(0);
      expect(container.querySelectorAll("animate")).toHaveLength(0);
      expect(container.querySelectorAll("animateMotion")).toHaveLength(0);
      expect(
        container.querySelectorAll('[data-slot="static-fallback"]'),
      ).toHaveLength(1);
      expect(
        container.querySelector('[data-slot="animated-branch"]'),
      ).toBeNull();
    } finally {
      await act(() => root.unmount());
      observer.restore();
    }
  });

  it("renders once on initial visible mount and once when surfaceVisible transitions from true to false", async () => {
    const observer = installMockIntersectionObserver();
    const container = document.createElement("div");
    const root = createRoot(container);
    let renderCount = 0;
    let latestVisible = false;
    function Probe() {
      renderCount += 1;
      const { ref: elementRef, visible } =
        useViewportVisibility<HTMLDivElement>();
      latestVisible = visible;
      return <div ref={elementRef} />;
    }
    try {
      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe />
          </ViewActiveProvider>,
        ),
      );
      expect(renderCount).toBe(1);
      expect(latestVisible).toBe(false);

      await act(() => observer.emit(true, 400, 300));
      expect(renderCount).toBe(2);
      expect(latestVisible).toBe(true);

      const rendersBeforeHide = renderCount;
      await act(() =>
        root.render(
          <ViewActiveProvider visible={false} active={false}>
            <Probe />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(false);
      expect(observer.activeTargetCount).toBe(0);
      expect(renderCount - rendersBeforeHide).toBe(1);
    } finally {
      await act(() => root.unmount());
      observer.restore();
    }
  });

  it("delivers synchronous IntersectionObserver notifications emitted inside observe", async () => {
    class SyncIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = "0px";
      readonly thresholds = [0];
      private readonly callback: IntersectionObserverCallback;

      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
      }

      observe(target: Element) {
        const rect: DOMRectReadOnly = {
          width: 320,
          height: 200,
          top: 0,
          left: 0,
          right: 320,
          bottom: 200,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        };
        this.callback(
          [
            {
              target,
              isIntersecting: true,
              intersectionRatio: 1,
              boundingClientRect: rect,
              intersectionRect: rect,
              rootBounds: null,
              time: 0,
            },
          ],
          this,
        );
      }

      unobserve() {}
      disconnect() {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", SyncIntersectionObserver);
    const container = document.createElement("div");
    const root = createRoot(container);
    let latestVisible = false;
    function Probe() {
      const { ref: elementRef, visible } =
        useViewportVisibility<HTMLDivElement>();
      latestVisible = visible;
      return <div ref={elementRef} />;
    }
    try {
      await act(() =>
        root.render(
          <ViewActiveProvider visible={true} active={true}>
            <Probe />
          </ViewActiveProvider>,
        ),
      );
      expect(latestVisible).toBe(true);
    } finally {
      await act(() => root.unmount());
    }
  });
});
