// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { CapsuleExtensionProps } from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  createTestClientModuleHarness,
  sharedScopeId,
} from "../shared/__fixtures__/clientModuleContextFixture";
import { useSurfaceVisible } from "../shared/core/viewActive";
import { workflowAddress } from "../shared/workflow/resources";

const webFixture = vi.hoisted(() => ({
  laboratoryRenders: 0,
  latestLaboratoryVisible: false,
  bootstrapHubOrigin: vi.fn(),
}));

vi.mock("@liyanlabs/plugin-ui", () => ({
  getLocale: () => "en",
  useTranslation: () => ({ i18n: { resolvedLanguage: "en" } }),
}));

vi.mock("../shared/hooks/useHubConfig", () => ({
  bootstrapHubOrigin: webFixture.bootstrapHubOrigin,
}));

vi.mock("./assets", () => ({
  configureAssets: vi.fn(),
}));

vi.mock("./deviceModelThumbnails", () => ({
  bindDeviceModelThumbnailLifetime: vi.fn(),
}));

vi.mock("./laboratoryPosterRenderer", () => ({
  bindLaboratoryPosterLifetime: vi.fn(),
}));

vi.mock("./LaboratoryView", () => ({
  LaboratoryView: () => {
    webFixture.laboratoryRenders += 1;
    webFixture.latestLaboratoryVisible = useSurfaceVisible();
    return null;
  },
}));

vi.mock("./RuntimeSettings", () => ({
  RuntimeSettings: () => null,
}));

vi.mock("./workflow/WorkflowTab", () => ({
  WorkflowTab: () => null,
}));

import { apply } from "./index";

afterEach(() => {
  webFixture.laboratoryRenders = 0;
  webFixture.latestLaboratoryVisible = false;
  webFixture.bootstrapHubOrigin.mockReset();
});

it("does not re-render LaboratoryView inside web OpenSDLCapsuleBody on active-only focus flips while visible", async () => {
  const { owner, registeredTabs, context } = createTestClientModuleHarness({
    identity: "web-index-focus-test",
    installationId: "install-web-index-focus",
  });

  await apply(context);
  const LaboratoryBody = registeredTabs.get("laboratory");
  expect(LaboratoryBody).toBeDefined();
  if (!LaboratoryBody) {
    throw new Error("Laboratory tab not registered");
  }

  const root = createRoot(document.createElement("div"));
  const baseProps: CapsuleExtensionProps = {
    address: "liyanlabs-resource://opensdl/laboratory",
    active: true,
    visible: true,
    sessionId: null,
    projectId: null,
  };

  try {
    await act(() => {
      root.render(<LaboratoryBody {...baseProps} />);
    });
    expect(webFixture.laboratoryRenders).toBe(1);
    expect(webFixture.latestLaboratoryVisible).toBe(true);

    await act(() => {
      root.render(<LaboratoryBody {...baseProps} active={false} />);
    });
    expect(webFixture.laboratoryRenders).toBe(1);
    expect(webFixture.latestLaboratoryVisible).toBe(true);

    await act(() => {
      root.render(
        <LaboratoryBody {...baseProps} visible={false} active={false} />,
      );
    });
    expect(webFixture.laboratoryRenders).toBe(2);
    expect(webFixture.latestLaboratoryVisible).toBe(false);
  } finally {
    await act(() => {
      root.unmount();
    });
    await owner.dispose();
  }
});

it("registers only laboratory as a workspace tab while keeping workflow as a programmatic dock resource handler", async () => {
  const installationId = "0ad7b8c7-a027-41e5-b4aa-e7220a4b59a5";
  const { owner, capsules, registeredSettings, context } =
    createTestClientModuleHarness({
    installationId,
    registerInCapsules: true,
  });

  try {
    await apply(context);
    expect(registeredSettings).toHaveLength(1);
    const workspaceTabs = capsules
      .entries()
      .filter((entry) => entry.definition.workspaceAddress !== undefined);
    expect(workspaceTabs.map((entry) => entry.definition.id)).toEqual([
      "laboratory",
    ]);
    expect(capsules.get("simulation")).toBeUndefined();
    const workflowEntry = capsules.get("workflow");
    expect(workflowEntry).toBeDefined();
    expect(workflowEntry?.definition.workspaceAddress).toBeUndefined();
    expect(workflowEntry?.definition.initialAddress).toBeUndefined();
    expect(workflowEntry?.definition.autoOpenOnTools).toEqual([
      "save_experiment_workflow",
    ]);
    expect(
      workflowEntry?.definition.canOpen?.(
        workflowAddress({ mode: "personal", installationId }),
      ),
    ).toBe(true);
  } finally {
    await owner.dispose();
  }
});

