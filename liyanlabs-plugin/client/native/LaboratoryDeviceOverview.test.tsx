// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { createMemoryOpenSDLSettings } from "../shared/core/openSDLDashboardSettings";
import type { LaboratoryEntry } from "../shared/core/laboratoryDevices";
import { LaboratoryDeviceOverview } from "./LaboratoryDeviceOverview";

const appStateListeners: Array<(state: string) => void> = [];
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key.split(".").at(-1) }),
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appStateListeners.push(listener);
      return {
        remove() {
          const index = appStateListeners.indexOf(listener);
          if (index >= 0) appStateListeners.splice(index, 1);
        },
      };
    },
  },
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock("@liyanlabs/plugin-ui", () => ({
  useThemeColors: () => ({ colors: {} }),
  Button: ({
    children,
    onPress,
  }: {
    children: ReactNode;
    onPress: () => void;
  }) => <button onClick={onPress}>{children}</button>,
  Select: ({
    options,
    onChange,
    placeholder,
  }: {
    options: readonly { value: string; label: string }[];
    onChange: (value: string) => void;
    placeholder?: string;
  }) => (
    <select
      aria-label={placeholder}
      value=""
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("./LaboratoryNodeResources", () => ({
  LaboratoryNodeResources: () => <div>nodeResources</div>,
}));
vi.mock("./LaboratoryCamera", () => ({
  LaboratoryCamera: ({
    sourceId,
    label,
    canSnapshot,
    playback,
  }: {
    sourceId: string;
    label: string;
    canSnapshot: boolean;
    playback?: { watching: boolean; onWatchChange: (watch: boolean) => void };
  }) => (
    <div
      data-native-camera={sourceId}
      data-watching={playback?.watching ? "true" : "false"}
      data-can-snapshot={canSnapshot ? "true" : "false"}
    >
      <span>{label}</span>
      {playback && (
        <button onClick={() => playback.onWatchChange(!playback.watching)}>
          {`${sourceId}:${playback.watching ? "stop" : "watch"}`}
        </button>
      )}
    </div>
  ),
}));
vi.mock("./LaboratoryDeviceMark", () => ({
  LaboratoryDeviceMark: () => null,
}));
vi.mock("./LaboratoryDeviceRow", () => ({
  LaboratoryDeviceRow: () => <div data-inventory-row />,
}));

it("summarizes inventory and puts the pinned camera ahead of node load", async () => {
  const camera: LaboratoryEntry = {
    id: "cam131",
    camera: { id: "cam131", description: "Bench camera" },
  };
  const instruments = Array.from(
    { length: 128 },
    (_, i): LaboratoryEntry => ({
      id: `station-${i}`,
      device: {
        device_id: `station-${i}`,
        description: "Pipetting station",
        device_type: "station",
        online: i % 2 === 0,
        actions: [],
        last_status: null,
      },
    }),
  );
  const container = document.createElement("div");
  const root = createRoot(container);
  const openDevice = vi.fn();
  try {
    await act(() => {
      root.render(
        <LaboratoryDeviceOverview
          layoutId="lab"
          settings={createMemoryOpenSDLSettings().dashboardSettings}
          entries={[camera, ...instruments]}
          width={390}
          onSelect={openDevice}
        />,
      );
    });
    const text = container.textContent!;
    expect(text).toContain("129registeredDevices");
    expect(text).toContain("64onlineDevices");
    expect(container.querySelectorAll("[data-inventory-row]")).toHaveLength(0);
    expect(text.indexOf("pinnedPanels")).toBeLessThan(
      text.indexOf("nodeResources"),
    );
    const details = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "openDetails",
    );
    await act(() => details!.click());
    expect(openDevice).toHaveBeenCalledExactlyOnceWith("cam131");
  } finally {
    await act(() => root.unmount());
  }
});

it("preserves customized pinned panels across portrait and landscape orientations and supports resetLayout", async () => {
  const settings = createMemoryOpenSDLSettings().dashboardSettings;
  const entries: LaboratoryEntry[] = [
    { id: "cam131", camera: { id: "cam131", description: "Bench camera" } },
    {
      id: "station-1",
      device: {
        device_id: "station-1",
        description: "Pipetting station",
        device_type: "station",
        online: true,
        actions: [],
        last_status: null,
      },
    },
  ];
  const container = document.createElement("div");
  const root = createRoot(container);
  const findButton = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (button) => button.textContent === label,
    );
  try {
    await act(() => {
      root.render(
        <LaboratoryDeviceOverview
          layoutId="lab"
          settings={settings}
          entries={entries}
          width={390}
          onSelect={() => {}}
        />,
      );
    });
    await act(() => findButton("edit")!.click());
    const select = container.querySelector<HTMLSelectElement>("select")!;
    await act(() => {
      select.value = "station-1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => findButton("save")!.click());
    expect(container.textContent).toContain("station");

    await act(() => {
      root.render(
        <LaboratoryDeviceOverview
          layoutId="lab"
          settings={settings}
          entries={entries}
          width={1024}
          onSelect={() => {}}
        />,
      );
    });
    expect(container.textContent).toContain("station");
    expect(
      settings.read("native:6:lab")?.map((panel) => panel.sourceId),
    ).toEqual(["cam131", "station-1"]);

    await act(() => findButton("edit")!.click());
    expect(findButton("resetLayout")).toBeDefined();
    await act(() => findButton("resetLayout")!.click());
    await act(() => findButton("save")!.click());
    expect(
      settings.read("native:6:lab")?.map((panel) => panel.sourceId),
    ).toEqual(["cam131"]);

    await act(() => findButton("edit")!.click());
    await act(() => findButton("remove")!.click());
    await act(() => findButton("save")!.click());
    expect(settings.read("native:6:lab")).toEqual([]);
    expect(container.textContent).toContain("noPanels");
    expect(findButton("resetLayout")).toBeDefined();
    await act(() => findButton("resetLayout")!.click());
    expect(
      settings.read("native:6:lab")?.map((panel) => panel.sourceId),
    ).toEqual(["cam131"]);
  } finally {
    await act(() => root.unmount());
  }
});

it("auto-plays multiple native overview cameras concurrently and pauses all when backgrounded", async () => {
  const settings = createMemoryOpenSDLSettings().dashboardSettings;
  settings.write("native:6:lab", [
    { sourceId: "cam131", grid: { x: 0, y: 0, w: 6, h: 4 } },
    { sourceId: "cam53", grid: { x: 0, y: 4, w: 6, h: 4 } },
  ]);
  const entries: LaboratoryEntry[] = [
    {
      id: "cam131",
      camera: { id: "cam131", description: "Camera 1" },
      device: {
        device_id: "cam131",
        device_type: "onvif_camera_ptz",
        description: "Camera 1",
        online: true,
        actions: [{ name: "snapshot", description: "Snapshot" }],
        last_status: null,
      },
    },
    {
      id: "cam53",
      camera: { id: "cam53", description: "Camera 2" },
      device: {
        device_id: "cam53",
        device_type: "onvif_camera_ptz",
        description: "Camera 2",
        online: true,
        actions: [],
        last_status: null,
      },
    },
  ];
  const container = document.createElement("div");
  const root = createRoot(container);
  const cameraEl = (id: string) =>
    container.querySelector<HTMLElement>(`[data-native-camera="${id}"]`)!;
  const clickText = async (label: string) => {
    const button = [...container.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    )!;
    await act(() => button.click());
  };
  try {
    await act(() => {
      root.render(
        <LaboratoryDeviceOverview
          layoutId="lab"
          settings={settings}
          entries={entries}
          width={390}
          onSelect={() => {}}
        />,
      );
    });
    expect(cameraEl("cam131").dataset.canSnapshot).toBe("true");
    expect(cameraEl("cam53").dataset.canSnapshot).toBe("false");
    expect(cameraEl("cam131").dataset.watching).toBe("true");
    expect(cameraEl("cam53").dataset.watching).toBe("true");

    await clickText("cam131:stop");
    expect(cameraEl("cam131").dataset.watching).toBe("false");
    expect(cameraEl("cam53").dataset.watching).toBe("true");

    await clickText("cam131:watch");
    expect(cameraEl("cam131").dataset.watching).toBe("true");
    await act(() => {
      for (const listener of [...appStateListeners]) {
        listener("background");
      }
    });
    expect(cameraEl("cam131").dataset.watching).toBe("false");
    expect(cameraEl("cam53").dataset.watching).toBe("false");

    await clickText("cam131:watch");
    expect(cameraEl("cam131").dataset.watching).toBe("true");
    expect(cameraEl("cam53").dataset.watching).toBe("false");
  } finally {
    await act(() => root.unmount());
  }
});
