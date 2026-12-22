// @vitest-environment jsdom
import { Cpu, LayoutGrid, Settings } from "lucide-react";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ViewActiveProvider,
  useSurfaceActive,
  useSurfaceVisible,
} from "../shared/core/viewActive";
import {
  LaboratoryDetailShell,
  buildLaboratoryDetailTabs,
  type LaboratoryDetailTabItem,
} from "./LaboratoryDetailShell";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key.split(".").pop() ?? key,
  }),
}));

type SampleTab = "overview" | "devices" | "settings";

const SAMPLE_TABS: readonly LaboratoryDetailTabItem<SampleTab>[] = [
  { id: "overview", label: "Overview", icon: LayoutGrid },
  { id: "devices", label: "Devices", icon: Cpu, count: 4 },
  { id: "settings", label: "Settings", icon: Settings },
];

function horizontalRect(left: number, width: number): DOMRect {
  return {
    left,
    right: left + width,
    width,
    top: 0,
    bottom: 40,
    height: 40,
    x: left,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("LaboratoryDetailShell", () => {
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it("switches tabs, toggles floating navbar past scroll threshold, and wires back/tab actions", async () => {
    const onBack = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    function Harness() {
      const [activeTab, setActiveTab] = useState<SampleTab>("overview");
      return (
        <LaboratoryDetailShell
          title="Quantum Bench"
          subtitle="Main lab workspace"
          icon="atom"
          badge={{ label: "Virtual", tone: "virtual" }}
          status={{ label: "Running", tone: "online" }}
          tabs={SAMPLE_TABS}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onBack={onBack}
          actions={<button type="button">Primary</button>}
        >
          <div data-slot="panel-body">{activeTab}</div>
        </LaboratoryDetailShell>
      );
    }

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const floatingNav = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-floating-nav"]',
      )!;
      const scrollContainer = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-detail-scroll"]',
      )!;
      expect(floatingNav.dataset.floating).toBe("false");
      expect(floatingNav.getAttribute("aria-hidden")).toBe("true");
      expect(floatingNav.hasAttribute("inert")).toBe(true);

      await act(async () => {
        scrollContainer.scrollTop = 120;
        scrollContainer.dispatchEvent(new Event("scroll"));
      });
      expect(floatingNav.dataset.floating).toBe("true");
      expect(floatingNav.getAttribute("aria-hidden")).toBe("false");
      expect(floatingNav.hasAttribute("inert")).toBe(false);

      const floatingDevicesTab = floatingNav.querySelector<HTMLButtonElement>(
        '[role="tab"][data-tab="devices"]',
      )!;
      await act(async () => {
        floatingDevicesTab.click();
      });
      expect(
        container.querySelector('[data-slot="panel-body"]')?.textContent,
      ).toBe("devices");
      expect(scrollContainer.scrollTop).toBe(0);
      expect(floatingNav.dataset.floating).toBe("false");

      const backButton = container.querySelector<HTMLButtonElement>(
        '[data-slot="laboratory-header-identity"] [data-slot="laboratory-back-button"]',
      )!;
      const headerLogo = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-header-logo"]',
      )!;
      expect(backButton).not.toBeNull();
      expect(headerLogo).not.toBeNull();
      expect(backButton.nextElementSibling).toBe(headerLogo);
      expect(backButton.getAttribute("aria-label")).toBe("backToGallery");
      await act(async () => {
        backButton.click();
      });
      expect(onBack).toHaveBeenCalledOnce();
    } finally {
      await act(() => root.unmount());
    }
  });

  it("renders full-bleed custom raster icons in both the main header logo and the floating navbar logo", async () => {
    const customIcon = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4";
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryDetailShell
            title="Optics Lab"
            icon={customIcon}
            badge={{ label: "Physical", tone: "physical" }}
            status={{ label: "Online", tone: "online" }}
            onBack={() => {}}
          >
            <div>Body</div>
          </LaboratoryDetailShell>,
        );
      });

      const headerImage = container.querySelector<HTMLImageElement>(
        '[data-slot="laboratory-header-logo"] img',
      );
      const floatingLogo = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-floating-logo"]',
      )!;
      const floatingImage = floatingLogo.querySelector<HTMLImageElement>("img");

      expect(headerImage?.getAttribute("src")).toBe(customIcon);
      expect(headerImage?.className).toContain("osdl:size-full");
      expect(floatingImage?.getAttribute("src")).toBe(customIcon);
      expect(floatingImage?.className).toContain("osdl:size-full");
      expect(floatingLogo.className).not.toContain("osdl:overflow-hidden");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("keeps the exact same shared header DOM across all tabs, toggles floating nav on every tab, slides panels, and pauses inactive panels via ViewActiveProvider", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const activityLog: Record<
      SampleTab,
      { visible: boolean; active: boolean }
    > = {
      overview: { visible: false, active: false },
      devices: { visible: false, active: false },
      settings: { visible: false, active: false },
    };

    function SurfaceProbe({ tab }: { readonly tab: SampleTab }) {
      const visible = useSurfaceVisible();
      const active = useSurfaceActive();
      activityLog[tab] = { visible, active };
      return (
        <div
          data-probe={tab}
          data-visible={String(visible)}
          data-active={String(active)}
        >
          {tab}
        </div>
      );
    }

    function Harness({
      parentVisible = true,
      parentActive = true,
    }: {
      readonly parentVisible?: boolean;
      readonly parentActive?: boolean;
    }) {
      const [activeTab, setActiveTab] = useState<SampleTab>("overview");
      return (
        <ViewActiveProvider visible={parentVisible} active={parentActive}>
          <LaboratoryDetailShell
            title="Central Research"
            subtitle="Main bench"
            badge={{ label: "Physical", tone: "physical" }}
            status={{ label: "Online", tone: "online" }}
            tabs={SAMPLE_TABS}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            actions={<button type="button">Refresh</button>}
            panels={[
              { id: "overview", content: <SurfaceProbe tab="overview" /> },
              { id: "devices", content: <SurfaceProbe tab="devices" /> },
              { id: "settings", content: <SurfaceProbe tab="settings" /> },
            ]}
          />
        </ViewActiveProvider>
      );
    }

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const initialHeader = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-detail-header"]',
      )!;
      const initialScroll = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-detail-scroll"]',
      )!;
      const floatingNav = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-floating-nav"]',
      )!;
      const track = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-track"]',
      )!;

      expect(initialHeader).not.toBeNull();
      expect(floatingNav).not.toBeNull();
      expect(
        initialHeader.querySelector<HTMLElement>('[role="tablist"]')?.dataset
          .variant,
      ).toBe("underline");
      expect(
        floatingNav.querySelector<HTMLElement>('[role="tablist"]')?.dataset
          .variant,
      ).toBe("underline");
      expect(floatingNav.firstElementChild?.className).toContain(
        "osdl:rounded-sm",
      );
      expect(floatingNav.firstElementChild?.className).not.toContain(
        "osdl:rounded-full",
      );
      expect(track.dataset.trackX).toBe("0%");
      const allTabIds = Array.from(
        container.querySelectorAll<HTMLElement>('[role="tab"]'),
      ).map((element) => element.id);
      expect(new Set(allTabIds).size).toBe(allTabIds.length);
      const floatingTabIds = Array.from(
        floatingNav.querySelectorAll<HTMLElement>('[role="tab"]'),
      ).map((element) => element.id);
      expect(
        floatingTabIds.every((identifier) => identifier.includes("-mirror-")),
      ).toBe(true);
      expect(container.querySelector('[data-probe="overview"]')).not.toBeNull();
      expect(container.querySelector('[data-probe="devices"]')).toBeNull();
      expect(container.querySelector('[data-probe="settings"]')).toBeNull();
      expect(activityLog.overview).toEqual({ visible: true, active: true });

      const devicesTab = initialHeader.querySelector<HTMLButtonElement>(
        '[role="tab"][data-tab="devices"]',
      )!;
      await act(async () => {
        devicesTab.click();
      });

      expect(
        container.querySelector('[data-slot="laboratory-detail-header"]'),
      ).toBe(initialHeader);
      expect(
        container.querySelector('[data-slot="laboratory-detail-scroll"]'),
      ).toBe(initialScroll);
      expect(track.dataset.trackX).toBe("-100%");
      expect(activityLog.overview).toEqual({ visible: false, active: false });
      expect(activityLog.devices).toEqual({ visible: true, active: true });

      const overviewPanel = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-slot"][data-value="overview"] [role="tabpanel"]',
      )!;
      const devicesPanel = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-slot"][data-value="devices"] [role="tabpanel"]',
      )!;
      expect(overviewPanel.dataset.state).toBe("inactive");
      expect(overviewPanel.hasAttribute("inert")).toBe(true);
      expect(devicesPanel.dataset.state).toBe("active");
      expect(devicesPanel.hasAttribute("inert")).toBe(false);

      await act(async () => {
        initialScroll.scrollTop = 96;
        initialScroll.dispatchEvent(new Event("scroll"));
      });
      expect(floatingNav.dataset.floating).toBe("true");

      const settingsTab = floatingNav.querySelector<HTMLButtonElement>(
        '[role="tab"][data-tab="settings"]',
      )!;
      await act(async () => {
        settingsTab.click();
      });

      expect(
        container.querySelector('[data-slot="laboratory-detail-header"]'),
      ).toBe(initialHeader);
      expect(track.dataset.trackX).toBe("-200%");
      expect(initialScroll.scrollTop).toBe(0);
      expect(floatingNav.dataset.floating).toBe("false");
      expect(activityLog.devices).toEqual({ visible: false, active: false });
      expect(activityLog.settings).toEqual({ visible: true, active: true });

      await act(async () => {
        initialScroll.scrollTop = 120;
        initialScroll.dispatchEvent(new Event("scroll"));
      });
      expect(floatingNav.dataset.floating).toBe("true");

      await act(async () => {
        root.render(<Harness parentVisible={false} parentActive={false} />);
      });
      expect(activityLog.settings).toEqual({ visible: false, active: false });
    } finally {
      await act(() => root.unmount());
    }
  });

  it("builds five tabs when physical is available, three tabs when simulation-only, and applies viewport fill layout without replacing the shared header", async () => {
    const unifiedTabs = buildLaboratoryDetailTabs((key) => key, {
      hasPhysical: true,
      deviceCount: 6,
    });
    expect(unifiedTabs.map((tab) => tab.id)).toEqual([
      "overview",
      "devices",
      "simulation",
      "workflow",
      "settings",
    ]);
    expect(unifiedTabs.find((tab) => tab.id === "devices")?.count).toBe(6);
    const simulationOnlyTabs = buildLaboratoryDetailTabs((key) => key, {
      hasPhysical: false,
      deviceCount: 6,
    });
    expect(simulationOnlyTabs.map((tab) => tab.id)).toEqual([
      "simulation",
      "workflow",
      "settings",
    ]);

    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    function ViewportHarness() {
      const [activeTab, setActiveTab] = useState<
        "overview" | "simulation" | "workflow"
      >("overview");
      return (
        <LaboratoryDetailShell
          title="Lab 516"
          tabs={unifiedTabs.filter(
            (
              tab,
            ): tab is LaboratoryDetailTabItem<
              "overview" | "simulation" | "workflow"
            > =>
              tab.id === "overview" ||
              tab.id === "simulation" ||
              tab.id === "workflow",
          )}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          panels={[
            { id: "overview", content: <div data-panel="overview" /> },
            {
              id: "simulation",
              layout: "viewport",
              content: <div data-panel="simulation" />,
            },
            { id: "workflow", content: <div data-panel="workflow" /> },
          ]}
        />
      );
    }

    try {
      await act(async () => {
        root.render(<ViewportHarness />);
      });
      const header = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-detail-header"]',
      )!;
      const contents = container.querySelector<HTMLElement>(
        '[data-slot="animated-tabs-contents"]',
      )!;
      expect(contents.className).not.toContain("osdl:flex-1");

      await act(async () => {
        header
          .querySelector<HTMLButtonElement>(
            '[role="tab"][data-tab="simulation"]',
          )!
          .click();
      });
      expect(
        container.querySelector('[data-slot="laboratory-detail-header"]'),
      ).toBe(header);
      expect(contents.className).toContain("osdl:flex-1");
      expect(
        container.querySelector('[data-panel="simulation"]'),
      ).not.toBeNull();

      await act(async () => {
        header
          .querySelector<HTMLButtonElement>(
            '[role="tab"][data-tab="workflow"]',
          )!
          .click();
      });
      expect(
        container.querySelector('[data-slot="laboratory-detail-header"]'),
      ).toBe(header);
      expect(contents.className).not.toContain("osdl:flex-1");
      expect(container.querySelector('[data-panel="workflow"]')).not.toBeNull();
    } finally {
      await act(() => root.unmount());
    }
  });

  it("shows only the laboratory logo on narrow floating navs and supports horizontal wheel scrolling with edge fade masks", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    const fiveTabs = buildLaboratoryDetailTabs((key) => key, {
      hasPhysical: true,
      deviceCount: 10,
    });

    function NarrowHarness({ tick = 0 }: { readonly tick?: number }) {
      const [activeTab, setActiveTab] = useState<
        "overview" | "devices" | "simulation" | "workflow" | "settings"
      >("overview");
      const clonedTabs = fiveTabs.map((tab) => ({ ...tab }));
      return (
        <LaboratoryDetailShell
          title="gamma-dev-cluster 实验室"
          icon="flask"
          badge={{ label: "Physical", tone: "physical" }}
          status={{ label: "Running", tone: "online" }}
          tabs={clonedTabs}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onBack={() => {}}
          actions={<button type="button">Refresh</button>}
        >
          <div data-tick={tick}>{activeTab}</div>
        </LaboratoryDetailShell>
      );
    }

    try {
      await act(async () => {
        root.render(<NarrowHarness />);
      });

      const floatingNav = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-floating-nav"]',
      )!;
      const floatingLogo = floatingNav.querySelector<HTMLElement>(
        '[data-slot="laboratory-floating-logo"]',
      )!;
      const floatingTitle = floatingNav.querySelector<HTMLElement>(
        '[data-slot="laboratory-floating-title"]',
      )!;
      const floatingTabList =
        floatingNav.querySelector<HTMLElement>('[role="tablist"]')!;
      const floatingTriggers = Array.from(
        floatingTabList.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      );

      expect(floatingNav.className).toContain("osdl:@container/floating-nav");
      expect(floatingLogo).not.toBeNull();
      expect(floatingLogo.getAttribute("role")).toBe("img");
      expect(floatingLogo.getAttribute("aria-label")).toContain(
        "gamma-dev-cluster 实验室",
      );
      expect(floatingTitle.className).toContain("osdl:hidden");
      expect(floatingTitle.className).toContain(
        "osdl:@[760px]/floating-nav:inline",
      );
      expect(
        floatingTriggers.every((trigger) =>
          trigger.className.includes("osdl:shrink-0"),
        ),
      ).toBe(true);

      let currentScrollLeft = 0;
      Object.defineProperty(floatingTabList, "clientWidth", {
        configurable: true,
        get: () => 220,
      });
      Object.defineProperty(floatingTabList, "scrollWidth", {
        configurable: true,
        get: () => 420,
      });
      Object.defineProperty(floatingTabList, "scrollLeft", {
        configurable: true,
        get: () => currentScrollLeft,
        set: (next: number) => {
          currentScrollLeft = next;
        },
      });
      const scrollToSpy = vi.fn((options?: ScrollToOptions) => {
        if (options?.left !== undefined) {
          currentScrollLeft = options.left;
        }
      });
      Object.defineProperty(floatingTabList, "scrollTo", {
        configurable: true,
        value: scrollToSpy,
      });
      floatingTabList.getBoundingClientRect = () => horizontalRect(0, 220);

      const scrollContainer = container.querySelector<HTMLElement>(
        '[data-slot="laboratory-detail-scroll"]',
      )!;
      await act(async () => {
        scrollContainer.scrollTop = 120;
        scrollContainer.dispatchEvent(new Event("scroll"));
      });
      expect(floatingTabList.dataset.scrollLeft).toBe("false");
      expect(floatingTabList.dataset.scrollRight).toBe("true");
      expect(floatingTabList.style.maskImage).toContain("transparent 100%");

      const middleWheel = new WheelEvent("wheel", {
        deltaY: 90,
        cancelable: true,
      });
      await act(async () => {
        floatingTabList.dispatchEvent(middleWheel);
      });
      expect(middleWheel.defaultPrevented).toBe(true);
      expect(currentScrollLeft).toBe(90);
      expect(floatingTabList.dataset.scrollLeft).toBe("true");
      expect(floatingTabList.dataset.scrollRight).toBe("true");
      expect(floatingTabList.style.maskImage).toContain("transparent 0");
      expect(floatingTabList.style.maskImage).toContain("transparent 100%");

      await act(async () => {
        root.render(<NarrowHarness tick={1} />);
      });
      expect(currentScrollLeft).toBe(90);

      const toEndWheel = new WheelEvent("wheel", {
        deltaY: 200,
        cancelable: true,
      });
      await act(async () => {
        floatingTabList.dispatchEvent(toEndWheel);
      });
      expect(toEndWheel.defaultPrevented).toBe(true);
      expect(currentScrollLeft).toBe(200);
      expect(floatingTabList.dataset.scrollLeft).toBe("true");
      expect(floatingTabList.dataset.scrollRight).toBe("false");

      const pastEndWheel = new WheelEvent("wheel", {
        deltaY: 80,
        cancelable: true,
      });
      await act(async () => {
        floatingTabList.dispatchEvent(pastEndWheel);
      });
      expect(pastEndWheel.defaultPrevented).toBe(false);

      await act(async () => {
        scrollContainer.scrollTop = 0;
        scrollContainer.dispatchEvent(new Event("scroll"));
      });
      expect(floatingNav.dataset.floating).toBe("false");

      const headerSettingsTrigger = container.querySelector<HTMLButtonElement>(
        '[data-slot="laboratory-detail-header"] [role="tab"][data-tab="settings"]',
      )!;
      const settingsTrigger = floatingTabList.querySelector<HTMLButtonElement>(
        '[role="tab"][data-tab="settings"]',
      )!;
      currentScrollLeft = 0;
      settingsTrigger.getBoundingClientRect = () => horizontalRect(340, 70);
      await act(async () => {
        headerSettingsTrigger.click();
      });
      expect(scrollToSpy).not.toHaveBeenCalled();
      await act(async () => {
        scrollContainer.scrollTop = 120;
        scrollContainer.dispatchEvent(new Event("scroll"));
      });
      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 200,
        behavior: "auto",
      });
      expect(currentScrollLeft).toBe(200);

      const overviewTrigger = floatingTabList.querySelector<HTMLButtonElement>(
        '[role="tab"][data-tab="overview"]',
      )!;
      overviewTrigger.getBoundingClientRect = () => horizontalRect(-180, 70);
      await act(async () => {
        overviewTrigger.click();
      });
      expect(scrollToSpy).toHaveBeenLastCalledWith({
        left: 0,
        behavior: "smooth",
      });
    } finally {
      await act(() => root.unmount());
    }
  });
});
