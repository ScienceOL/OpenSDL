// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LaboratoryProfile,
  OsdlDevice,
  SavedLaboratoryConnection,
  SimulationStatus,
} from "../shared/contract";
import { LaboratoryPosterGallery } from "./LaboratoryPosterGallery";
import {
  type LaboratoryLiveFeed,
  resolvePosterMeta,
  selectOnlinePhysicalConnection,
} from "./laboratoryPresentation";

const posterHookCalls: Array<{
  readonly labId: string;
  readonly isActiveConnected?: boolean;
  readonly simulationStatus?: SimulationStatus | null;
  readonly liveFeedStatus?: LaboratoryLiveFeed["status"];
  readonly liveDeviceCount: number;
}> = [];

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const tail = key.split(".").pop() ?? key;
      if (options && "total" in options) {
        return `${tail}:${String(options.total)}:${String(options.active ?? "")}`;
      }
      if (options && "count" in options) {
        return `${tail}:${String(options.count)}`;
      }
      return tail;
    },
  }),
}));

vi.mock("@liyanlabs/plugin-ui", () => ({
  Button: ({
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  useIsDarkMode: () => true,
}));

vi.mock("./laboratoryPosterRenderer", () => ({
  useLaboratoryPoster: ({
    connection,
    isActiveConnected,
    simulationStatus,
    liveFeed,
  }: {
    readonly connection: SavedLaboratoryConnection;
    readonly isActiveConnected?: boolean;
    readonly simulationStatus?: SimulationStatus | null;
    readonly liveFeed?: LaboratoryLiveFeed;
  }) => {
    posterHookCalls.push({
      labId: connection.id,
      isActiveConnected,
      simulationStatus,
      liveFeedStatus: liveFeed?.status,
      liveDeviceCount:
        liveFeed?.status === "ready" ? liveFeed.devices.length : 0,
    });
    return {
      url: `data:image/webp;base64,${connection.id}`,
      status: "ready",
    };
  },
}));

const PHYSICAL_CONNECTION: SavedLaboratoryConnection = {
  id: 'phys-"quoted"',
  adopted: true,
  connection: {
    mode: "remote",
    auth: "account",
    endpoint: "https://lab.example.com:50051",
  },
  name: "Central Physical Lab",
  description: "516 wet-lab hardware bench",
  icon: "microscope",
  has_physical: true,
};

const LIVE_DEVICES: OsdlDevice[] = [
  {
    device_id: "gamma:elite-es66",
    device_type: "robot_arm.elite_es66",
    description: "Elite ES66",
    online: true,
    actions: [],
    last_status: null,
  },
  {
    device_id: "gamma:sc9300",
    device_type: "pipette.prcxi_sc9300",
    description: "PRCXI SC9300",
    online: true,
    actions: [],
    last_status: null,
  },
];

const SIMULATION_CONNECTION: SavedLaboratoryConnection = {
  id: "virt-1",
  adopted: false,
  connection: {
    mode: "local",
    simulation_only: true,
  },
  name: "PCR Digital Twin",
  icon: "dna",
  has_physical: false,
};

const LIVE_SIMULATION_PROFILE: LaboratoryProfile = {
  name: "PCR Digital Twin Live",
  description: "Live simulation profile",
  icon: "dna",
  revision: "rev-4",
  writable: true,
};

const RUNNING_SIMULATION_STATUS: SimulationStatus = {
  state: "running",
  active_scene_id: "scene-1",
  running_scene_id: "scene-1",
  scene_revision: 4,
  device_count: 3,
  error_message: "",
  last_error: null,
};

describe("LaboratoryPosterGallery", () => {
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    posterHookCalls.length = 0;
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it("renders full-bleed hero poster backdrop, lower switcher cards, preview-then-enter interactions, keyboard navigation, and horizontal wheel scrolling", async () => {
    const onSelect = vi.fn();
    const onCreateSimulation = vi.fn();
    const onAddPhysical = vi.fn();
    const onDelete = vi.fn();

    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryPosterGallery
            connections={[PHYSICAL_CONNECTION, SIMULATION_CONNECTION]}
            activeProfileId={SIMULATION_CONNECTION.id}
            connectedState="running"
            liveProfile={LIVE_SIMULATION_PROFILE}
            simulationStatus={RUNNING_SIMULATION_STATUS}
            livePhysicalLab={{
              labId: PHYSICAL_CONNECTION.id,
              status: "ready",
              devices: LIVE_DEVICES,
            }}
            onSelect={onSelect}
            onCreateSimulation={onCreateSimulation}
            onAddPhysical={onAddPhysical}
            onDelete={onDelete}
          />,
        );
      });

      expect(
        container.querySelector('[data-slot="laboratory-gallery-summary"]')
          ?.textContent,
      ).toBe("gallerySummaryActive:2:1");
      expect(
        container.querySelector('[data-slot="laboratory-hero-title"]')
          ?.textContent,
      ).toBe(LIVE_SIMULATION_PROFILE.name);
      expect(container.textContent).toContain("simulationRunning");
      expect(
        container
          .querySelector<HTMLImageElement>(
            `[data-slot="laboratory-hero-poster"][data-lab-id="${SIMULATION_CONNECTION.id}"]`,
          )
          ?.getAttribute("src"),
      ).toBe(`data:image/webp;base64,${SIMULATION_CONNECTION.id}`);
      expect(
        container.querySelectorAll('[data-slot="laboratory-card"]'),
      ).toHaveLength(2);
      expect(
        container.querySelectorAll('[data-slot="laboratory-poster-image"]'),
      ).toHaveLength(2);
      const activePosterCalls = posterHookCalls.filter(
        (entry) => entry.labId === SIMULATION_CONNECTION.id,
      );
      const inactivePosterCalls = posterHookCalls.filter(
        (entry) => entry.labId === PHYSICAL_CONNECTION.id,
      );
      expect(activePosterCalls.length).toBeGreaterThan(0);
      expect(
        activePosterCalls.every(
          (entry) => entry.simulationStatus === RUNNING_SIMULATION_STATUS,
        ),
      ).toBe(true);
      expect(inactivePosterCalls.length).toBeGreaterThan(0);
      expect(
        inactivePosterCalls.every(
          (entry) => entry.simulationStatus === null,
        ),
      ).toBe(true);

      const virtualCard = container.querySelector<HTMLElement>(
        `[data-slot="laboratory-card"][data-lab-id="${SIMULATION_CONNECTION.id}"]`,
      )!;
      expect(virtualCard.dataset.active).toBe("true");
      expect(virtualCard.dataset.focused).toBe("true");
      expect(
        virtualCard
          .querySelector<HTMLButtonElement>("button[aria-pressed]")
          ?.getAttribute("aria-current"),
      ).toBe("true");
      expect(
        virtualCard.querySelector('[data-slot="laboratory-card-active-bar"]'),
      ).not.toBeNull();

      const physicalCard = [
        ...container.querySelectorAll<HTMLElement>(
          '[data-slot="laboratory-card"]',
        ),
      ].find((card) => card.dataset.labId === PHYSICAL_CONNECTION.id)!;
      expect(physicalCard.dataset.focused).toBe("false");
      expect(
        physicalCard.querySelector('button[aria-label="deleteAction"]'),
      ).toBeNull();

      const virtualDelete = virtualCard.querySelector<HTMLButtonElement>(
        'button[aria-label="deleteAction"]',
      )!;
      expect(virtualDelete.disabled).toBe(false);
      expect(virtualDelete.title).toBe("deleteAction");

      await act(async () => {
        virtualDelete.click();
      });
      expect(onDelete).toHaveBeenCalledWith(SIMULATION_CONNECTION);
      expect(onSelect).not.toHaveBeenCalled();

      await act(async () => {
        physicalCard
          .querySelector<HTMLButtonElement>("button[aria-pressed]")!
          .click();
      });
      expect(onSelect).not.toHaveBeenCalled();

      const virtualPrimaryButton = virtualCard.querySelector<HTMLButtonElement>(
        "button[aria-pressed]",
      )!;
      await act(async () => {
        virtualPrimaryButton.dispatchEvent(
          new Event("pointerdown", { bubbles: true, cancelable: true }),
        );
        virtualPrimaryButton.focus();
      });
      await act(async () => {
        virtualPrimaryButton.click();
      });
      expect(onSelect).not.toHaveBeenCalled();
      expect(virtualCard.dataset.focused).toBe("true");

      const physicalCardPrimary = physicalCard.querySelector<HTMLButtonElement>(
        "button[aria-pressed]",
      )!;
      await act(async () => {
        physicalCardPrimary.dispatchEvent(
          new Event("pointerdown", { bubbles: true, cancelable: true }),
        );
        physicalCardPrimary.focus();
      });
      await act(async () => {
        physicalCardPrimary.click();
      });
      expect(onSelect).not.toHaveBeenCalled();
      expect(
        container.querySelector('[data-slot="laboratory-hero-title"]')
          ?.textContent,
      ).toBe(PHYSICAL_CONNECTION.name);
      expect(
        [
          ...container!.querySelectorAll<HTMLImageElement>(
            '[data-slot="laboratory-hero-poster"]',
          ),
        ]
          .find((img) => img.dataset.labId === PHYSICAL_CONNECTION.id)
          ?.getAttribute("src"),
      ).toBe(`data:image/webp;base64,${PHYSICAL_CONNECTION.id}`);
      expect(physicalCard.dataset.focused).toBe("true");
      expect(virtualCard.dataset.focused).toBe("false");
      expect(container.textContent).toContain("516 wet-lab hardware bench");
      expect(container.textContent).toContain(
        "lab.example.com:50051 · instrumentCount:2",
      );

      await act(async () => {
        container!
          .querySelector<HTMLButtonElement>(
            '[data-slot="laboratory-hero-enter"]',
          )!
          .click();
      });
      expect(onSelect).toHaveBeenCalledWith(PHYSICAL_CONNECTION);

      const physicalPrimaryButton =
        physicalCard.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
      await act(async () => {
        physicalPrimaryButton.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowRight",
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      expect(
        container.querySelector('[data-slot="laboratory-hero-title"]')
          ?.textContent,
      ).toBe(LIVE_SIMULATION_PROFILE.name);

      await act(async () => {
        virtualCard
          .querySelector<HTMLButtonElement>("button[aria-pressed]")!
          .click();
      });
      expect(onSelect).toHaveBeenCalledWith(SIMULATION_CONNECTION);
      const selectCallsBeforeDoubleClick = onSelect.mock.calls.length;

      await act(async () => {
        physicalPrimaryButton.click();
      });
      await act(async () => {
        physicalPrimaryButton.click();
        physicalPrimaryButton.dispatchEvent(
          new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
        );
      });
      expect(onSelect).toHaveBeenCalledTimes(selectCallsBeforeDoubleClick + 1);
      expect(onSelect).toHaveBeenLastCalledWith(PHYSICAL_CONNECTION);

      await act(async () => {
        physicalPrimaryButton.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "End",
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      expect(
        container.querySelector('[data-slot="laboratory-hero-title"]')
          ?.textContent,
      ).toBe(LIVE_SIMULATION_PROFILE.name);

      await act(async () => {
        physicalPrimaryButton.focus();
      });
      expect(
        container.querySelector('[data-slot="laboratory-hero-title"]')
          ?.textContent,
      ).toBe(PHYSICAL_CONNECTION.name);

      await act(async () => {
        container!
          .querySelector<HTMLButtonElement>(
            '[data-slot="laboratory-poster-create"]',
          )!
          .click();
      });
      expect(onCreateSimulation).toHaveBeenCalledOnce();

      const rail = container.querySelector<HTMLDivElement>(
        '[data-slot="laboratory-poster-rail"]',
      )!;
      Object.defineProperty(rail, "scrollWidth", {
        configurable: true,
        value: 1400,
      });
      Object.defineProperty(rail, "clientWidth", {
        configurable: true,
        value: 600,
      });
      rail.scrollLeft = 0;
      const wheelEvent = new WheelEvent("wheel", {
        deltaY: 120,
        deltaX: 0,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        rail.dispatchEvent(wheelEvent);
      });
      expect(rail.scrollLeft).toBe(120);
      expect(wheelEvent.defaultPrevented).toBe(true);
    } finally {
      await act(() => root.unmount());
    }
  });

  it("omits empty bar when directoryError is active and renders empty state when clean", async () => {
    const onRetryDirectory = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryPosterGallery
            connections={[]}
            activeProfileId={null}
            directoryError
            onRetryDirectory={onRetryDirectory}
            onSelect={vi.fn()}
            onCreateSimulation={vi.fn()}
            onDelete={vi.fn()}
          />,
        );
      });
      expect(
        container.querySelector('[data-slot="laboratory-directory-error"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-slot="laboratory-empty-bar"]'),
      ).toBeNull();

      await act(async () => {
        root.render(
          <LaboratoryPosterGallery
            connections={[]}
            activeProfileId={null}
            onSelect={vi.fn()}
            onCreateSimulation={vi.fn()}
            onDelete={vi.fn()}
          />,
        );
      });
      expect(
        container.querySelector('[data-slot="laboratory-empty-bar"]'),
      ).not.toBeNull();
    } finally {
      await act(() => root.unmount());
    }
  });

  it("formats poster metadata, suppresses live device count while loading, and selects online physical connections reliably", async () => {
    const translate = (key: string, options?: Record<string, unknown>) => {
      const tail = key.split(".").pop() ?? key;
      return options && "count" in options
        ? `${tail}:${String(options.count)}`
        : tail;
    };

    expect(
      resolvePosterMeta({
        connection: PHYSICAL_CONNECTION,
        liveDeviceCount: 12,
        translate,
      }),
    ).toBe("lab.example.com:50051 · instrumentCount:12");
    expect(
      resolvePosterMeta({
        connection: PHYSICAL_CONNECTION,
        liveDeviceCount: 0,
        translate,
      }),
    ).toBe("lab.example.com:50051");
    expect(
      resolvePosterMeta({
        connection: SIMULATION_CONNECTION,
        liveDeviceCount: 0,
        translate,
      }),
    ).toBe("localConnection");
    expect(
      resolvePosterMeta({
        connection: SIMULATION_CONNECTION,
        liveDeviceCount: 3,
        translate,
      }),
    ).toBe("localConnection · instrumentCount:3");

    expect(
      selectOnlinePhysicalConnection(
        [SIMULATION_CONNECTION, PHYSICAL_CONNECTION],
        PHYSICAL_CONNECTION.id,
        "running",
      )?.id,
    ).toBe(PHYSICAL_CONNECTION.id);
    expect(
      selectOnlinePhysicalConnection(
        [SIMULATION_CONNECTION, PHYSICAL_CONNECTION],
        PHYSICAL_CONNECTION.id,
        "stopped",
      ),
    ).toBeNull();
    expect(
      selectOnlinePhysicalConnection(
        [SIMULATION_CONNECTION, PHYSICAL_CONNECTION],
        SIMULATION_CONNECTION.id,
        "running",
      ),
    ).toBeNull();

    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <LaboratoryPosterGallery
            connections={[PHYSICAL_CONNECTION, SIMULATION_CONNECTION]}
            activeProfileId={PHYSICAL_CONNECTION.id}
            connectedState="running"
            livePhysicalLab={{
              labId: PHYSICAL_CONNECTION.id,
              status: "loading",
            }}
            onSelect={vi.fn()}
            onCreateSimulation={vi.fn()}
            onDelete={vi.fn()}
          />,
        );
      });
      expect(container.textContent).not.toContain("instrumentCount:");
      expect(
        posterHookCalls.some(
          (entry) =>
            entry.labId === PHYSICAL_CONNECTION.id &&
            entry.isActiveConnected === true &&
            entry.liveFeedStatus === "loading",
        ),
      ).toBe(true);
    } finally {
      await act(() => root.unmount());
    }
  });
});
