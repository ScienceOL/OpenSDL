import { afterEach, expect, it, vi } from "vitest";
import { PluginFailureError } from "@liyanlabs/plugin-sdk";
import {
  createTestClientModuleHarness,
  createTestToolAdapter,
} from "../__fixtures__/clientModuleContextFixture";
import {
  deviceAddress,
  registerResources,
  type OpenSDLContext,
} from "../runtime";
import { callOpenSDLMediaOffer } from "./opensdlClient";
import { laboratoryAuthority } from "./laboratoryAuthority";

afterEach(() => {
  vi.useRealTimers();
});

function createMediaAuthorityFixture() {
  const call = vi.fn(
    async (
      _operation: string,
      _args: object,
      _options: unknown,
    ): Promise<unknown> => ({ devices: [] }),
  );
  const harness = createTestClientModuleHarness({
    installationId: "11111111-1111-4111-8111-111111111111",
  });
  const context: OpenSDLContext = {
    ...harness.context,
    ...createTestToolAdapter((operation, args, options) =>
      call(operation, args, options),
    ),
  };
  registerResources(context);
  return { owner: harness.owner, context, call };
}

it("keeps laboratory authority intact when camera media.offer fails with HTTP 403 or permission_denied", async () => {
  vi.useFakeTimers();
  const fixture = createMediaAuthorityFixture();
  const authority = laboratoryAuthority(fixture.context);
  const source = fixture.context.resources.source(deviceAddress);
  const unsubscribe = source.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(source.getSnapshot().status).toBe("live");
    expect(authority.getSnapshot()).toBe(false);

    const forbidden = Object.assign(new Error("forbidden"), { status: 403 });
    fixture.call.mockRejectedValueOnce(forbidden);
    await expect(
      callOpenSDLMediaOffer(authority.context, "cam-1", "v=0-offer"),
    ).rejects.toBe(forbidden);
    expect(authority.getSnapshot()).toBe(false);
    expect(source.getSnapshot().status).toBe("live");

    const permissionDenied = new PluginFailureError(
      { reason: "permission_denied", phase: "authorization", details: null },
      { status: 403 },
    );
    fixture.call.mockRejectedValueOnce(permissionDenied);
    await expect(
      callOpenSDLMediaOffer(authority.context, "cam-1", "v=0-offer"),
    ).rejects.toBe(permissionDenied);
    expect(authority.getSnapshot()).toBe(false);

    const unavailable = Object.assign(new Error("camera offline"), {
      status: 503,
    });
    fixture.call.mockRejectedValueOnce(unavailable);
    await expect(
      callOpenSDLMediaOffer(authority.context, "cam-1", "v=0-offer"),
    ).rejects.toBe(unavailable);
    expect(authority.getSnapshot()).toBe(false);

    const installationGone = Object.assign(new Error("gone"), { status: 410 });
    fixture.call.mockRejectedValueOnce(installationGone);
    await expect(
      callOpenSDLMediaOffer(authority.context, "cam-1", "v=0-offer"),
    ).rejects.toBe(installationGone);
    expect(authority.getSnapshot()).toBe(true);
  } finally {
    unsubscribe();
    await fixture.owner.dispose();
  }
});

it("revokes laboratory authority when camera media.offer reports an installation-phase failure", async () => {
  const fixture = createMediaAuthorityFixture();
  const authority = laboratoryAuthority(fixture.context);
  try {
    const missing = new PluginFailureError(
      { reason: "runtime_missing", phase: "installation", details: null },
      { status: 503 },
    );
    fixture.call.mockRejectedValueOnce(missing);
    await expect(
      callOpenSDLMediaOffer(authority.context, "cam-1", "v=0-offer"),
    ).rejects.toBe(missing);
    expect(authority.getSnapshot()).toBe(true);
  } finally {
    await fixture.owner.dispose();
  }
});
