import { describe, expect, it, vi } from "vitest";
import { createTestPreferences } from "../__fixtures__/clientModuleContextFixture";
import type { OpenSDLDashboardPanel } from "./openSDLDashboardLayout";
import {
  OPENSDL_CAMERA_VIEWS_PREFERENCE_KEY,
  OPENSDL_DASHBOARD_LAYOUTS_PREFERENCE_KEY,
  createMemoryOpenSDLSettings,
  createPreferencesOpenSDLSettings,
} from "./openSDLDashboardSettings";

const samplePanels: OpenSDLDashboardPanel[] = [
  { sourceId: "summary", grid: { x: 0, y: 0, w: 4, h: 3 } },
  { sourceId: "devices", grid: { x: 4, y: 0, w: 8, h: 6 } },
];

describe("openSDLDashboardSettings", () => {
  it("persists dashboard layouts and camera views through ClientModulePreferences and notifies subscribers", () => {
    const preferences = createTestPreferences();
    const controller = new AbortController();
    const first = createPreferencesOpenSDLSettings(
      preferences,
      controller.signal,
    );
    const second = createPreferencesOpenSDLSettings(
      preferences,
      controller.signal,
    );
    expect(first).toBe(second);

    const dashboardListener = vi.fn();
    const cameraListener = vi.fn();
    const unsubDashboard = first.dashboardSettings.subscribe(dashboardListener);
    const unsubCamera = first.cameraViewSettings.subscribe(cameraListener);

    first.dashboardSettings.write("lab-1:desktop", samplePanels);
    expect(first.dashboardSettings.read("lab-1:desktop")).toEqual(samplePanels);
    expect(
      preferences.get(OPENSDL_DASHBOARD_LAYOUTS_PREFERENCE_KEY),
    ).toEqual({
      "lab-1:desktop": samplePanels,
    });
    expect(dashboardListener).toHaveBeenCalledTimes(1);

    first.dashboardSettings.writeMany({
      "lab-2:desktop": [{ sourceId: "nodes", grid: { x: 0, y: 0, w: 6, h: 4 } }],
    });
    expect(first.dashboardSettings.read("lab-2:desktop")).toEqual([
      { sourceId: "nodes", grid: { x: 0, y: 0, w: 6, h: 4 } },
    ]);
    expect(dashboardListener).toHaveBeenCalledTimes(2);

    first.cameraViewSettings.write("personal:inst-1", "cam-1", {
      fit: "cover",
      rotation: 90,
      mirrorX: true,
      guide: "grid",
    });
    expect(first.cameraViewSettings.read("personal:inst-1", "cam-1")).toEqual({
      fit: "cover",
      rotation: 90,
      mirrorX: true,
      guide: "grid",
    });
    expect(cameraListener).toHaveBeenCalledTimes(1);

    first.cameraViewSettings.write("personal:inst-1", "cam-1", undefined);
    expect(
      first.cameraViewSettings.read("personal:inst-1", "cam-1"),
    ).toBeUndefined();
    expect(
      preferences.get(OPENSDL_CAMERA_VIEWS_PREFERENCE_KEY),
    ).toBeUndefined();
    expect(cameraListener).toHaveBeenCalledTimes(2);

    controller.abort();
    first.dashboardSettings.write("lab-3:desktop", samplePanels);
    expect(first.dashboardSettings.read("lab-3:desktop")).toBeUndefined();
    expect(dashboardListener).toHaveBeenCalledTimes(2);

    unsubDashboard();
    unsubCamera();
  });

  it("supports isolated in-memory dashboard and camera preferences", () => {
    const memory = createMemoryOpenSDLSettings({
      layouts: { "lab-1": samplePanels },
    });
    expect(memory.dashboardSettings.read("lab-1")).toEqual(samplePanels);
    memory.cameraViewSettings.write("scope-a", "cam-a", {
      fit: "contain",
      rotation: 0,
      channel: "color",
    });
    expect(memory.cameraViewSettings.read("scope-a", "cam-a")?.fit).toBe(
      "contain",
    );
    memory.clear();
    expect(memory.dashboardSettings.read("lab-1")).toBeUndefined();
    expect(memory.cameraViewSettings.read("scope-a", "cam-a")).toBeUndefined();
  });
});
