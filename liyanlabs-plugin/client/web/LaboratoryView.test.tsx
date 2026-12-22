// @vitest-environment jsdom
import {
  clickLabel,
  createLaboratoryTestQueryClient,
  laboratoryInventory as inventory,
  resetLaboratoryInventory,
} from "./__fixtures__/laboratoryViewTestHarness";
import { createMemoryOpenSDLSettings } from "../shared/core/openSDLDashboardSettings";
import { QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import type { OsdlDevice } from "../shared/contract";
import {
  filterLaboratoryEntries,
  projectLaboratoryInventory,
} from "../shared/core/laboratoryDevices";
import { clearLaboratoryViewMemory } from "./laboratoryViewMemory";
import { LaboratoryView } from "./LaboratoryView";

const settingsStore = createMemoryOpenSDLSettings();
const { dashboardSettings, cameraViewSettings } = settingsStore;

function createViewMount(attachToBody = false) {
  const queryClient = createLaboratoryTestQueryClient();
  const container = document.createElement("div");
  if (attachToBody) {
    document.body.append(container);
  }
  const root = createRoot(container);
  const render = () =>
    act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <LaboratoryView
            dashboardSettings={dashboardSettings}
            cameraViewSettings={cameraViewSettings}
          />
        </QueryClientProvider>,
      ),
    );
  const cleanup = async () => {
    await act(() => root.unmount());
    queryClient.clear();
    if (attachToBody) {
      container.remove();
    }
  };
  return { container, render, cleanup };
}

afterEach(() => {
  resetLaboratoryInventory();
  settingsStore.clear();
  clearLaboratoryViewMemory();
});

it("shows device discovery until the first inventory arrives", async () => {
  inventory.status = "loading";
  const { container, render, cleanup } = createViewMount();
  try {
    await render();
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "loadingDevices",
    );
    expect(
      container.querySelector('[data-slot="laboratory-topology"]'),
    ).toBeNull();

    inventory.status = "live";
    await render();
    expect(container.querySelector("h2")?.textContent).toBe("viewOverview");
    expect(
      container.querySelector('[data-slot="laboratory-topology"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-slot="topology-hub-node"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-topology-node="cam131"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-topology-worker="gamma"]'),
    ).not.toBeNull();
    expect(container.textContent).not.toContain("loadingDevices");
  } finally {
    await cleanup();
  }
});

it("offers an inventory retry without rendering an empty device list on failure", async () => {
  inventory.status = "failed";
  const { container, render, cleanup } = createViewMount();
  try {
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "loadError",
    );
    expect(
      container.querySelector('[data-slot="laboratory-device-workspace"]'),
    ).toBeNull();
    const retry = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "tryAgain",
    );
    expect(retry).toBeDefined();
    await act(() => retry!.click());
    expect(inventory.refresh).toHaveBeenCalledOnce();
  } finally {
    await cleanup();
  }
});

it("shows the server name and keeps disconnect inside connected settings", async () => {
  const { container, render, cleanup } = createViewMount();
  try {
    await render();
    expect(container.querySelector("h1")?.textContent).toBe(
      "Central Research Laboratory",
    );
    expect(container.querySelector("header")?.textContent).toContain(
      "Chemistry and automation",
    );
    const refresh = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "refresh",
    );
    await act(() => refresh!.click());
    expect(inventory.refresh).toHaveBeenCalledOnce();
    expect(inventory.runtimeAction).toHaveBeenCalledWith(
      "laboratory.profile.read",
    );
    expect(container.textContent).not.toContain("disconnect");
    const settings = container.querySelector<HTMLButtonElement>(
      '[role="tab"][data-tab="settings"]',
    );
    expect(settings).not.toBeNull();
    await act(() => settings!.click());
    expect(inventory.runtimeAction).toHaveBeenNthCalledWith(
      2,
      "laboratory.profile.read",
    );
    expect(
      container.querySelector<HTMLInputElement>('input:not([type="file"])')
        ?.value,
    ).toBe("Central Research");
    expect(container.querySelector("textarea")?.value).toBe(
      "Chemistry and automation",
    );
    const membersSection = container.querySelector(
      '[data-slot="laboratory-members"]',
    );
    expect(membersSection?.textContent).toContain("lyq44734");
    expect(membersSection?.textContent).toContain("owner");
    expect(membersSection?.textContent).toContain("memberOnline");
    expect(membersSection?.querySelector("img")?.getAttribute("src")).toBe(
      "https://liyanlabs.local/avatar/lyq44734.png",
    );
    const atomIcon = container.querySelector<HTMLButtonElement>(
      'button[role="radio"][aria-label="atom"]',
    );
    expect(atomIcon).not.toBeNull();
    await act(() => atomIcon!.click());
    const saveButton = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    );
    expect(saveButton?.disabled).toBe(false);
    await act(() =>
      container
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    expect(inventory.runtimeAction).toHaveBeenLastCalledWith(
      "laboratory.profile.update",
      {
        name: "Central Research",
        description: "Chemistry and automation",
        icon: "atom",
        revision: "785b2ac4-19f7-43b7-9b0d-6110c418b41a",
      },
    );
    expect(container.textContent).toContain("disconnect");
    expect(container.textContent).not.toContain("advancedHardware");
  } finally {
    await cleanup();
  }
});

