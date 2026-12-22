import { afterEach, expect, it, vi } from "vitest";
import { PluginFailureError } from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  createTestClientModuleHarness,
  createTestToolAdapter,
  sharedScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import {
  deviceAddress,
  registerResources,
  type OpenSDLContext,
} from "../runtime";
import { callOpenSDLTool } from "./opensdlClient";
import { laboratoryAuthority } from "./laboratoryAuthority";

const SHARE_ID = "55555555-5555-4555-8555-555555555555";
const PROFILE_ID = "66666666-6666-4666-8666-666666666666";

afterEach(() => {
  vi.useRealTimers();
});

function createSharedFixture() {
  const accessStore = new ClientModuleAccessStore({
    mode: "shared",
    role: "viewer",
    isOwner: false,
    canOperate: false,
    canManage: false,
    shareId: SHARE_ID,
    shareName: "Shared Bench",
    ownerUserId: "owner-1",
    ownerName: "Dr. Lin",
    deviceName: "Lab Mac",
    deviceOnline: true,
  });
  const call = vi.fn(
    async (
      _operation: string,
      _args: object,
      _options: unknown,
    ): Promise<unknown> => ({
      devices: [],
      profile_id: PROFILE_ID,
    }),
  );
  const harness = createTestClientModuleHarness({
    identity: `share:${SHARE_ID}/opensdl.web`,
    scopeId: sharedScopeId(SHARE_ID),
    installationId: "11111111-1111-4111-8111-111111111111",
    access: accessStore.context,
  });
  const context: OpenSDLContext = {
    ...harness.context,
    ...createTestToolAdapter((operation, args, options) =>
      call(operation, args, options),
    ),
  };
  registerResources(context);
  return { owner: harness.owner, context, call, accessStore };
}

it("recovers shared laboratory authority from redacted running runtime.inspect without config or connections", async () => {
  vi.useFakeTimers();
  const fixture = createSharedFixture();
  const authority = laboratoryAuthority(fixture.context);
  const source = fixture.context.resources.source(deviceAddress);
  const unsubscribe = source.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    const denial = new PluginFailureError(
      { reason: "permission_denied", phase: "authorization", details: null },
      { status: 403 },
    );
    fixture.call.mockRejectedValueOnce(denial);
    await expect(
      callOpenSDLTool(authority.context, "devices.list", {}),
    ).rejects.toBe(denial);
    expect(authority.getSnapshot()).toBe(true);

    fixture.call.mockResolvedValueOnce({
      selected_profile_id: PROFILE_ID,
      status: {
        state: "running",
        last_error: null,
        profile_id: PROFILE_ID,
        capabilities: { has_physical: true, has_simulation: true },
      },
      hub: {
        origin: "https://hub.liyanlabs.com",
        default_origin: "https://hub.liyanlabs.com",
        customized: false,
        writable: false,
      },
    });
    await callOpenSDLTool(authority.context, "runtime.inspect", {});
    expect(authority.getSnapshot()).toBe(true);

    fixture.call.mockResolvedValueOnce({ devices: [], profile_id: PROFILE_ID });
    await vi.advanceTimersByTimeAsync(5000);
    expect(authority.getSnapshot()).toBe(false);
  } finally {
    unsubscribe();
    await fixture.owner.dispose();
  }
});

it("accepts redacted running shared runtime.inspect even when last_error is omitted", async () => {
  vi.useFakeTimers();
  const fixture = createSharedFixture();
  const authority = laboratoryAuthority(fixture.context);
  const source = fixture.context.resources.source(deviceAddress);
  const unsubscribe = source.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    fixture.call.mockRejectedValueOnce(
      Object.assign(new Error("denied"), { status: 403 }),
    );
    await expect(
      callOpenSDLTool(authority.context, "devices.list", {}),
    ).rejects.toMatchObject({ status: 403 });
    expect(authority.getSnapshot()).toBe(true);

    fixture.call.mockResolvedValueOnce({
      selected_profile_id: PROFILE_ID,
      status: {
        state: "running",
        profile_id: PROFILE_ID,
      },
    });
    await callOpenSDLTool(authority.context, "runtime.inspect", {});
    fixture.call.mockResolvedValueOnce({ devices: [], profile_id: PROFILE_ID });
    await vi.advanceTimersByTimeAsync(5000);
    expect(authority.getSnapshot()).toBe(false);
  } finally {
    unsubscribe();
    await fixture.owner.dispose();
  }
});

it("keeps shared laboratory authority denied when redacted runtime.inspect reports stopped, error, or mismatched profile", async () => {
  vi.useFakeTimers();
  const fixture = createSharedFixture();
  const authority = laboratoryAuthority(fixture.context);
  const source = fixture.context.resources.source(deviceAddress);
  const unsubscribe = source.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    fixture.call.mockRejectedValueOnce(
      Object.assign(new Error("denied"), { status: 403 }),
    );
    await expect(
      callOpenSDLTool(authority.context, "devices.list", {}),
    ).rejects.toMatchObject({ status: 403 });
    expect(authority.getSnapshot()).toBe(true);

    for (const badInspection of [
      {
        selected_profile_id: PROFILE_ID,
        status: { state: "stopped", last_error: null, profile_id: PROFILE_ID },
      },
      {
        selected_profile_id: PROFILE_ID,
        status: {
          state: "running",
          last_error: { reason: "service_unreachable", phase: "transport" },
          profile_id: PROFILE_ID,
        },
      },
      {
        selected_profile_id: PROFILE_ID,
        status: {
          state: "running",
          last_error: null,
          profile_id: "77777777-7777-4777-8777-777777777777",
        },
      },
    ]) {
      fixture.call.mockResolvedValueOnce(badInspection);
      await callOpenSDLTool(authority.context, "runtime.inspect", {});
      fixture.call.mockResolvedValueOnce({
        devices: [],
        profile_id: PROFILE_ID,
      });
      await vi.advanceTimersByTimeAsync(5000);
      expect(authority.getSnapshot()).toBe(true);
    }
  } finally {
    unsubscribe();
    await fixture.owner.dispose();
  }
});