it("skips settings registration and binds share-scoped laboratory and workflow URIs in shared mode", async () => {
  const installationId = "0ad7b8c7-a027-41e5-b4aa-e7220a4b59a5";
  const shareId = "55555555-5555-4555-8555-555555555555";
  const draftId = "66666666-6666-4666-8666-666666666666";
  const accessStore = new ClientModuleAccessStore({
    mode: "shared",
    role: "operator",
    isOwner: false,
    canOperate: true,
    canManage: false,
    shareId,
    shareName: "Shared Bench",
    ownerUserId: "owner-1",
    ownerName: "Dr. Lin",
    deviceName: "Lab Mac",
    deviceOnline: true,
  });
  const { owner, capsules, registeredSettings, context } =
    createTestClientModuleHarness({
      installationId,
      identity: `share:${shareId}/opensdl.web`,
      scopeId: sharedScopeId(shareId),
      access: accessStore.context,
      registerInCapsules: true,
    });

  try {
    await apply(context);
    expect(registeredSettings).toHaveLength(0);
    const expectedLabAddress = `liyanlabs-resource://opensdl/share:${shareId}/laboratory`;
    const laboratoryEntry = capsules.get("laboratory");
    expect(laboratoryEntry?.definition.initialAddress).toBe(expectedLabAddress);
    expect(laboratoryEntry?.definition.workspaceAddress).toBe(
      expectedLabAddress,
    );
    expect(laboratoryEntry?.definition.canOpen?.(expectedLabAddress)).toBe(
      true,
    );
    expect(
      laboratoryEntry?.definition.canOpen?.(
        "liyanlabs-resource://opensdl/laboratory",
      ),
    ).toBe(false);

    const workflowEntry = capsules.get("workflow");
    const expectedHome = `liyanlabs-resource://opensdl/share:${shareId}/workflows`;
    const expectedDraft = `liyanlabs-resource://opensdl/share:${shareId}/workflows/${draftId}`;
    expect(workflowEntry).toBeDefined();
    expect(workflowEntry?.definition.canOpen?.(expectedHome)).toBe(true);
    expect(workflowEntry?.definition.canOpen?.(expectedDraft)).toBe(true);
    expect(
      workflowEntry?.definition.canOpen?.(
        workflowAddress({ mode: "personal", installationId }, draftId),
      ),
    ).toBe(false);
    expect(
      workflowEntry?.definition.canOpen?.(
        `liyanlabs-resource://opensdl/share:77777777-7777-4777-8777-777777777777/workflows/${draftId}`,
      ),
    ).toBe(false);
  } finally {
    await owner.dispose();
  }
});

it("omits workflow registration when installationId is not a valid UUID", async () => {
  const { owner, capsules, context } = createTestClientModuleHarness({
    installationId: "install-invalid-id",
    registerInCapsules: true,
  });
  try {
    await apply(context);
    expect(capsules.get("workflow")).toBeUndefined();
    expect(capsules.get("simulation")).toBeUndefined();
    expect(
      capsules
        .entries()
        .filter((entry) => entry.definition.workspaceAddress !== undefined)
        .map((entry) => entry.definition.id),
    ).toEqual(["laboratory"]);
  } finally {
    await owner.dispose();
  }
});

it("skips bootstrapHubOrigin in shared mode while the owner device is offline", async () => {
  const installationId = "0ad7b8c7-a027-41e5-b4aa-e7220a4b59a5";
  const shareId = "55555555-5555-4555-8555-555555555555";
  const accessStore = new ClientModuleAccessStore({
    mode: "shared",
    role: "viewer",
    isOwner: false,
    canOperate: false,
    canManage: false,
    shareId,
    deviceOnline: false,
  });
  const { owner, capsules, context } = createTestClientModuleHarness({
    installationId,
    identity: `share:${shareId}/opensdl.web`,
    scopeId: sharedScopeId(shareId),
    access: accessStore.context,
    registerInCapsules: true,
  });

  try {
    await apply(context);
    expect(webFixture.bootstrapHubOrigin).not.toHaveBeenCalled();
    expect(capsules.get("laboratory")).toBeDefined();
    expect(capsules.get("workflow")).toBeDefined();
  } finally {
    await owner.dispose();
  }
});

it("fails closed and registers no laboratory or workflow tabs for invalid shared UUIDs", async () => {
  const installationId = "0ad7b8c7-a027-41e5-b4aa-e7220a4b59a5";
  for (const invalidShareId of [
    "",
    "not-a-uuid",
    "00000000-0000-0000-0000-000000000000",
    "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
  ]) {
    webFixture.bootstrapHubOrigin.mockReset();
    const accessStore = new ClientModuleAccessStore({
      mode: "shared",
      role: "viewer",
      isOwner: false,
      canOperate: false,
      canManage: false,
      shareId: invalidShareId,
      deviceOnline: true,
    });
    const { owner, capsules, registeredSettings, context } =
      createTestClientModuleHarness({
        installationId,
        identity: `share:${invalidShareId}/opensdl.web`,
        scopeId: `share:${invalidShareId}`,
        access: accessStore.context,
        registerInCapsules: true,
      });
    try {
      await apply(context);
      expect(registeredSettings).toHaveLength(0);
      expect(capsules.get("laboratory")).toBeUndefined();
      expect(capsules.get("workflow")).toBeUndefined();
      expect(webFixture.bootstrapHubOrigin).not.toHaveBeenCalled();
    } finally {
      await owner.dispose();
    }
  }
});
