// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PluginFailureError,
  type ClientModuleAccessContext,
  type ClientModuleContext,
  type ClientModulePreferences,
} from "@liyanlabs/plugin-sdk";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import {
  getDefaultHubOrigin,
  getHubOrigin,
  setHubOrigin,
} from "../service/hubService";
import { hubKeys } from "./queries/useHubQueries";
import {
  bootstrapHubOrigin,
  persistHubOrigin,
  useHubOriginDraft,
  useHubOriginMutation,
  type HubConfig,
} from "./useHubConfig";
import {
  usePlacementCatalog,
  type PlacementCatalogAssetType,
} from "./usePlacementCatalog";
import { useRuntimeSettings } from "./useRuntimeSettings";

const fixture = vi.hoisted(() => ({
  identity: "install-hub",
  scopeId: "personal:install-hub",
  access: undefined as ClientModuleAccessContext | undefined,
  signal: new AbortController().signal,
  call: vi.fn(),
  tools: undefined as ClientModuleContext<unknown>["tools"] | undefined,
  media: undefined as ClientModuleContext<unknown>["media"] | undefined,
  preferences: undefined as ClientModulePreferences | undefined,
  users: { lookup: async () => ({}) },
}));

vi.mock("../runtime", () => ({
  useOpenSDL: () => fixture,
  refreshDevices: vi.fn(),
}));

const personalAccess = createPersonalClientModuleAccess();
const toolAdapter = createTestToolAdapter((operation, args, options) =>
  fixture.call(operation, args, options),
);
fixture.access = personalAccess;
fixture.scopeId = personalScopeId(fixture.identity);
fixture.tools = toolAdapter.tools;
fixture.media = toolAdapter.media;
fixture.preferences = createTestPreferences();

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { returnObjects?: boolean }) =>
      options?.returnObjects ? {} : key,
  }),
}));

const baseConfig = {
  connection: { mode: "local" as const },
  instance: "lab",
  registry_path: "",
  config_path: null,
  espnow_gateway_ports: [],
};

let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  fixture.call.mockReset();
  fixture.signal = new AbortController().signal;
  vi.restoreAllMocks();
});

