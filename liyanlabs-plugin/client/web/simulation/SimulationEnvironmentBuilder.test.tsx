import { starterRoom } from "../../shared/core/environmentAsset";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../../shared/__fixtures__/clientModuleContextFixture";
import type { HubAssetSummary } from "../../shared/contract";
import { SimulationEnvironmentBuilder } from "./SimulationEnvironmentBuilder";

const fixture = vi.hoisted(() => ({
  changeRoom: vi.fn(),
  opensdlCall: vi.fn(),
  origin: "https://hub.test.liyanlabs.com",
}));

const mockOpenSDLContext = {
  identity: "install-builder",
  installationId: "install-builder",
  scopeId: personalScopeId("install-builder"),
  access: createPersonalClientModuleAccess(),
  signal: new AbortController().signal,
  ...createTestToolAdapter((operation, args, options) =>
    fixture.opensdlCall(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

vi.mock("../../shared/runtime", () => ({
  useOpenSDL: () => mockOpenSDLContext,
}));

vi.mock("../../shared/service/hubService", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../shared/service/hubService")>();
  return {
    ...actual,
    useHubOrigin: () => fixture.origin,
    getDefaultHubOrigin: () => "https://hub.liyanlabs.com",
  };
});
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
  }),
}));
let root: ReturnType<typeof createRoot>;
let cache: QueryClient;
afterEach(async () => {
  await act(() => root?.unmount());
  document.body.innerHTML = "";
  cache?.clear();
  fixture.origin = "https://hub.test.liyanlabs.com";
  vi.clearAllMocks();
});

it("displays active Hub host, renders thumbnail cards, switches asset type tabs, and creates an environment", async () => {
  const add = vi.fn();
  const reference =
    "hub.test.liyanlabs.com/opensdl/balance@sha256:" + "a".repeat(64);
  const thumbnailUrl =
    "https://hub.test.liyanlabs.com/api/v1/assets/opensdl/balance/thumbnail.png";
  const catalogAssets: HubAssetSummary[] = [
    {
      tags: ["laboratory"],
      namespace: "opensdl",
      name: "analytical-suite",
      display_name: "Analytical Suite",
      description: "",
      category: "scene",
      version: "1.0.0",
      manifest_digest: "sha256:" + "9".repeat(64),
      preview_digest: "sha256:" + "8".repeat(64),
      preview_url: "",
      thumbnail_url: "",
      reference:
        "hub.test.liyanlabs.com/opensdl/analytical-suite@sha256:" +
        "9".repeat(64),
      asset_type: "scene",
    },
    {
      tags: ["balance"],
      namespace: "opensdl",
      name: "balance",
      display_name: "Balance",
      description: "",
      category: "balance",
      version: "1.2.0",
      manifest_digest: "sha256:" + "a".repeat(64),
      preview_digest: "sha256:" + "b".repeat(64),
      preview_url: "",
      thumbnail_url: thumbnailUrl,
      reference,
      asset_type: "instrument",
    },
  ];
  fixture.opensdlCall.mockImplementation(async (operation: string) => {
    if (operation === "simulation.catalog") {
      return { assets: catalogAssets, next_cursor: null };
    }
    return {};
  });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  root = createRoot(container);
  const render = (
    initial:
      | import("../../shared/hooks/useSimulationEnvironment").SimulationEnvironment
      | null,
  ) =>
    act(() =>
      root.render(
        <QueryClientProvider client={cache}>
          <SimulationEnvironmentBuilder
            initial={initial}
            onPick={vi.fn()}
            onAdd={add}
            busy={false}
            error=""
            onChangeRoom={fixture.changeRoom}
          />
        </QueryClientProvider>,
      ),
    );
  await render(null);
  expect(fixture.opensdlCall).toHaveBeenCalledWith(
    "simulation.catalog",
    expect.objectContaining({ type: "scene", tag: "laboratory" }),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(
    container.querySelector('[data-testid="hub-origin-banner"]')?.textContent,
  ).toContain("hub.test.liyanlabs.com");

  const roomButton = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes("builder.rooms.starter-bench"),
  )!;
  await act(() => roomButton.click());
  const scene = {
    name: "capsule.simulation.builder.defaultName",
    revision: 0,
    room: starterRoom.ref,
    instruments: [],
  };
  expect(fixture.changeRoom).toHaveBeenCalledWith(
    starterRoom.ref,
    "capsule.simulation.builder.defaultName",
  );
  await render({ ...scene, revision: 1 });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(fixture.opensdlCall.mock.calls.at(-1)).toEqual([
    "simulation.catalog",
    expect.objectContaining({ type: "all", limit: 32 }),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  ]);

  const thumbnail = container.querySelector<HTMLImageElement>("img");
  expect(thumbnail).not.toBeNull();
  expect(thumbnail?.getAttribute("src")).toBe(thumbnailUrl);
  expect(container.textContent).toContain("opensdl/balance");
  expect(container.textContent).not.toContain("opensdl/analytical-suite");
  expect(container.textContent).toContain("v1.2.0");
  expect(container.textContent).toContain(
    "capsule.simulation.builder.capabilities.simulatable",
  );

  const instrumentTab = Array.from(
    container.querySelectorAll('[role="tab"]'),
  ).find((tab) =>
    tab.textContent?.includes(
      "capsule.simulation.builder.assetTypes.instrument",
    ),
  ) as HTMLButtonElement;
  await act(() => instrumentTab.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(fixture.opensdlCall.mock.calls.at(-1)).toEqual([
    "simulation.catalog",
    expect.objectContaining({ type: "instrument", limit: 32 }),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  ]);

  const instrument = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes("Balance"),
  )!;
  expect(instrument).toBeDefined();
  await act(() => instrument.click());
  expect(container.querySelector('input[type="number"]')).toBeNull();
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ pull_reference: reference }),
  );
  expect(container.querySelector("textarea")).toBeNull();
});

