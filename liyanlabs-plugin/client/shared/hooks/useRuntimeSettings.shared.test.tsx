// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ClientModuleAccessContext,
  ClientModuleAccessSnapshot,
  ClientModuleContext,
  ClientModulePreferences,
  ClientModuleRole,
} from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
  sharedScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import { laboratoryCameraViewKey } from "../core/cameraViewPreferences";
import {
  NIL_UUID,
  laboratoryResourceAddress,
  preferenceScopeKey,
  resolveOpenSDLScope,
} from "../core/openSDLScope";
import { laboratoryDashboardId } from "./useLaboratoryDashboard";
import { persistHubOrigin, useHubOriginDraft } from "./useHubConfig";
import { useLaboratoryProfile } from "./useLaboratoryProfile";
import { useRuntimeSettings } from "./useRuntimeSettings";
import {
  mountHookProbe,
  mountRuntimeSettingsProbe,
  type HookProbeHandle,
  type RuntimeSettingsProbeHandle,
} from "./useRuntimeSettings.testHarness";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const INSTALLATION_ID = "11111111-1111-4111-8111-111111111111";
const SHARE_ID = "55555555-5555-4555-8555-555555555555";
const PROFILE_ID = "66666666-6666-4666-8666-666666666666";
const REVISION_ID = "77777777-7777-4777-8777-777777777777";
const NEXT_REVISION_ID = "88888888-8888-4888-8888-888888888888";

