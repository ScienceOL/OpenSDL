// @vitest-environment jsdom
import { MotionConfig } from "motion/react";
import { act, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnimatedTabs,
  AnimatedTabsContent,
  AnimatedTabsContents,
  AnimatedTabsList,
  AnimatedTabsTrigger,
} from "./AnimatedTabs";

describe("AnimatedTabs", () => {
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it("supports roving focus, keyboard navigation skipping disabled triggers, and ARIA tab/panel wiring", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <AnimatedTabs defaultValue="overview">
            <AnimatedTabsList aria-label="Laboratory sections">
              <AnimatedTabsTrigger value="overview" data-tab="overview">
                Overview
              </AnimatedTabsTrigger>
              <AnimatedTabsTrigger value="locked" disabled>
                Locked
              </AnimatedTabsTrigger>
              <AnimatedTabsTrigger value="devices" data-tab="devices">
                Devices
              </AnimatedTabsTrigger>
              <AnimatedTabsTrigger value="settings" data-tab="settings">
                Settings
              </AnimatedTabsTrigger>
            </AnimatedTabsList>
            <AnimatedTabsContents>
              <AnimatedTabsContent value="overview">
                Overview Body
              </AnimatedTabsContent>
              <AnimatedTabsContent value="locked">
                Locked Body
              </AnimatedTabsContent>
              <AnimatedTabsContent value="devices">
                Devices Body
              </AnimatedTabsContent>
              <AnimatedTabsContent value="settings">
                Settings Body
              </AnimatedTabsContent>
            </AnimatedTabsContents>
          </AnimatedTabs>,
        );
      });

      const triggers = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      );
      const panels = Array.from(
        container.querySelectorAll<HTMLElement>('[role="tabpanel"]'),
      );
      const contents = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-contents"]',
      )!;
      const track = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-track"]',
      )!;

      expect(triggers).toHaveLength(4);
      expect(panels).toHaveLength(4);
      expect(contents.style.overflowX).toBe("clip");
      expect(contents.style.overflow).not.toBe("hidden");
      expect(track.dataset.trackX).toBe("0%");

      expect(triggers[0].getAttribute("aria-selected")).toBe("true");
      expect(triggers[0].tabIndex).toBe(0);
      expect(triggers[0].dataset.state).toBe("active");
      expect(triggers[0].dataset.tab).toBe("overview");
      expect(triggers[0].getAttribute("aria-controls")).toBe(panels[0].id);
      expect(panels[0].getAttribute("aria-labelledby")).toBe(triggers[0].id);
      expect(panels[0].dataset.state).toBe("active");
      expect(panels[0].hasAttribute("inert")).toBe(false);
      expect(panels[0].getAttribute("aria-hidden")).toBe("false");

      expect(triggers[2].tabIndex).toBe(-1);
      expect(triggers[2].getAttribute("aria-selected")).toBe("false");
      expect(panels[2].dataset.state).toBe("inactive");
      expect(panels[2].hasAttribute("inert")).toBe(true);
      expect(panels[2].getAttribute("aria-hidden")).toBe("true");

      triggers[0].focus();
      await act(async () => {
        triggers[0].dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
      });
      expect(document.activeElement).toBe(triggers[2]);
      expect(triggers[2].getAttribute("aria-selected")).toBe("true");
      expect(triggers[2].tabIndex).toBe(0);
      expect(triggers[0].tabIndex).toBe(-1);
      expect(track.dataset.trackX).toBe("-200%");
      expect(panels[2].dataset.state).toBe("active");
      expect(panels[2].hasAttribute("inert")).toBe(false);
      expect(panels[0].dataset.state).toBe("inactive");
      expect(panels[0].hasAttribute("inert")).toBe(true);

      await act(async () => {
        triggers[2].dispatchEvent(
          new KeyboardEvent("keydown", { key: "End", bubbles: true }),
        );
      });
      expect(document.activeElement).toBe(triggers[3]);
      expect(track.dataset.trackX).toBe("-300%");

      await act(async () => {
        triggers[3].dispatchEvent(
          new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
        );
      });
      expect(document.activeElement).toBe(triggers[0]);
      expect(track.dataset.trackX).toBe("0%");

      await act(async () => {
        triggers[0].dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
        );
      });
      expect(document.activeElement).toBe(triggers[3]);
      expect(track.dataset.trackX).toBe("-300%");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("lazily mounts panels with keepMounted='visited' while preserving slide indices", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const mountedPanels: string[] = [];

    function TrackedPanel({ name }: { readonly name: string }) {
      mountedPanels.push(name);
      return <div data-panel-name={name}>{name}</div>;
    }

    function Harness() {
      const [activeTab, setActiveTab] = useState("overview");
      return (
        <AnimatedTabs value={activeTab} onValueChange={setActiveTab}>
          <AnimatedTabsList>
            <AnimatedTabsTrigger value="overview">Overview</AnimatedTabsTrigger>
            <AnimatedTabsTrigger value="devices">Devices</AnimatedTabsTrigger>
            <AnimatedTabsTrigger value="settings">Settings</AnimatedTabsTrigger>
          </AnimatedTabsList>
          <AnimatedTabsContents keepMounted="visited">
            <AnimatedTabsContent value="overview">
              <TrackedPanel name="overview" />
            </AnimatedTabsContent>
            <AnimatedTabsContent value="devices">
              <TrackedPanel name="devices" />
            </AnimatedTabsContent>
            <AnimatedTabsContent value="settings">
              <TrackedPanel name="settings" />
            </AnimatedTabsContent>
          </AnimatedTabsContents>
        </AnimatedTabs>
      );
    }

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const slots = container.querySelectorAll(
        '[data-slot="animated-tabs-slot"]',
      );
      expect(slots).toHaveLength(3);
      expect(
        container.querySelector('[data-panel-name="overview"]'),
      ).not.toBeNull();
      expect(container.querySelector('[data-panel-name="devices"]')).toBeNull();
      expect(
        container.querySelector('[data-panel-name="settings"]'),
      ).toBeNull();
      expect(mountedPanels).toEqual(["overview"]);

      const triggers =
        container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      expect(triggers[2].getAttribute("aria-controls")).toBeNull();

      await act(async () => {
        triggers[2].click();
      });

      const track = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-track"]',
      )!;
      expect(track.dataset.trackX).toBe("-200%");
      expect(
        container.querySelector('[data-panel-name="overview"]'),
      ).not.toBeNull();
      expect(container.querySelector('[data-panel-name="devices"]')).toBeNull();
      expect(
        container.querySelector('[data-panel-name="settings"]'),
      ).not.toBeNull();
      expect(triggers[2].getAttribute("aria-controls")).not.toBeNull();

      const overviewPanel = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-slot"][data-value="overview"] [role="tabpanel"]',
      )!;
      const settingsPanel = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-slot"][data-value="settings"] [role="tabpanel"]',
      )!;
      expect(overviewPanel.dataset.state).toBe("inactive");
      expect(overviewPanel.hasAttribute("inert")).toBe(true);
      expect(settingsPanel.dataset.state).toBe("active");
      expect(settingsPanel.hasAttribute("inert")).toBe(false);
    } finally {
      await act(() => root.unmount());
    }
  });

  it("syncs primary and mirror AnimatedTabsLists with unique trigger ids on frame 0", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const capturedFrameZeroIds: string[] = [];

    function FrameZeroProbe() {
      useLayoutEffect(() => {
        if (capturedFrameZeroIds.length > 0 || !container) return;
        capturedFrameZeroIds.push(
          ...Array.from(
            container.querySelectorAll<HTMLElement>('[role="tab"]'),
          ).map((element) => element.id),
        );
      }, []);
      return null;
    }

    function Harness() {
      const [activeTab, setActiveTab] = useState("overview");
      return (
        <AnimatedTabs value={activeTab} onValueChange={setActiveTab}>
          <AnimatedTabsList highlightId="header" data-list="header">
            <AnimatedTabsTrigger value="overview" data-tab="overview">
              Overview
            </AnimatedTabsTrigger>
            <AnimatedTabsTrigger value="devices" data-tab="devices">
              Devices
            </AnimatedTabsTrigger>
          </AnimatedTabsList>
          <AnimatedTabsList
            highlightId="floating"
            size="sm"
            mirror
            data-list="floating"
          >
            <AnimatedTabsTrigger value="overview" data-tab="overview">
              Overview
            </AnimatedTabsTrigger>
            <AnimatedTabsTrigger value="devices" data-tab="devices">
              Devices
            </AnimatedTabsTrigger>
          </AnimatedTabsList>
          <AnimatedTabsContents keepMounted="visited">
            <AnimatedTabsContent value="overview">Overview</AnimatedTabsContent>
            <AnimatedTabsContent value="devices">Devices</AnimatedTabsContent>
          </AnimatedTabsContents>
          <FrameZeroProbe />
        </AnimatedTabs>
      );
    }

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      expect(capturedFrameZeroIds).toHaveLength(4);
      expect(new Set(capturedFrameZeroIds).size).toBe(4);

      const headerList = container.querySelector<HTMLElement>(
        '[data-list="header"]',
      )!;
      const floatingList = container.querySelector<HTMLElement>(
        '[data-list="floating"]',
      )!;
      const headerHighlight = headerList.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-highlight"]',
      )!;
      const floatingHighlight = floatingList.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-highlight"]',
      )!;

      expect(headerHighlight.dataset.highlightId).toContain("header");
      expect(floatingHighlight.dataset.highlightId).toContain("floating");
      expect(headerHighlight.dataset.highlightId).not.toBe(
        floatingHighlight.dataset.highlightId,
      );

      const allTabIds = Array.from(
        container.querySelectorAll<HTMLElement>('[role="tab"]'),
      ).map((element) => element.id);
      expect(new Set(allTabIds).size).toBe(allTabIds.length);

      const headerOverview = headerList.querySelector<HTMLButtonElement>(
        '[data-tab="overview"]',
      )!;
      const floatingOverview = floatingList.querySelector<HTMLButtonElement>(
        '[data-tab="overview"]',
      )!;
      const overviewPanel =
        container.querySelector<HTMLElement>('[role="tabpanel"]')!;
      expect(overviewPanel.getAttribute("aria-labelledby")).toBe(
        headerOverview.id,
      );
      expect(floatingOverview.id).toContain("-mirror-");
      expect(floatingOverview.getAttribute("aria-controls")).toBe(
        overviewPanel.id,
      );

      const floatingDevices = floatingList.querySelector<HTMLButtonElement>(
        '[data-tab="devices"]',
      )!;
      await act(async () => {
        floatingDevices.click();
      });

      expect(
        headerList
          .querySelector('[data-tab="devices"]')
          ?.getAttribute("aria-selected"),
      ).toBe("true");
      expect(floatingDevices.getAttribute("aria-selected")).toBe("true");
      expect(
        container.querySelector<HTMLElement>(
          '[data-slot="animated-tabs-track"]',
        )?.dataset.trackX,
      ).toBe("-100%");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("keeps trigger registration owned by the primary list when a mirror list renders first", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <AnimatedTabs>
            <AnimatedTabsList mirror highlightId="floating" data-list="mirror">
              <AnimatedTabsTrigger value="mirror-only">
                Mirror Only
              </AnimatedTabsTrigger>
              <AnimatedTabsTrigger value="overview">
                Overview
              </AnimatedTabsTrigger>
            </AnimatedTabsList>
            <AnimatedTabsList highlightId="primary" data-list="primary">
              <AnimatedTabsTrigger value="overview">
                Overview
              </AnimatedTabsTrigger>
              <AnimatedTabsTrigger value="devices">Devices</AnimatedTabsTrigger>
            </AnimatedTabsList>
          </AnimatedTabs>,
        );
      });
      expect(
        container
          .querySelector('[data-list="primary"] [role="tab"]')
          ?.getAttribute("aria-selected"),
      ).toBe("true");
      expect(
        container
          .querySelector('[data-list="mirror"] [role="tab"]')
          ?.getAttribute("aria-selected"),
      ).toBe("false");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("keeps sliding active across rapid mid-flight tab switches until the latest animation completes", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    function Harness() {
      const [activeTab, setActiveTab] = useState("overview");
      return (
        <MotionConfig reducedMotion="never">
          <AnimatedTabs value={activeTab} onValueChange={setActiveTab}>
            <AnimatedTabsList>
              <AnimatedTabsTrigger value="overview">
                Overview
              </AnimatedTabsTrigger>
              <AnimatedTabsTrigger value="devices">Devices</AnimatedTabsTrigger>
              <AnimatedTabsTrigger value="settings">
                Settings
              </AnimatedTabsTrigger>
            </AnimatedTabsList>
            <AnimatedTabsContents transition={{ duration: 0.14 }}>
              <AnimatedTabsContent value="overview">
                Overview Body
              </AnimatedTabsContent>
              <AnimatedTabsContent value="devices">
                Devices Body
              </AnimatedTabsContent>
              <AnimatedTabsContent value="settings">
                Settings Body
              </AnimatedTabsContent>
            </AnimatedTabsContents>
          </AnimatedTabs>
        </MotionConfig>
      );
    }

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const triggers =
        container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      const track = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-track"]',
      )!;
      const slots = container.querySelectorAll<HTMLElement>(
        '[data-slot="animated-tabs-slot"]',
      );

      expect(track.dataset.sliding).toBe("false");
      expect(slots[1].className).toContain("osdl:h-0");

      await act(async () => {
        triggers[1].click();
      });
      expect(track.dataset.sliding).toBe("true");
      expect(slots[0].className).not.toContain("osdl:h-0");

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        triggers[0].click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        triggers[1].click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

      expect(track.dataset.trackX).toBe("-100%");
      expect(track.dataset.sliding).toBe("true");
      expect(slots[0].className).not.toContain("osdl:h-0");

      await vi.waitFor(() => {
        expect(track.dataset.sliding).toBe("false");
      });
      expect(slots[0].className).toContain("osdl:h-0");
      expect(slots[1].className).not.toContain("osdl:h-0");

      await act(async () => {
        triggers[0].click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        triggers[2].click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      expect(track.dataset.trackX).toBe("-200%");
      expect(track.dataset.sliding).toBe("true");
      expect(slots[0].className).not.toContain("osdl:h-0");
      expect(slots[1].className).not.toContain("osdl:h-0");

      await vi.waitFor(() => {
        expect(track.dataset.sliding).toBe("false");
      });
      expect(slots[0].className).toContain("osdl:h-0");
      expect(slots[1].className).toContain("osdl:h-0");
      expect(slots[2].className).not.toContain("osdl:h-0");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("clears slide state immediately when reduced motion is enabled and ignores index shifts without value changes", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    function Harness({
      reducedMotion,
      tabs,
      activeTab,
    }: {
      readonly reducedMotion: "never" | "always";
      readonly tabs: readonly string[];
      readonly activeTab: string;
    }) {
      return (
        <MotionConfig reducedMotion={reducedMotion}>
          <AnimatedTabs value={activeTab}>
            <AnimatedTabsList>
              {tabs.map((tabName) => (
                <AnimatedTabsTrigger key={tabName} value={tabName}>
                  {tabName}
                </AnimatedTabsTrigger>
              ))}
            </AnimatedTabsList>
            <AnimatedTabsContents transition={{ duration: 0.25 }}>
              {tabs.map((tabName) => (
                <AnimatedTabsContent key={tabName} value={tabName}>
                  {tabName}
                </AnimatedTabsContent>
              ))}
            </AnimatedTabsContents>
          </AnimatedTabs>
        </MotionConfig>
      );
    }

    try {
      await act(async () => {
        root.render(
          <Harness
            reducedMotion="never"
            tabs={["intro", "overview", "devices"]}
            activeTab="overview"
          />,
        );
      });

      const track = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-track"]',
      )!;
      expect(track.dataset.trackX).toBe("-100%");
      expect(track.dataset.sliding).toBe("false");

      await act(async () => {
        root.render(
          <Harness
            reducedMotion="never"
            tabs={["overview", "devices"]}
            activeTab="overview"
          />,
        );
      });
      expect(track.dataset.trackX).toBe("0%");
      expect(track.dataset.sliding).toBe("false");
      expect(["none", "translateX(0%)"]).toContain(track.style.transform);

      await act(async () => {
        root.render(
          <Harness
            reducedMotion="never"
            tabs={["overview", "devices"]}
            activeTab="devices"
          />,
        );
      });
      expect(track.dataset.sliding).toBe("true");

      await act(async () => {
        root.render(
          <Harness
            reducedMotion="always"
            tabs={["overview", "devices"]}
            activeTab="devices"
          />,
        );
      });
      expect(track.dataset.sliding).toBe("false");
      expect(track.style.transform).toBe("translateX(-100%)");
      const overviewSlot = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-slot"][data-value="overview"]',
      )!;
      expect(overviewSlot.className).toContain("osdl:h-0");

      await act(async () => {
        root.render(
          <Harness
            reducedMotion="always"
            tabs={["overview", "devices"]}
            activeTab="overview"
          />,
        );
      });
      expect(track.dataset.sliding).toBe("false");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("snaps immediately without hanging slide state for instant transitions", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    function Harness({ activeTab }: { readonly activeTab: string }) {
      return (
        <MotionConfig reducedMotion="never">
          <AnimatedTabs value={activeTab}>
            <AnimatedTabsList>
              <AnimatedTabsTrigger value="overview">
                Overview
              </AnimatedTabsTrigger>
              <AnimatedTabsTrigger value="devices">Devices</AnimatedTabsTrigger>
            </AnimatedTabsList>
            <AnimatedTabsContents transition={{ duration: 0 }}>
              <AnimatedTabsContent value="overview">
                Overview
              </AnimatedTabsContent>
              <AnimatedTabsContent value="devices">Devices</AnimatedTabsContent>
            </AnimatedTabsContents>
          </AnimatedTabs>
        </MotionConfig>
      );
    }

    try {
      await act(async () => {
        root.render(<Harness activeTab="overview" />);
      });
      await act(async () => {
        root.render(<Harness activeTab="devices" />);
      });
      const track = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-track"]',
      )!;
      expect(track.dataset.trackX).toBe("-100%");
      expect(track.dataset.sliding).toBe("false");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("emits non-conflicting size classes for xs, sm, and md lists and triggers", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <div>
            {(["xs", "sm", "md"] as const).map((size) => (
              <AnimatedTabs key={size} defaultValue="first">
                <AnimatedTabsList size={size} data-size-list={size}>
                  <AnimatedTabsTrigger value="first" data-size-trigger={size}>
                    First
                  </AnimatedTabsTrigger>
                </AnimatedTabsList>
              </AnimatedTabs>
            ))}
          </div>,
        );
      });

      const expected = {
        xs: {
          listHeight: "osdl:h-7",
          paddingX: "osdl:px-2",
          paddingY: "osdl:py-0.5",
          fontSize: "osdl:text-2xs",
        },
        sm: {
          listHeight: "osdl:h-8",
          paddingX: "osdl:px-2.5",
          paddingY: "osdl:py-1",
          fontSize: "osdl:text-xs",
        },
        md: {
          listHeight: "osdl:h-9",
          paddingX: "osdl:px-3",
          paddingY: "osdl:py-1",
          fontSize: "osdl:text-sm",
        },
      } as const;

      for (const size of ["xs", "sm", "md"] as const) {
        const list = container.querySelector<HTMLElement>(
          `[data-size-list="${size}"]`,
        )!;
        const trigger = container.querySelector<HTMLElement>(
          `[data-size-trigger="${size}"]`,
        )!;
        const listTokens = list.className.split(/\s+/);
        const triggerTokens = trigger.className.split(/\s+/);

        expect(listTokens.filter((token) => /^osdl:h-\d/.test(token))).toEqual([
          expected[size].listHeight,
        ]);
        expect(
          triggerTokens.filter((token) => /^osdl:px-/.test(token)),
        ).toEqual([expected[size].paddingX]);
        expect(
          triggerTokens.filter((token) => /^osdl:py-/.test(token)),
        ).toEqual([expected[size].paddingY]);
        expect(
          triggerTokens.filter((token) =>
            /^osdl:text-(?:2xs|xs|sm|base)$/.test(token),
          ),
        ).toEqual([expected[size].fontSize]);
      }
    } finally {
      await act(() => root.unmount());
    }
  });

  it("mounts and marks the clamped fallback panel as visited under keepMounted='visited'", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    function Harness({ activeTab }: { readonly activeTab: string }) {
      return (
        <AnimatedTabs value={activeTab}>
          <AnimatedTabsList>
            <AnimatedTabsTrigger value="overview">Overview</AnimatedTabsTrigger>
            <AnimatedTabsTrigger value="devices">Devices</AnimatedTabsTrigger>
          </AnimatedTabsList>
          <AnimatedTabsContents keepMounted="visited">
            <AnimatedTabsContent value="overview">
              <div data-panel-name="overview">Overview Body</div>
            </AnimatedTabsContent>
            <AnimatedTabsContent value="devices">
              <div data-panel-name="devices">Devices Body</div>
            </AnimatedTabsContent>
          </AnimatedTabsContents>
        </AnimatedTabs>
      );
    }

    try {
      await act(async () => {
        root.render(<Harness activeTab="missing" />);
      });

      const overviewSlot = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-slot"][data-value="overview"]',
      )!;
      expect(overviewSlot.dataset.state).toBe("active");
      expect(overviewSlot.className).not.toContain("osdl:h-0");
      expect(
        container.querySelector('[data-panel-name="overview"]'),
      ).not.toBeNull();
      expect(container.querySelector('[data-panel-name="devices"]')).toBeNull();

      await act(async () => {
        root.render(<Harness activeTab="devices" />);
      });
      expect(
        container.querySelector('[data-panel-name="overview"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-panel-name="devices"]'),
      ).not.toBeNull();
    } finally {
      await act(() => root.unmount());
    }
  });

  it("supports pill and underline variants with crisp radii and monotonic underline sizing", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <div>
            <AnimatedTabs defaultValue="overview">
              <AnimatedTabsList variant="pill" data-variant-list="pill">
                <AnimatedTabsTrigger
                  value="overview"
                  data-variant-trigger="pill"
                >
                  Overview
                </AnimatedTabsTrigger>
                <AnimatedTabsTrigger value="devices">
                  Devices
                </AnimatedTabsTrigger>
              </AnimatedTabsList>
            </AnimatedTabs>
            {(["xs", "sm", "md"] as const).map((size) => (
              <AnimatedTabs key={size} defaultValue="overview">
                <AnimatedTabsList
                  variant="underline"
                  size={size}
                  data-underline-list={size}
                >
                  <AnimatedTabsTrigger
                    value="overview"
                    data-underline-trigger={size}
                  >
                    Overview
                  </AnimatedTabsTrigger>
                  <AnimatedTabsTrigger value="devices">
                    Devices
                  </AnimatedTabsTrigger>
                </AnimatedTabsList>
              </AnimatedTabs>
            ))}
          </div>,
        );
      });

      const pillList = container.querySelector<HTMLElement>(
        '[data-variant-list="pill"]',
      )!;
      const pillTrigger = container.querySelector<HTMLElement>(
        '[data-variant-trigger="pill"]',
      )!;
      const pillHighlight = pillTrigger.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-highlight"]',
      )!;
      expect(pillList.dataset.variant).toBe("pill");
      expect(pillList.className).toContain("osdl:rounded-sm");
      expect(pillList.className).not.toContain("osdl:rounded-lg");
      expect(pillTrigger.className).toContain("osdl:rounded-[3px]");
      expect(pillTrigger.className).not.toContain("osdl:rounded-md");
      expect(pillHighlight.className).toContain("osdl:rounded-[3px]");

      const underlineExpected = {
        xs: {
          listHeight: "osdl:min-h-9",
          innerPx: "osdl:px-2",
          innerPy: "osdl:py-0.5",
        },
        sm: {
          listHeight: "osdl:min-h-10",
          innerPx: "osdl:px-2.5",
          innerPy: "osdl:py-1",
        },
        md: {
          listHeight: "osdl:min-h-11",
          innerPx: "osdl:px-3",
          innerPy: "osdl:py-1.5",
        },
      } as const;

      for (const size of ["xs", "sm", "md"] as const) {
        const list = container.querySelector<HTMLElement>(
          `[data-underline-list="${size}"]`,
        )!;
        const trigger = container.querySelector<HTMLElement>(
          `[data-underline-trigger="${size}"]`,
        )!;
        const highlight = trigger.querySelector<HTMLElement>(
          '[data-slot="animated-tabs-highlight"]',
        )!;
        const inner = trigger.querySelector<HTMLElement>("span:last-of-type")!;

        expect(list.dataset.variant).toBe("underline");
        expect(list.className).toContain(underlineExpected[size].listHeight);
        expect(trigger.dataset.variant).toBe("underline");
        expect(highlight.className).toContain("osdl:bottom-0");
        expect(highlight.className).toContain("osdl:h-[2px]");
        expect(inner.className).toContain(underlineExpected[size].innerPx);
        expect(inner.className).toContain(underlineExpected[size].innerPy);
      }
    } finally {
      await act(() => root.unmount());
    }
  });
});