it("persists Hub origin via useHubOriginMutation, reports switch errors, and falls back when a thumbnail fails", async () => {
  const sensorAsset: HubAssetSummary = {
    tags: ["sensor"],
    namespace: "opensdl",
    name: "orbbec-gemini-335",
    display_name: "Orbbec Gemini 335",
    description: "",
    category: "sensor",
    version: "1.0.0",
    manifest_digest: "sha256:" + "c".repeat(64),
    preview_digest: "sha256:" + "d".repeat(64),
    preview_url: "",
    thumbnail_url: "https://hub.test.liyanlabs.com/broken.png",
    reference:
      "hub.test.liyanlabs.com/opensdl/orbbec-gemini-335@sha256:" +
      "c".repeat(64),
    asset_type: "sensor",
  };
  let failNextHubUpdate = false;
  fixture.opensdlCall.mockImplementation(async (operation: string) => {
    if (operation === "simulation.catalog") {
      return { assets: [sensorAsset], next_cursor: null };
    }
    if (operation === "hub.config.update") {
      if (failNextHubUpdate) {
        failNextHubUpdate = false;
        throw new Error("hub switch failed");
      }
      return {
        origin: "https://hub.liyanlabs.com",
        default_origin: "https://hub.liyanlabs.com",
        customized: false,
        writable: true,
      };
    }
    return {};
  });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidateSpy = vi.spyOn(cache, "invalidateQueries");
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(() =>
    root.render(
      <QueryClientProvider client={cache}>
        <SimulationEnvironmentBuilder
          initial={{
            revision: 1,
            name: "Studio 516",
            room: starterRoom.ref,
            instruments: [],
          }}
          onPick={vi.fn()}
          onAdd={vi.fn()}
          busy={false}
          error=""
          hubWritable
          onChangeRoom={fixture.changeRoom}
        />
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(container.textContent).toContain(
    "capsule.simulation.builder.capabilities.visualModel",
  );
  expect(container.textContent).not.toContain(
    "capsule.simulation.builder.capabilities.simulatable",
  );

  const previousScrollIntoView = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView",
  );
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  try {
    expect(container.querySelector("select")).toBeNull();
    const hubTrigger = container.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label="capsule.simulation.builder.hubSwitcherLabel"]',
    )!;
    expect(hubTrigger).not.toBeNull();
    expect(hubTrigger.textContent).toContain(
      "capsule.simulation.builder.hubPresets.test",
    );

    const pickHubOption = async (label: string) => {
      await act(async () => {
        hubTrigger.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      const option = [
        ...document.querySelectorAll<HTMLElement>('[role="option"]'),
      ].find((entry) => entry.textContent === label);
      expect(option).toBeDefined();
      await act(async () => {
        option!.click();
      });
    };

    await pickHubOption("capsule.simulation.builder.hubPresets.prod");
    await vi.waitFor(() =>
      expect(fixture.opensdlCall).toHaveBeenCalledWith(
        "hub.config.update",
        { origin: "https://hub.liyanlabs.com" },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["hub"] });

    failNextHubUpdate = true;
    await pickHubOption("capsule.simulation.builder.hubPresets.uat");
    await vi.waitFor(() =>
      expect(container.textContent).toContain(
        "capsule.simulation.builder.hubSwitchFailed",
      ),
    );
  } finally {
    if (previousScrollIntoView) {
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollIntoView",
        previousScrollIntoView,
      );
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  }

  const img = container.querySelector<HTMLImageElement>("img")!;
  expect(img).not.toBeNull();
  await act(() => {
    img.dispatchEvent(new Event("error"));
  });
  expect(container.querySelector("img")).toBeNull();
});

it("fails closed to read-only Hub switcher by default and when hubWritable is false", async () => {
  fixture.opensdlCall.mockResolvedValue({ assets: [], next_cursor: null });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root.render(
      <QueryClientProvider client={cache}>
        <SimulationEnvironmentBuilder
          initial={{
            revision: 1,
            name: "Studio 516",
            room: starterRoom.ref,
            instruments: [],
          }}
          onPick={vi.fn()}
          onAdd={vi.fn()}
          busy={false}
          error=""
          onChangeRoom={fixture.changeRoom}
        />
      </QueryClientProvider>,
    ),
  );
  const hubTrigger = container.querySelector<HTMLButtonElement>(
    'button[role="combobox"][aria-label="capsule.simulation.builder.hubSwitcherLabel"]',
  )!;
  expect(hubTrigger.disabled).toBe(true);
  expect(container.textContent).toContain(
    "capsule.simulation.builder.hubReadOnlyHint",
  );
});

