import { QueryClient } from "@tanstack/react-query";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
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
import type { SavedLaboratoryConnection } from "../contract";
import {
  baseConfig,
  mountRuntimeSettingsProbe,
  type RuntimeSettingsProbeHandle,
} from "./useRuntimeSettings.testHarness";
import { scenesRootQueryKey } from "./useScenes";
import { simulationRootQueryKey } from "./useSimulationEnvironment";

const fixture = vi.hoisted(() => ({
  identity: "inst-runtime-directory-test",
  scopeId: "personal:inst-runtime-directory-test",
  access: undefined as ClientModuleAccessContext | undefined,
  call: vi.fn(),
  tools: undefined as ClientModuleContext<unknown>["tools"] | undefined,
  media: undefined as ClientModuleContext<unknown>["media"] | undefined,
  preferences: undefined as ClientModulePreferences | undefined,
  users: { lookup: async () => ({}) },
  refreshDevices: vi.fn(),
}));

vi.mock("../runtime", () => ({
  useOpenSDL: () => fixture,
  refreshDevices: fixture.refreshDevices,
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

let probe: RuntimeSettingsProbeHandle | undefined;

afterEach(async () => {
  await probe?.unmount();
  probe = undefined;
  fixture.call.mockReset();
  fixture.refreshDevices.mockReset();
});

function bindFixture() {
  fixture.access = personalAccess;
  fixture.scopeId = personalScopeId(fixture.identity);
}

it("creates, selects, refreshes, and deletes profiles while invalidating scene and simulation caches", async () => {
  bindFixture();
  const queryClient = new QueryClient();
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  const physicalProfile: SavedLaboratoryConnection = {
    id: "156293de-2c82-4e58-a63f-0b324c701d89",
    adopted: true,
    name: "Bench 516",
    has_physical: true,
    connection: {
      mode: "remote",
      auth: "account",
      endpoint: "http://100.64.0.1:50051",
    },
  };
  const simulationProfile: SavedLaboratoryConnection = {
    id: "99a4b84d-a1df-42f8-8c28-c50cced7102a",
    adopted: false,
    name: "Sandbox Bench",
    description: "Pure sim",
    has_physical: false,
    connection: {
      mode: "local",
      simulation_only: true,
    },
  };
  const defaultHub = {
    origin: "https://hub.liyanlabs.com",
    default_origin: "https://hub.liyanlabs.com",
    customized: false,
    writable: true,
  };
  fixture.call.mockImplementation(async (method: string, args: unknown) => {
    if (method === "runtime.inspect") {
      return {
        connections: [physicalProfile],
        selected_profile_id: physicalProfile.id,
        config: { ...baseConfig, connection: physicalProfile.connection },
        status: {
          state: "running",
          profile_id: physicalProfile.id,
          capabilities: { has_physical: true, has_simulation: true },
          last_error: null,
        },
        hub: defaultHub,
      };
    }
    if (method === "runtime.profile.create") {
      expect(args).toEqual({
        name: "Sandbox Bench",
        description: "Pure sim",
        simulation_only: true,
      });
      return {
        connections: [physicalProfile, simulationProfile],
        selected_profile_id: simulationProfile.id,
        config: { ...baseConfig, connection: simulationProfile.connection },
        status: {
          state: "running",
          profile_id: simulationProfile.id,
          capabilities: { has_physical: false, has_simulation: true },
          simulation: {
            state: "stopped",
            active_scene_id: "scene-1",
            running_scene_id: null,
            scene_revision: 1,
            device_count: 0,
            error_message: "",
            last_error: null,
          },
          last_error: null,
        },
        hub: defaultHub,
      };
    }
    if (method === "runtime.connect") {
      return {
        connections: [physicalProfile, simulationProfile],
        selected_profile_id: physicalProfile.id,
        config: { ...baseConfig, connection: physicalProfile.connection },
        status: {
          state: "running",
          profile_id: physicalProfile.id,
          capabilities: { has_physical: true, has_simulation: true },
          last_error: null,
        },
        hub: defaultHub,
      };
    }
    if (method === "runtime.profile.delete") {
      expect(args).toEqual({ profile_id: simulationProfile.id });
      return {
        connections: [physicalProfile],
        selected_profile_id: physicalProfile.id,
        config: { ...baseConfig, connection: physicalProfile.connection },
        status: {
          state: "running",
          profile_id: physicalProfile.id,
          capabilities: { has_physical: true, has_simulation: true },
          last_error: null,
        },
        hub: defaultHub,
      };
    }
    throw new Error(`Unexpected RPC ${method}`);
  });
  try {
    probe = await mountRuntimeSettingsProbe({ queryClient });
    expect(probe.model.hasPhysical).toBe(true);
    expect(probe.model.hasSimulation).toBe(true);
    expect(probe.model.hub).toEqual(defaultHub);

    invalidateSpy.mockClear();
    fixture.refreshDevices.mockClear();
    await act(async () => {
      await probe!.model.createProfile({
        name: "Sandbox Bench",
        description: "Pure sim",
        simulation_only: true,
      });
    });
    expect(probe.model.selectedProfileId).toBe(simulationProfile.id);
    expect(probe.model.hasPhysical).toBe(false);
    expect(probe.model.simulationStatus?.active_scene_id).toBe("scene-1");
    const sceneInvalidations = invalidateSpy.mock.calls.filter(
      ([filters]) =>
        JSON.stringify(filters?.queryKey) ===
        JSON.stringify(scenesRootQueryKey(fixture.identity)),
    );
    const simulationInvalidations = invalidateSpy.mock.calls.filter(
      ([filters]) =>
        JSON.stringify(filters?.queryKey) ===
        JSON.stringify(simulationRootQueryKey(fixture.identity)),
    );
    expect(sceneInvalidations).toHaveLength(1);
    expect(simulationInvalidations).toHaveLength(1);
    expect(fixture.refreshDevices).toHaveBeenCalledTimes(1);

    invalidateSpy.mockClear();
    fixture.refreshDevices.mockClear();
    await act(async () => {
      const outcome = await probe!.model.selectConnection(physicalProfile);
      expect(outcome).toBe("connected");
    });
    expect(probe.model.selectedProfileId).toBe(physicalProfile.id);
    expect(probe.model.hasPhysical).toBe(true);
    const connectSceneInvalidations = invalidateSpy.mock.calls.filter(
      ([filters]) =>
        JSON.stringify(filters?.queryKey) ===
        JSON.stringify(scenesRootQueryKey(fixture.identity)),
    );
    expect(connectSceneInvalidations).toHaveLength(1);
    expect(fixture.refreshDevices).toHaveBeenCalledTimes(1);

    await act(async () => {
      await probe!.model.deleteProfile(simulationProfile.id);
    });
    expect(probe.model.connections).toEqual([physicalProfile]);

    const inspectCallsBefore = fixture.call.mock.calls.filter(
      ([method]) => method === "runtime.inspect",
    ).length;
    await act(async () => {
      await probe!.model.refresh();
    });
    expect(
      fixture.call.mock.calls.filter(([method]) => method === "runtime.inspect")
        .length,
    ).toBe(inspectCallsBefore + 1);
  } finally {
    queryClient.clear();
  }
});

it("returns typed outcomes from selectConnection for cancelled, unreachable, and throwing switches", async () => {
  bindFixture();
  const queryClient = new QueryClient();
  const profileA: SavedLaboratoryConnection = {
    id: "profile-a",
    adopted: false,
    has_physical: true,
    connection: {
      mode: "remote",
      auth: "account",
      endpoint: "http://100.64.0.10:50051",
    },
  };
  const profileB: SavedLaboratoryConnection = {
    id: "profile-b",
    adopted: false,
    has_physical: true,
    connection: {
      mode: "remote",
      auth: "public_key",
      endpoint: "http://100.64.0.11:50051",
    },
  };
  const runningA = {
    connections: [profileA, profileB],
    selected_profile_id: profileA.id,
    config: { ...baseConfig, connection: profileA.connection },
    status: { state: "running", profile_id: profileA.id, last_error: null },
    hub: null,
  };
  fixture.call.mockResolvedValueOnce(runningA);
  try {
    probe = await mountRuntimeSettingsProbe({ queryClient });
    expect(probe.model.selectedProfileId).toBe(profileA.id);
    const stableModel = probe.model;
    await probe.setSurfaceState({ visible: true, active: true });
    expect(probe.model).toBe(stableModel);

    fixture.call.mockRejectedValueOnce(
      Object.assign(new Error("cancelled"), {
        code: "client_module_confirmation_cancelled",
      }),
    );
    await act(async () => {
      const outcome = await probe!.model.selectConnection(profileB);
      expect(outcome).toBe("cancelled");
    });
    expect(probe.model.selectedProfileId).toBe(profileA.id);
    expect(probe.model.actionFailure).toBeUndefined();
    expect(probe.model.actionState("runtime.connect")).toBe("idle");

    fixture.call.mockRejectedValueOnce(new Error("transport reset"));
    await act(async () => {
      const outcome = await probe!.model.selectConnection(profileB);
      expect(outcome).toBe("failed");
    });
    expect(probe.model.selectedProfileId).toBe(profileA.id);
    expect(probe.model.actionState("runtime.connect")).toBe("error");

    fixture.call.mockResolvedValueOnce({
      connections: [profileA, profileB],
      selected_profile_id: profileB.id,
      config: { ...baseConfig, connection: profileB.connection },
      status: {
        state: "unavailable",
        profile_id: profileB.id,
        last_error: {
          kind: "runtime",
          reason: "service_unreachable",
          message: "service_unreachable",
        },
      },
      hub: null,
    });
    await act(async () => {
      const outcome = await probe!.model.selectConnection(profileB);
      expect(outcome).toBe("failed");
    });
    expect(probe.model.selectedProfileId).toBe(profileB.id);
    expect(probe.model.config?.connection).toEqual(profileB.connection);
    expect(probe.model.state).toBe("unavailable");
  } finally {
    queryClient.clear();
  }
});

it("preserves structured PluginFailureError reason on profile mutation status errors without clobbering actionFailure", async () => {
  bindFixture();
  const queryClient = new QueryClient();
  const profile: SavedLaboratoryConnection = {
    id: "profile-existing",
    adopted: false,
    name: "Primary Lab",
    has_physical: true,
    connection: { mode: "local" },
  };
  fixture.call.mockImplementation(async (method: string) => {
    if (method === "runtime.inspect") {
      return {
        connections: [profile],
        selected_profile_id: profile.id,
        config: { ...baseConfig, connection: profile.connection },
        status: {
          state: "running",
          profile_id: profile.id,
          capabilities: { has_physical: true, has_simulation: true },
          last_error: null,
        },
        hub: null,
      };
    }
    if (method === "runtime.profile.create") {
      return {
        connections: [profile],
        selected_profile_id: profile.id,
        config: { ...baseConfig, connection: profile.connection },
        status: {
          state: "unavailable",
          profile_id: profile.id,
          last_error: {
            reason: "permission_denied",
            phase: "authorization",
            details: null,
          },
        },
        hub: null,
      };
    }
    throw new Error(`Unexpected RPC ${method}`);
  });
  try {
    probe = await mountRuntimeSettingsProbe({ queryClient });
    let rejected: unknown;
    await act(async () => {
      try {
        await probe!.model.createProfile({
          name: "Denied Sim",
          simulation_only: true,
        });
      } catch (error) {
        rejected = error;
      }
    });
    expect(rejected).toBeInstanceOf(PluginFailureError);
    expect((rejected as PluginFailureError).failure.reason).toBe(
      "permission_denied",
    );
    expect(probe.model.actionFailure?.failure?.reason).toBe(
      "permission_denied",
    );
    expect(probe.model.actionState("runtime.profile.create")).toBe("error");
  } finally {
    queryClient.clear();
  }
});