it("lists a standalone camera, filters to it and opens read-only playback", async () => {
  const { container, render, cleanup } = createViewMount();
  try {
    await render();
    await clickLabel(container, "devices");
    const workspace = container.querySelector<HTMLElement>(
      '[data-slot="laboratory-device-workspace"]',
    )!;
    expect(workspace).not.toBeNull();
    const cameraFilter = [...workspace.querySelectorAll("button")].find(
      (button) => button.textContent === "cameras 1",
    );
    expect(cameraFilter).toBeDefined();
    await act(() => cameraFilter!.click());
    const row = workspace.querySelector<HTMLButtonElement>(
      'button[aria-label$=" cam131"]',
    );
    expect(row).not.toBeNull();
    await act(() => row!.click());
    expect(
      workspace.querySelector('video[aria-label="cam131"][data-actions=""]'),
    ).not.toBeNull();
    expect(workspace.textContent).not.toContain("onlineBadge");
  } finally {
    await cleanup();
  }
});

it("shares the existing instrument row when a camera has the same ID", () => {
  const device = {
    device_id: "linked",
    device_type: "camera",
    description: "Linked camera",
    online: false,
    actions: [{ name: "ptz_move", description: "Move camera" }],
    last_status: null,
  };
  const linked = { id: "linked", description: "Linked stream" };
  const independent = { id: "cam131", description: "ScienceOL camera" };
  const inventory = projectLaboratoryInventory([device], [linked, independent]);
  expect(inventory.counts).toEqual({ all: 2, cameras: 2, instruments: 0 });
  expect(inventory.entries).toEqual([
    { id: "cam131", camera: independent },
    { id: "linked", device, camera: linked },
  ]);
});

it("keeps device and camera rows in the same order across live inventory updates", () => {
  const device: OsdlDevice = {
    device_id: "scienceol:scale",
    device_type: "balance",
    description: "Scale",
    online: true,
    actions: [],
    last_status: null,
  };
  const other = { ...device, device_id: "gamma:scale", online: false };
  const cameras = [
    { id: "scienceol:camera", description: "Instrument camera" },
    { id: "gamma:camera", description: "Bench camera" },
  ];
  const first = projectLaboratoryInventory([device, other], cameras);
  const updated = projectLaboratoryInventory(
    [
      { ...other, online: true },
      { ...device, online: false },
    ],
    [...cameras].reverse(),
  );
  const ordered = [
    "gamma:camera",
    "gamma:scale",
    "scienceol:camera",
    "scienceol:scale",
  ];
  expect(first.entries.map((entry) => entry.id)).toEqual(ordered);
  expect(updated.entries.map((entry) => entry.id)).toEqual(ordered);
});