describe("useHubConfig", () => {
  it("bootstraps default origin and applies persisted hub.config.read origin", async () => {
    const lifetime = new AbortController();
    const call = vi.fn().mockResolvedValue({
      origin: "https://hub.uat.liyanlabs.com",
      default_origin: "https://hub.test.liyanlabs.com",
      customized: true,
      writable: true,
    });
    try {
      const result = await bootstrapHubOrigin({
        environment: { hubOrigin: "https://hub.test.liyanlabs.com" },
        signal: lifetime.signal,
        ...createTestToolAdapter((operation, args, options) =>
          call(operation, args, options),
        ),
      });
      expect(call).toHaveBeenCalledWith(
        "hub.config.read",
        {},
        { signal: lifetime.signal },
      );
      expect(result?.origin).toBe("https://hub.uat.liyanlabs.com");
      expect(getDefaultHubOrigin()).toBe("https://hub.test.liyanlabs.com");
      expect(getHubOrigin()).toBe("https://hub.uat.liyanlabs.com");
    } finally {
      lifetime.abort();
    }
  });

  it("silently returns null during bootstrapHubOrigin when disconnected", async () => {
    const lifetime = new AbortController();
    const call = vi.fn().mockRejectedValue(new Error("runtime_not_connected"));
    try {
      const result = await bootstrapHubOrigin({
        environment: { hubOrigin: "https://hub.test.liyanlabs.com" },
        signal: lifetime.signal,
        ...createTestToolAdapter((operation, args, options) =>
          call(operation, args, options),
        ),
      });
      expect(result).toBeNull();
      expect(getHubOrigin()).toBe("https://hub.test.liyanlabs.com");
    } finally {
      lifetime.abort();
    }
  });

  it("persists Hub origin and invalidates the single canonical hub query root", async () => {
    const lifetime = new AbortController();
    setHubOrigin("https://hub.test.liyanlabs.com", lifetime.signal);
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const updatedHub: HubConfig = {
      origin: "https://hub.liyanlabs.com",
      default_origin: "https://hub.test.liyanlabs.com",
      customized: true,
      writable: true,
    };
    fixture.signal = lifetime.signal;
    fixture.call.mockResolvedValue(updatedHub);

    let mutation!: ReturnType<typeof useHubOriginMutation>;
    function Probe() {
      mutation = useHubOriginMutation();
      return null;
    }
    root = createRoot(document.createElement("div"));
    try {
      await act(() =>
        root!.render(
          <QueryClientProvider client={queryClient}>
            <Probe />
          </QueryClientProvider>,
        ),
      );
      await act(async () => {
        await mutation.mutateAsync(" https://hub.liyanlabs.com ");
      });
      expect(fixture.call).toHaveBeenCalledWith(
        "hub.config.update",
        { origin: "https://hub.liyanlabs.com" },
        { signal: lifetime.signal },
      );
      expect(getHubOrigin()).toBe("https://hub.liyanlabs.com");
      expect(invalidateSpy).toHaveBeenCalledTimes(1);
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: hubKeys.all });

      const direct = await persistHubOrigin(
        {
          ...toolAdapter,
          signal: lifetime.signal,
          access: personalAccess,
        },
        queryClient,
        null,
      );
      expect(direct).toEqual(updatedHub);
    } finally {
      queryClient.clear();
      lifetime.abort();
    }
  });

  it("manages Hub origin draft edits, normalization, submit, reset, and read-only gating", async () => {
    const lifetime = new AbortController();
    setHubOrigin("https://hub.test.liyanlabs.com", lifetime.signal);
    const updateOrigin = vi.fn().mockResolvedValue(null);
    let hubConfig: HubConfig = {
      origin: "https://hub.test.liyanlabs.com",
      default_origin: "https://hub.test.liyanlabs.com",
      customized: false,
      writable: true,
    };
    let draftModel!: ReturnType<typeof useHubOriginDraft>;
    function Probe({ config }: { config: HubConfig }) {
      draftModel = useHubOriginDraft(config, updateOrigin);
      return null;
    }
    root = createRoot(document.createElement("div"));
    try {
      await act(() => root!.render(<Probe config={hubConfig} />));
      expect(draftModel.dirty).toBe(false);
      expect(draftModel.canSave).toBe(false);
      expect(draftModel.canReset).toBe(false);

      await act(() => {
        draftModel.setDraft("https://hub.liyanlabs.com/");
      });
      expect(draftModel.dirty).toBe(true);
      expect(draftModel.canSave).toBe(true);
      expect(draftModel.canReset).toBe(true);
      expect(draftModel.normalizedDraft).toBe("https://hub.liyanlabs.com");

      await act(() => {
        void draftModel.submit();
      });
      expect(updateOrigin).toHaveBeenCalledWith("https://hub.liyanlabs.com");

      hubConfig = {
        origin: "https://hub.liyanlabs.com",
        default_origin: "https://hub.test.liyanlabs.com",
        customized: true,
        writable: true,
      };
      await act(() => root!.render(<Probe config={hubConfig} />));
      expect(draftModel.dirty).toBe(false);
      expect(draftModel.canReset).toBe(true);

      await act(() => {
        draftModel.setDraft("https://hub.test.liyanlabs.com");
      });
      await act(() => {
        void draftModel.submit();
      });
      expect(updateOrigin).toHaveBeenLastCalledWith(null);

      await act(() => {
        void draftModel.reset();
      });
      expect(updateOrigin).toHaveBeenLastCalledWith(null);

      updateOrigin.mockClear();
      hubConfig = {
        origin: "https://hub.liyanlabs.com",
        default_origin: "https://hub.test.liyanlabs.com",
        customized: true,
        writable: false,
      };
      await act(() => root!.render(<Probe config={hubConfig} />));
      expect(draftModel.writable).toBe(false);
      expect(draftModel.canSave).toBe(false);
      expect(draftModel.canReset).toBe(false);
      await act(() => {
        void draftModel.reset();
      });
      expect(updateOrigin).not.toHaveBeenCalled();
    } finally {
      lifetime.abort();
    }
  });

  it("syncs hub config in useRuntimeSettings and invalidates the unified hub root", async () => {
    const lifetime = new AbortController();
    setHubOrigin("https://hub.test.liyanlabs.com", lifetime.signal);
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const initialHub: HubConfig = {
      origin: "https://hub.uat.liyanlabs.com",
      default_origin: "https://hub.test.liyanlabs.com",
      customized: true,
      writable: true,
    };
    const updatedHub: HubConfig = {
      origin: "https://hub.liyanlabs.com",
      default_origin: "https://hub.test.liyanlabs.com",
      customized: true,
      writable: true,
    };
    fixture.call.mockImplementation(async (method: string) => {
      if (method === "runtime.inspect") {
        return {
          config: baseConfig,
          status: { state: "stopped", last_error: null },
          hub: initialHub,
        };
      }
      if (method === "hub.config.update") {
        return updatedHub;
      }
      return { state: "stopped", last_error: null };
    });

    let model!: ReturnType<typeof useRuntimeSettings>;
    function Probe() {
      model = useRuntimeSettings();
      return null;
    }
    root = createRoot(document.createElement("div"));
    try {
      await act(() =>
        root!.render(
          <QueryClientProvider client={queryClient}>
            <Probe />
          </QueryClientProvider>,
        ),
      );
      expect(model.hub).toEqual(initialHub);
      expect(getHubOrigin()).toBe("https://hub.uat.liyanlabs.com");

      await act(() => model.updateHubOrigin(" https://hub.liyanlabs.com "));
      expect(fixture.call).toHaveBeenCalledWith(
        "hub.config.update",
        { origin: "https://hub.liyanlabs.com" },
        { signal: expect.any(AbortSignal) },
      );
      expect(model.hub).toEqual(updatedHub);
      expect(getHubOrigin()).toBe("https://hub.liyanlabs.com");
      expect(model.hubActionState).toBe("success");
      expect(invalidateSpy).toHaveBeenCalledTimes(1);
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["hub"] });

      fixture.call.mockRejectedValueOnce(
        new PluginFailureError({
          reason: "invalid_endpoint",
          phase: "configuration",
          details: null,
        }),
      );
      await act(() => model.updateHubOrigin("http://example.com"));
      expect(model.hubError).toBe("invalid_endpoint");
      expect(model.hubActionState).toBe("error");
      expect(getHubOrigin()).toBe("https://hub.liyanlabs.com");
    } finally {
      queryClient.clear();
      lifetime.abort();
    }
  });

  it("routes placement catalog queries through simulation.catalog and caches per assetType", async () => {
    const lifetime = new AbortController();
    setHubOrigin("https://hub.test.liyanlabs.com", lifetime.signal);
    fixture.call.mockResolvedValue({
      assets: [],
      next_cursor: null,
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    function Probe({ assetType }: { assetType: PlacementCatalogAssetType }) {
      usePlacementCatalog("", "", true, assetType);
      return null;
    }
    root = createRoot(document.createElement("div"));
    try {
      await act(() =>
        root!.render(
          <QueryClientProvider client={queryClient}>
            <Probe assetType="all" />
          </QueryClientProvider>,
        ),
      );
      await vi.waitFor(() => expect(fixture.call).toHaveBeenCalledTimes(1));
      expect(fixture.call).toHaveBeenCalledWith(
        "simulation.catalog",
        { type: "all", limit: 32 },
        { signal: expect.any(AbortSignal) },
      );

      await act(() =>
        root!.render(
          <QueryClientProvider client={queryClient}>
            <Probe assetType="model" />
          </QueryClientProvider>,
        ),
      );
      await vi.waitFor(() => expect(fixture.call).toHaveBeenCalledTimes(2));
      expect(fixture.call).toHaveBeenLastCalledWith(
        "simulation.catalog",
        { type: "model", limit: 32 },
        { signal: expect.any(AbortSignal) },
      );

      await act(() =>
        root!.render(
          <QueryClientProvider client={queryClient}>
            <Probe assetType="all" />
          </QueryClientProvider>,
        ),
      );
      expect(fixture.call).toHaveBeenCalledTimes(2);

      await act(() =>
        root!.render(
          <QueryClientProvider client={queryClient}>
            <Probe assetType="instrument" />
          </QueryClientProvider>,
        ),
      );
      await vi.waitFor(() => expect(fixture.call).toHaveBeenCalledTimes(3));
      expect(fixture.call).toHaveBeenLastCalledWith(
        "simulation.catalog",
        { type: "instrument", limit: 32 },
        { signal: expect.any(AbortSignal) },
      );
    } finally {
      queryClient.clear();
      lifetime.abort();
    }
  });
});