it("shows visual-only model assets in the model tab while excluding instruments and scenes", async () => {
  const mixedAssets: HubAssetSummary[] = [
    {
      tags: ["balance"],
      namespace: "opensdl",
      name: "balance",
      display_name: "Sim Balance",
      description: "",
      category: "balance",
      version: "1.0.0",
      manifest_digest: "sha256:" + "1".repeat(64),
      preview_digest: "sha256:" + "2".repeat(64),
      preview_url: "",
      thumbnail_url: "",
      reference:
        "hub.test.liyanlabs.com/opensdl/balance@sha256:" + "1".repeat(64),
      asset_type: "instrument",
    },
    {
      tags: ["sensor"],
      namespace: "opensdl",
      name: "gemini-335",
      display_name: "Depth Sensor",
      description: "",
      category: "sensor",
      version: "1.0.0",
      manifest_digest: "sha256:" + "3".repeat(64),
      preview_digest: "sha256:" + "4".repeat(64),
      preview_url: "",
      thumbnail_url: "",
      reference:
        "hub.test.liyanlabs.com/opensdl/gemini-335@sha256:" + "3".repeat(64),
      asset_type: "sensor",
    },
    {
      tags: ["model"],
      namespace: "opensdl",
      name: "rack-tray",
      display_name: "Sample Rack",
      description: "",
      category: "model",
      version: "1.0.0",
      manifest_digest: "sha256:" + "5".repeat(64),
      preview_digest: "sha256:" + "6".repeat(64),
      preview_url: "",
      thumbnail_url: "",
      reference:
        "hub.test.liyanlabs.com/opensdl/rack-tray@sha256:" + "5".repeat(64),
      asset_type: "model",
    },
    {
      tags: ["laboratory"],
      namespace: "opensdl",
      name: "suite-room",
      display_name: "Suite Room",
      description: "",
      category: "scene",
      version: "1.0.0",
      manifest_digest: "sha256:" + "7".repeat(64),
      preview_digest: "sha256:" + "8".repeat(64),
      preview_url: "",
      thumbnail_url: "",
      reference:
        "hub.test.liyanlabs.com/opensdl/suite-room@sha256:" + "7".repeat(64),
      asset_type: "scene",
    },
  ];
  fixture.opensdlCall.mockResolvedValue({
    assets: mixedAssets,
    next_cursor: null,
  });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root.render(
      <QueryClientProvider client={cache}>
        <SimulationEnvironmentBuilder
          initial={{
            revision: 1,
            name: "Studio 516",
            room: starterRoom.ref,
            instruments: [],
          }}
          onPick={vi.fn()}
          onAdd={vi.fn()}
          busy={false}
          error=""
          onChangeRoom={fixture.changeRoom}
        />
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

  const modelTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
    (tab) =>
      tab.textContent?.includes("capsule.simulation.builder.assetTypes.model"),
  ) as HTMLButtonElement;
  expect(modelTab).toBeDefined();
  await act(() => modelTab.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(fixture.opensdlCall.mock.calls.at(-1)).toEqual([
    "simulation.catalog",
    expect.objectContaining({ type: "model", limit: 32 }),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  ]);
  expect(container.textContent).toContain("Depth Sensor");
  expect(container.textContent).toContain("Sample Rack");
  expect(container.textContent).not.toContain("Sim Balance");
  expect(container.textContent).not.toContain("Suite Room");
  expect(container.textContent).toContain(
    "capsule.simulation.builder.capabilities.visualModel",
  );
  expect(container.textContent).not.toContain(
    "capsule.simulation.builder.capabilities.simulatable",
  );
});

it("edits room selection and scene name locally through onChangeRoom and onRename without revision increments or mutation RPCs", async () => {
  const onChangeRoom = vi.fn();
  const onRename = vi.fn();
  fixture.opensdlCall.mockResolvedValue({ assets: [], next_cursor: null });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  root = createRoot(container);
  await act(() =>
    root.render(
      <QueryClientProvider client={cache}>
        <SimulationEnvironmentBuilder
          initial={{
            revision: 3,
            name: "Studio 516",
            room: starterRoom.ref,
            instruments: [],
          }}
          onPick={vi.fn()}
          onAdd={vi.fn()}
          busy={false}
          error=""
          onChangeRoom={onChangeRoom}
          onRename={onRename}
        />
      </QueryClientProvider>,
    ),
  );

  const switchRoomButton = Array.from(
    container.querySelectorAll("button"),
  ).find((button) =>
    button.textContent?.includes("capsule.simulation.builder.newRoom"),
  )!;
  await act(() => switchRoomButton.click());

  const nameInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="capsule.simulation.builder.name"]',
  )!;
  const valueSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(() => {
    valueSetter?.call(nameInput, "Pipetting Bench");
    nameInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    nameInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  expect(onRename).toHaveBeenCalledWith("Pipetting Bench");

  const starterButton = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes("builder.rooms.starter-bench"),
  )!;
  await act(() => starterButton.click());
  expect(onChangeRoom).toHaveBeenCalledWith(starterRoom.ref, "Pipetting Bench");
  const nonCatalogCalls = fixture.opensdlCall.mock.calls.filter(
    ([operation]) => operation !== "simulation.catalog",
  );
  expect(nonCatalogCalls).toEqual([]);
  expect(
    container.querySelector(
      'input[aria-label="capsule.simulation.builder.name"]',
    ),
  ).toBeNull();
});