it("omits empty telemetry in the list and details, then shows zero and false when reported", async () => {
  const device: OsdlDevice = {
    device_id: "gamma:balance",
    device_type: "balance",
    description: "Balance",
    online: true,
    actions: [],
    last_status: {
      device_id: "gamma:balance",
      timestamp: 1,
      properties: { empty: "  ", missing: null },
    },
  };
  inventory.devices = [device];
  const { container, render, cleanup } = createViewMount();
  try {
    await render();
    await clickLabel(container, "devices");
    const workspace = container.querySelector<HTMLElement>(
      '[data-slot="laboratory-device-workspace"]',
    )!;
    expect(workspace).not.toBeNull();
    const row = workspace.querySelector<HTMLButtonElement>(
      'button[aria-label$=" gamma:balance"]',
    );
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain("onlineBadge");
    expect(row?.textContent).not.toContain("empty");
    expect(row?.textContent).not.toContain("noStatus");
    await act(() => row!.click());
    expect(
      workspace.querySelector('[aria-label="lastStatusLabel"]'),
    ).toBeNull();
    expect(workspace.textContent).not.toContain("statusTimestamp");

    inventory.devices = [
      {
        ...device,
        last_status: {
          device_id: device.device_id,
          timestamp: 2,
          properties: { amount: 0, enabled: false },
        },
      },
    ];
    await render();
    const telemetry = workspace.querySelector('[aria-label="lastStatusLabel"]');
    expect(telemetry?.textContent).toContain("amount0");
    expect(telemetry?.textContent).toContain("enabledfalse");
    expect(row?.textContent).toContain("amount · 0");
  } finally {
    await cleanup();
  }
});

it("uses the same manufacturer marks and distinct class icons in the list and dashboard", async () => {
  inventory.devices = [
    { id: "station", type: "prcxi.sc9300", description: "SC9300" },
    { id: "qpcr", type: "jialeme.qpcr", description: "QX96M" },
    { id: "arm", type: "elite.es66", description: "ES66" },
    {
      id: "depth",
      type: "v4l2.depth_camera",
      description: "Orbbec Gemini 335",
    },
    {
      id: "unidentified",
      type: "v4l2.depth_camera",
      description: "Depth Camera",
    },
    { id: "robot", type: "robot_arm", description: "Robot arm" },
    { id: "pipette", type: "pipette.sopa.YYQ", description: "Pipette" },
    ...["X", "Y", "Z"].map((axis) => ({
      id: `station:${axis}`,
      type: `stepper_motor.laiyu_xyz.${axis}`,
      description: `${axis} axis`,
    })),
  ].map(({ id, type, description }) => ({
    device_id: id,
    device_type: type,
    description,
    online: true,
    actions: [],
    last_status: null,
  }));
  dashboardSettings.write(JSON.stringify(["camera-installation", null]), [
    { sourceId: "arm", grid: { x: 0, y: 0, w: 4, h: 4 } },
    { sourceId: "cam131", grid: { x: 4, y: 0, w: 4, h: 5 } },
    { sourceId: "station:Z", grid: { x: 8, y: 0, w: 4, h: 4 } },
  ]);
  const { container, render, cleanup } = createViewMount();
  try {
    await render();
    await clickLabel(container, "devices");
    for (const [id, manufacturer] of [
      ["station", "PRCXI"],
      ["qpcr", "Jialeme"],
      ["arm", "Elite Robots"],
      ["depth", "Orbbec"],
    ]) {
      const row = container.querySelector(`button[aria-label$=" ${id}"]`);
      const mark = row?.querySelector(`img[title="${manufacturer}"]`);
      expect(mark).not.toBeNull();
      expect(mark?.getAttribute("src")).toMatch(/^(data:|\/)/);
    }
    const glyph = (id: string) =>
      container
        .querySelector(`button[aria-label$=" ${id}"] img[alt=""]:not([title])`)
        ?.getAttribute("src");
    const classGlyphs = [
      glyph("unidentified"),
      glyph("robot"),
      glyph("pipette"),
    ];
    expect(classGlyphs.every(Boolean)).toBe(true);
    expect(new Set(classGlyphs).size).toBe(3);
    const cameraGlyph = glyph("cam131");
    expect(cameraGlyph).toBe(glyph("unidentified"));
    for (const axis of ["X", "Y", "Z"]) {
      const row = container.querySelector(
        `button[aria-label$=" station:${axis}"]`,
      );
      expect(row?.querySelector('span[aria-hidden="true"]')?.textContent).toBe(
        axis,
      );
    }
    await clickLabel(container, "overview");
    expect(
      container.querySelector(
        '[data-panel-id="arm"] img[title="Elite Robots"]',
      ),
    ).not.toBeNull();
    expect(
      container
        .querySelector('[data-panel-id="cam131"] img[alt=""]')
        ?.getAttribute("src"),
    ).toBe(cameraGlyph);
    expect(
      container.querySelector(
        '[data-panel-id="station:Z"] span[aria-hidden="true"]',
      )?.textContent,
    ).toBe("Z");
  } finally {
    await cleanup();
  }
});

