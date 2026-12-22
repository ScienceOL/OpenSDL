import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ClientModuleContext,
} from "@liyanlabs/plugin-sdk";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import type { SavedLaboratoryConnection } from "../contract";
import { useLaboratoryDirectorySelection } from "./useLaboratoryDirectorySelection";
import {
  useRuntimeSettings,
  type RuntimeInspection,
} from "./useRuntimeSettings";
import { baseConfig } from "./useRuntimeSettings.testHarness";

type DirectoryTestContext = Pick<
  ClientModuleContext<unknown>,
  | "identity"
  | "scopeId"
  | "access"
  | "signal"
  | "tools"
  | "media"
  | "preferences"
  | "users"
>;

const fixture = vi.hoisted(() => ({
  context: null as unknown as DirectoryTestContext,
  call: vi.fn(),
}));

vi.mock("../runtime", () => ({
  useOpenSDL: () => fixture.context,
  refreshDevices: vi.fn(),
}));

const personalAccess = createPersonalClientModuleAccess();
const toolAdapter = createTestToolAdapter((operation, args, options) =>
  fixture.call(operation, args, options),
);

const physicalProfile: SavedLaboratoryConnection = {
  id: "phys-1",
  adopted: true,
  name: "Bench 1",
  has_physical: true,
  connection: {
    mode: "remote",
    auth: "account",
    endpoint: "http://100.64.0.10:50051",
  },
};

const simulationProfile: SavedLaboratoryConnection = {
  id: "sim-new",
  adopted: false,
  name: "New Simulation Lab",
  has_physical: false,
  connection: {
    mode: "local",
    simulation_only: true,
  },
};

let root: ReturnType<typeof createRoot> | undefined;
let queryClient: QueryClient | undefined;

function bindContext(identity: string) {
  fixture.context = {
    identity,
    scopeId: personalScopeId(identity),
    access: personalAccess,
    signal: new AbortController().signal,
    tools: toolAdapter.tools,
    media: toolAdapter.media,
    preferences: createTestPreferences(),
    users: { lookup: async () => ({}) },
  };
}

bindContext("inst-a");

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  queryClient?.clear();
  queryClient = undefined;
  fixture.call.mockReset();
  bindContext("inst-a");
});

describe("useLaboratoryDirectorySelection", () => {
  it("invalidates in-flight selections when identity changes or a simulation profile is created and deleted", async () => {
    bindContext("inst-a");
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let resolveConnect: ((value: unknown) => void) | null = null;
    const onSelected = vi.fn();
    const onCreated = vi.fn();
    const onDeleted = vi.fn();
    fixture.call.mockImplementation(async (method: string, args: unknown) => {
      if (method === "runtime.inspect") {
        return {
          connections: [physicalProfile],
          selected_profile_id: null,
          config: baseConfig,
          status: { state: "stopped", last_error: null },
          hub: null,
        } satisfies RuntimeInspection;
      }
      if (method === "runtime.connect") {
        return await new Promise((resolve) => {
          resolveConnect = resolve;
        });
      }
      if (method === "runtime.profile.create") {
        expect(args).toEqual({
          name: "New Simulation Lab",
          simulation_only: true,
        });
        return {
          connections: [physicalProfile, simulationProfile],
          selected_profile_id: simulationProfile.id,
          config: {
            ...baseConfig,
            connection: simulationProfile.connection,
          },
          status: {
            state: "running",
            profile_id: simulationProfile.id,
            capabilities: { has_physical: false, has_simulation: true },
            last_error: null,
          },
          hub: {
            origin: "https://hub.liyanlabs.com",
            default_origin: "https://hub.liyanlabs.com",
            customized: false,
            writable: true,
          },
        } satisfies RuntimeInspection;
      }
      if (method === "runtime.profile.delete") {
        expect(args).toEqual({ profile_id: simulationProfile.id });
        return {
          connections: [physicalProfile],
          selected_profile_id: null,
          config: baseConfig,
          status: { state: "stopped", last_error: null },
          hub: null,
        } satisfies RuntimeInspection;
      }
      throw new Error(`Unexpected RPC ${method}`);
    });

    let latest!: ReturnType<typeof useLaboratoryDirectorySelection>;
    function Harness({ tick }: { readonly tick: number }) {
      void tick;
      const runtime = useRuntimeSettings();
      latest = useLaboratoryDirectorySelection({
        runtime,
        translate: (key) => key,
        onSelected,
        onCreated,
        onDeleted,
      });
      return null;
    }

    root = createRoot(document.createElement("div"));
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient!}>
          <Harness tick={0} />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(latest.connections).toHaveLength(1));

    let firstSelectPromise!: Promise<void>;
    await act(() => {
      firstSelectPromise = latest.handleSelectConnection(physicalProfile);
    });
    await vi.waitFor(() => expect(resolveConnect).not.toBeNull());
    expect(latest.selectionBusy).toBe(true);

    bindContext("inst-b");
    await act(() =>
      root!.render(
        <QueryClientProvider client={queryClient!}>
          <Harness tick={1} />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(latest.selectionBusy).toBe(false));
    expect(latest.selectionError).toBe("");

    await act(async () => {
      resolveConnect?.({
        connections: [physicalProfile],
        selected_profile_id: physicalProfile.id,
        config: { ...baseConfig, connection: physicalProfile.connection },
        status: {
          state: "running",
          profile_id: physicalProfile.id,
          last_error: null,
        },
        hub: null,
      });
      await firstSelectPromise;
    });
    expect(onSelected).not.toHaveBeenCalled();

    resolveConnect = null;
    let secondSelectPromise!: Promise<void>;
    await act(() => {
      secondSelectPromise = latest.handleSelectConnection(physicalProfile);
    });
    await vi.waitFor(() => expect(resolveConnect).not.toBeNull());
    expect(latest.selectionBusy).toBe(true);

    await act(async () => {
      resolveConnect?.({
        connections: [physicalProfile],
        selected_profile_id: physicalProfile.id,
        config: { ...baseConfig, connection: physicalProfile.connection },
        status: {
          state: "running",
          profile_id: physicalProfile.id,
          last_error: null,
        },
        hub: null,
      });
      await secondSelectPromise;
    });
    expect(onSelected).toHaveBeenCalledWith(physicalProfile);

    await act(async () => {
      await latest.dialogs.handleCreate({
        name: "New Simulation Lab",
        simulation_only: true,
      });
    });
    expect(latest.selectionBusy).toBe(false);
    expect(onCreated).toHaveBeenCalledWith(simulationProfile);

    await act(async () => {
      await latest.dialogs.handleDelete(simulationProfile);
    });
    expect(onDeleted).toHaveBeenCalledWith(simulationProfile);
  });
});