const fixture = vi.hoisted(() => ({
  identity: "share:55555555-5555-4555-8555-555555555555/opensdl.web",
  installationId: "11111111-1111-4111-8111-111111111111",
  scopeId: "share:55555555-5555-4555-8555-555555555555",
  access: undefined as ClientModuleAccessContext | undefined,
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

const toolAdapter = createTestToolAdapter((operation, args, options) =>
  fixture.call(operation, args, options),
);
fixture.tools = toolAdapter.tools;
fixture.media = toolAdapter.media;
fixture.preferences = createTestPreferences();

function buildSharedSnapshot(
  role: ClientModuleRole,
  deviceOnline = true,
): ClientModuleAccessSnapshot {
  return {
    mode: "shared",
    role,
    isOwner: false,
    canOperate: role === "operator" || role === "manager",
    canManage: role === "manager",
    teamId: "team-1",
    teamName: "Chem Team",
    shareId: SHARE_ID,
    shareName: "Shared Bench",
    ownerUserId: "owner-1",
    ownerName: "Dr. Lin",
    deviceName: "Lab Mac",
    deviceOnline,
  };
}

function createRedactedInspection(
  writable: boolean,
  hasPhysical = true,
  overrides?: {
    readonly name?: string;
    readonly revision?: string;
  },
) {
  return {
    selected_profile_id: PROFILE_ID,
    status: {
      state: "running",
      instance: "lab-1",
      last_error: null,
      profile_id: PROFILE_ID,
      capabilities: {
        has_physical: hasPhysical,
        has_simulation: true,
      },
      laboratory: {
        name: overrides?.name ?? "Bio Lab",
        description: "Shared bench",
        icon: "flask",
        revision: overrides?.revision ?? REVISION_ID,
        writable,
        members: [
          {
            subject: "owner-1",
            role: "owner",
            online: true,
            username: "Dr. Lin",
          },
        ],
      },
    },
    hub: {
      origin: "https://hub.liyanlabs.com",
      default_origin: "https://hub.liyanlabs.com",
      customized: false,
      writable: false,
    },
  };
}

let runtimeProbe: RuntimeSettingsProbeHandle | undefined;
let hookProbe: HookProbeHandle<unknown> | undefined;

afterEach(async () => {
  await runtimeProbe?.unmount();
  await hookProbe?.unmount();
  runtimeProbe = undefined;
  hookProbe = undefined;
  fixture.call.mockReset();
  vi.useRealTimers();
});

describe("shared mode runtime settings, role guards, and preference scoping", () => {
  it("accepts redacted shared runtime.inspect without config or connections and derives capabilities cleanly", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("viewer"));
    fixture.access = store.context;
    fixture.scopeId = sharedScopeId(SHARE_ID);
    fixture.call.mockResolvedValue(createRedactedInspection(false, true));

    runtimeProbe = await mountRuntimeSettingsProbe();
    expect(runtimeProbe.model.inspected).toBe(true);
    expect(runtimeProbe.model.config).toBeNull();
    expect(runtimeProbe.model.connections).toEqual([]);
    expect(runtimeProbe.model.selectedProfileId).toBe(PROFILE_ID);
    expect(runtimeProbe.model.state).toBe("running");
    expect(runtimeProbe.model.hasPhysical).toBe(true);
    expect(runtimeProbe.model.hasSimulation).toBe(true);
    expect(runtimeProbe.model.laboratory?.name).toBe("Bio Lab");
    expect(runtimeProbe.model.hub).toEqual({
      origin: "https://hub.liyanlabs.com",
      default_origin: "https://hub.liyanlabs.com",
      customized: false,
      writable: false,
    });
  });

  it("pauses runtime.inspect polling while owner device is offline and immediately inspects on online transition and role changes", async () => {
    vi.useFakeTimers();
    const store = new ClientModuleAccessStore(
      buildSharedSnapshot("viewer", false),
    );
    fixture.access = store.context;
    fixture.scopeId = sharedScopeId(SHARE_ID);
    fixture.call.mockImplementation(async () =>
      createRedactedInspection(store.getSnapshot().canManage),
    );

    runtimeProbe = await mountRuntimeSettingsProbe();
    await vi.advanceTimersByTimeAsync(9000);
    expect(fixture.call).not.toHaveBeenCalled();
    expect(runtimeProbe.model.inspected).toBe(false);

    await act(async () => {
      store.update(buildSharedSnapshot("viewer", true));
      await Promise.resolve();
    });
    expect(fixture.call).toHaveBeenCalledTimes(1);
    expect(runtimeProbe.model.state).toBe("running");
    expect(runtimeProbe.model.laboratory?.writable).toBe(false);

    await act(async () => {
      store.update(buildSharedSnapshot("manager", true));
      await Promise.resolve();
    });
    expect(fixture.call).toHaveBeenCalledTimes(2);
    expect(runtimeProbe.model.laboratory?.writable).toBe(true);
  });

  it("blocks owner-only runtime and hub mutations in shared mode even for managers, while allowing manager profile updates and reverting drafts on live demotion", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("manager"));
    fixture.access = store.context;
    fixture.scopeId = sharedScopeId(SHARE_ID);
    fixture.call.mockImplementation(async (operation: string, args: object) => {
      if (operation === "runtime.inspect") {
        return createRedactedInspection(store.getSnapshot().canManage);
      }
      if (operation === "laboratory.profile.update") {
        const payload = args as {
          name: string;
          description: string;
          revision: string;
        };
        return {
          name: payload.name,
          description: payload.description,
          icon: "flask",
          revision: "88888888-8888-4888-8888-888888888888",
          writable: true,
          members: [],
        };
      }
      throw new Error(`unexpected operation: ${operation}`);
    });

    const combined = await mountHookProbe(() => {
      const runtime = useRuntimeSettings();
      const profile = useLaboratoryProfile(runtime);
      const hubDraft = useHubOriginDraft(runtime.hub, runtime.updateHubOrigin);
      return { runtime, profile, hubDraft };
    });
    hookProbe = combined;

    expect(combined.current.profile.editable).toBe(true);
    expect(combined.current.hubDraft.writable).toBe(false);

    await act(async () => {
      expect(await combined.current.runtime.act("runtime.stop")).toBe(false);
      expect(await combined.current.runtime.act("runtime.connect", {})).toBe(
        false,
      );
      expect(
        await combined.current.runtime.updateHubOrigin(
          "https://custom.hub.example",
        ),
      ).toBeNull();
    });
    await expect(
      combined.current.runtime.createProfile({
        name: "Unauthorized",
        simulation_only: true,
      }),
    ).rejects.toThrow();
    await expect(
      combined.current.runtime.deleteProfile(PROFILE_ID),
    ).rejects.toThrow();
    await expect(
      persistHubOrigin(
        { ...toolAdapter, access: store.context },
        undefined,
        "https://custom.hub.example",
      ),
    ).rejects.toThrow();

    expect(fixture.call.mock.calls.map(([method]) => method)).toEqual([
      "runtime.inspect",
    ]);

    await act(async () => {
      combined.current.profile.edit("name", "Updated Bio Lab");
    });
    expect(combined.current.profile.name).toBe("Updated Bio Lab");
    expect(combined.current.profile.canSave).toBe(true);

    await act(async () => {
      store.update(buildSharedSnapshot("operator"));
      await Promise.resolve();
    });
    expect(combined.current.profile.editable).toBe(false);
    expect(combined.current.profile.name).toBe("Bio Lab");
    expect(combined.current.profile.canSave).toBe(false);

    await act(async () => {
      store.update(buildSharedSnapshot("manager"));
      await Promise.resolve();
    });
    await act(async () => {
      combined.current.profile.edit("name", "Confirmed Bio Lab");
    });
    await act(async () => {
      await combined.current.profile.save();
    });
    expect(
      fixture.call.mock.calls.filter(
        ([method]) => method === "laboratory.profile.update",
      ),
    ).toHaveLength(1);
    expect(combined.current.runtime.laboratory?.name).toBe("Confirmed Bio Lab");
  });

  it("isolates preference, camera view, dashboard, and laboratory resource keys between personal and shared scopes", () => {
    const personalAccess = createPersonalClientModuleAccess();
    const sharedAccess = new ClientModuleAccessStore(
      buildSharedSnapshot("viewer"),
    ).context;
    const personalScope = resolveOpenSDLScope({
      installationId: INSTALLATION_ID,
      scopeId: personalScopeId(INSTALLATION_ID),
      access: personalAccess,
    });
    const sharedScope = resolveOpenSDLScope({
      installationId: INSTALLATION_ID,
      scopeId: sharedScopeId(SHARE_ID),
      access: sharedAccess,
    });
    const personalKey = preferenceScopeKey(personalScope);
    const sharedKey = preferenceScopeKey(sharedScope);
    expect(personalKey).toBe(INSTALLATION_ID);
    expect(sharedKey).toBe(`share:${SHARE_ID}`);
    expect(laboratoryCameraViewKey(personalKey)).not.toBe(
      laboratoryCameraViewKey(sharedKey),
    );
    expect(
      laboratoryDashboardId(personalKey, null, undefined, undefined, PROFILE_ID),
    ).not.toBe(
      laboratoryDashboardId(sharedKey, null, undefined, undefined, PROFILE_ID),
    );
    expect(
      laboratoryDashboardId(sharedKey, null, undefined, undefined, PROFILE_ID),
    ).toContain(PROFILE_ID);
    expect(laboratoryResourceAddress(personalScope)).toBe(
      "liyanlabs-resource://opensdl/laboratory",
    );
    expect(laboratoryResourceAddress(sharedScope)).toBe(
      `liyanlabs-resource://opensdl/share:${SHARE_ID}/laboratory`,
    );
  });

  it("aborts in-flight runtime.inspect, resets stale state on sharedOffline transitions, skips offline refresh, and stays connecting until fresh inspect resolves", async () => {
    vi.useFakeTimers();
    const store = new ClientModuleAccessStore(
      buildSharedSnapshot("viewer", true),
    );
    fixture.access = store.context;
    fixture.scopeId = sharedScopeId(SHARE_ID);

    let inspectCount = 0;
    let inFlightSignal: AbortSignal | undefined;
    let resolveInFlightInspect:
      | ((value: ReturnType<typeof createRedactedInspection>) => void)
      | undefined;
    let resolveFreshInspect:
      | ((value: ReturnType<typeof createRedactedInspection>) => void)
      | undefined;

    fixture.call.mockImplementation(
      async (
        operation: string,
        _args: object,
        options?: { signal?: AbortSignal },
      ) => {
        if (operation !== "runtime.inspect") {
          throw new Error(`unexpected operation: ${operation}`);
        }
        inspectCount += 1;
        if (inspectCount === 1) {
          return createRedactedInspection(false, true);
        }
        if (inspectCount === 2) {
          inFlightSignal = options?.signal;
          return await new Promise((resolve) => {
            resolveInFlightInspect = resolve;
          });
        }
        return await new Promise((resolve) => {
          resolveFreshInspect = resolve;
        });
      },
    );

    runtimeProbe = await mountRuntimeSettingsProbe();
    expect(runtimeProbe.model.state).toBe("running");
    expect(runtimeProbe.model.inspected).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(inspectCount).toBe(2);
    expect(inFlightSignal).toBeDefined();
    expect(inFlightSignal?.aborted).toBe(false);

    await act(async () => {
      store.update(buildSharedSnapshot("viewer", false));
      await Promise.resolve();
    });
    expect(inFlightSignal?.aborted).toBe(true);
    expect(runtimeProbe.model.state).toBe("");
    expect(runtimeProbe.model.inspected).toBe(false);
    expect(runtimeProbe.model.laboratory).toBeUndefined();

    await act(async () => {
      resolveInFlightInspect?.(createRedactedInspection(false, true));
      await Promise.resolve();
    });
    expect(runtimeProbe.model.state).toBe("");
    expect(runtimeProbe.model.inspected).toBe(false);

    const offlineInspectCount = fixture.call.mock.calls.length;
    await act(async () => {
      await runtimeProbe!.model.refresh();
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(fixture.call).toHaveBeenCalledTimes(offlineInspectCount);
    expect(runtimeProbe.model.state).toBe("");
    expect(runtimeProbe.model.inspected).toBe(false);

    await act(async () => {
      store.update(buildSharedSnapshot("viewer", true));
      await Promise.resolve();
    });
    expect(fixture.call).toHaveBeenCalledTimes(offlineInspectCount + 1);
    expect(resolveFreshInspect).toBeDefined();
    expect(runtimeProbe.model.state).toBe("");
    expect(runtimeProbe.model.inspected).toBe(false);

    await act(async () => {
      resolveFreshInspect?.(createRedactedInspection(false, true));
      await Promise.resolve();
    });
    expect(runtimeProbe.model.state).toBe("running");
    expect(runtimeProbe.model.inspected).toBe(true);
    expect(runtimeProbe.model.laboratory?.name).toBe("Bio Lab");
  });

  it("clears dirty profile drafts without surfacing conflicts on manager-to-operator demotion and loads fresh server state on re-promotion", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("manager"));
    fixture.access = store.context;
    fixture.scopeId = sharedScopeId(SHARE_ID);

    let serverName = "Bio Lab";
    let serverRevision = REVISION_ID;
    fixture.call.mockImplementation(async (operation: string) => {
      if (operation === "runtime.inspect") {
        return createRedactedInspection(store.getSnapshot().canManage, true, {
          name: serverName,
          revision: serverRevision,
        });
      }
      throw new Error(`unexpected operation: ${operation}`);
    });

    const combined = await mountHookProbe(() => {
      const runtime = useRuntimeSettings();
      const profile = useLaboratoryProfile(runtime);
      return { runtime, profile };
    });
    hookProbe = combined;

    expect(combined.current.profile.editable).toBe(true);
    expect(combined.current.profile.name).toBe("Bio Lab");

    await act(() => {
      combined.current.profile.edit("name", "Changed");
    });
    expect(combined.current.profile.name).toBe("Changed");
    expect(combined.current.profile.canSave).toBe(true);

    serverName = "Updated On Server";
    serverRevision = NEXT_REVISION_ID;
    await act(async () => {
      store.update(buildSharedSnapshot("operator"));
      await Promise.resolve();
    });
    expect(combined.current.profile.editable).toBe(false);
    expect(combined.current.profile.profileError).toBeUndefined();
    expect(combined.current.profile.reload).toBeUndefined();
    expect(combined.current.profile.name).toBe("Updated On Server");

    await act(async () => {
      store.update(buildSharedSnapshot("manager"));
      await Promise.resolve();
    });
    expect(combined.current.profile.editable).toBe(true);
    expect(combined.current.profile.name).toBe("Updated On Server");
    expect(combined.current.profile.profileError).toBeUndefined();
    expect(combined.current.profile.canSave).toBe(false);
  });

  it("rejects invalid, empty, nil, and uppercase shared UUIDs in OpenSDLScope and laboratoryResourceAddress", () => {
    const invalidShareIds = [
      "",
      "not-a-uuid",
      NIL_UUID,
      "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE",
      "55555555-5555-4555-8555-55555555555A",
    ];
    for (const invalidShareId of invalidShareIds) {
      const directScope = {
        mode: "shared" as const,
        shareId: invalidShareId,
      };
      expect(laboratoryResourceAddress(directScope)).toBeNull();
      expect(preferenceScopeKey(directScope)).toBe("share:invalid");

      const resolvedScope = resolveOpenSDLScope({
        installationId: INSTALLATION_ID,
        scopeId: sharedScopeId(invalidShareId),
        access: {
          ...buildSharedSnapshot("viewer"),
          shareId: invalidShareId,
        },
      });
      expect(laboratoryResourceAddress(resolvedScope)).toBeNull();
      expect(preferenceScopeKey(resolvedScope)).toBe("share:invalid");
    }

    const missingAccessScope = resolveOpenSDLScope({
      installationId: INSTALLATION_ID,
    });
    expect(missingAccessScope).toEqual({ mode: "shared", shareId: "" });
    expect(laboratoryResourceAddress(missingAccessScope)).toBeNull();
    expect(preferenceScopeKey(missingAccessScope)).toBe("share:invalid");

    const validLowercaseUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const validSharedScope = resolveOpenSDLScope({
      installationId: INSTALLATION_ID,
      scopeId: sharedScopeId(validLowercaseUuid),
      access: {
        ...buildSharedSnapshot("viewer"),
        shareId: validLowercaseUuid,
      },
    });
    expect(laboratoryResourceAddress(validSharedScope)).toBe(
      `liyanlabs-resource://opensdl/share:${validLowercaseUuid}/laboratory`,
    );
    expect(preferenceScopeKey(validSharedScope)).toBe(
      `share:${validLowercaseUuid}`,
    );
  });
});