it("lists a registered depth camera even without a playable media source", () => {
  const depth: OsdlDevice = {
    device_id: "gamma:gemini-335",
    device_type: "v4l2_camera",
    role: "camera",
    description: "Orbbec Gemini 335",
    online: true,
    actions: [],
    last_status: null,
  };
  const { counts, entries } = projectLaboratoryInventory([depth]);
  expect(counts).toEqual({ all: 1, cameras: 1, instruments: 0 });
  expect(filterLaboratoryEntries(entries, "cameras", "", (key) => key)).toEqual(
    [{ id: "gamma:gemini-335", device: depth, camera: undefined }],
  );
});

it("promotes declared pipetting controls and keeps uncommon operations collapsed", async () => {
  const empty = { type: "object", properties: {}, additionalProperties: false };
  const coordinate = {
    type: "object",
    properties: { x: { type: "number" } },
    required: ["x"],
    additionalProperties: false,
  };
  inventory.devices = [
    {
      device_id: "lab:station",
      device_type: "prcxi.sc9300",
      description: "SC9300",
      online: true,
      actions: [
        ["reset", empty],
        ["status", empty],
        ["position", coordinate],
        ["move", coordinate],
        ["stop", empty],
        ["aspirate", coordinate],
      ].map(([name, params_schema]) => ({
        name: String(name),
        description: String(name),
        params_schema,
      })),
      last_status: null,
    },
    {
      device_id: "lab:sopa",
      device_type: "pipette.sopa.YYQ",
      role: "pipette",
      description: "SOPA pipette",
      online: true,
      actions: [
        { name: "query_status", description: "SOPA status" },
        { name: "query_position", description: "Read plunger position" },
        {
          name: "move_absolute",
          description: "Move plunger",
          params_schema: coordinate,
        },
        { name: "eject_tip", description: "Eject current tip" },
      ],
      last_status: null,
    },
  ];
  inventory.send.mockResolvedValue({ status: "succeeded" });
  const { container, render, cleanup } = createViewMount(true);
  const label = (key: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === key,
    );
  const pick = (id: string) =>
    act(() =>
      container
        .querySelector<HTMLButtonElement>(`button[aria-label$=" ${id}"]`)!
        .click(),
    );
  try {
    await render();
    await act(() =>
      container
        .querySelector<HTMLButtonElement>('[data-topology-node="lab:station"]')!
        .click(),
    );
    expect(label("readPosition")).toBeDefined();
    expect(label("absoluteMove")).toBeDefined();
    expect(label("aspirate")).toBeDefined();
    expect(label("jog")).toBeUndefined();
    expect(label("ejectTip")).toBeUndefined();
    expect(
      container.querySelector('button[aria-label="selectAction"]'),
    ).toBeNull();
    await clickLabel(container, "readStatus");
    expect(inventory.send).toHaveBeenLastCalledWith({
      device_id: "lab:station",
      action: "status",
      params: {},
    });
    await clickLabel(container, "stop");
    expect(inventory.send).toHaveBeenLastCalledWith({
      device_id: "lab:station",
      action: "stop",
      params: {},
    });
    await clickLabel(container, "absoluteMove");
    expect(
      container.querySelector<HTMLInputElement>('input[name="x"]')?.value,
    ).toBe("");
    expect(inventory.send).toHaveBeenCalledTimes(2);
    await clickLabel(container, "moreActions");
    expect(
      container.querySelector('button[aria-label="selectAction"]')?.textContent,
    ).toBe("reset");

    await pick("lab:sopa");
    expect(label("stop")).toBeUndefined();
    expect(label("ejectTip")).toBeDefined();
    expect(label("absoluteMove")).toBeDefined();
    await clickLabel(container, "readStatus");
    expect(inventory.send).toHaveBeenLastCalledWith({
      device_id: "lab:sopa",
      action: "query_status",
      params: {},
    });
  } finally {
    await cleanup();
  }
});
