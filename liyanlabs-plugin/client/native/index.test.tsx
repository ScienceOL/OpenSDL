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
import { useSurfaceActive, useSurfaceVisible } from "../shared/core/viewActive";
import { workflowAddress } from "../shared/workflow/resources";

const nativeFixture = vi.hoisted(() => ({
  appState: "active" as "active" | "background" | "inactive",
  listeners: new Set<(state: "active" | "background" | "inactive") => void>(),
  latestSurface: { visible: false, active: false },
  laboratoryRenders: 0,
  bootstrapHubOrigin: vi.fn(),
}));

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return nativeFixture.appState;
    },
    addEventListener: (
      _event: string,
      listener: (state: "active" | "background" | "inactive") => void,
    ) => {
      nativeFixture.listeners.add(listener);
      return {
        remove: () => {
          nativeFixture.listeners.delete(listener);
        },
      };
    },
  },
}));

vi.mock("@liyanlabs/plugin-ui", () => ({
  getLocale: () => "en",
  useTranslation: () => ({ i18n: { resolvedLanguage: "en" } }),
}));

vi.mock("../shared/hooks/useHubConfig", () => ({
  bootstrapHubOrigin: nativeFixture.bootstrapHubOrigin,
}));

vi.mock("./LaboratoryHeader", () => ({
  laboratoryIcon: "data:image/png;base64,AA==",
}));

function ActiveSurfaceObserver() {
  nativeFixture.latestSurface.active = useSurfaceActive();
  return null;
}

vi.mock("./LaboratoryView", () => ({
  LaboratoryView: () => {
    nativeFixture.laboratoryRenders += 1;
    nativeFixture.latestSurface.visible = useSurfaceVisible();
    return <ActiveSurfaceObserver />;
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
  nativeFixture.appState = "active";
  nativeFixture.listeners.clear();
  nativeFixture.latestSurface = { visible: false, active: false };
  nativeFixture.laboratoryRenders = 0;
  nativeFixture.bootstrapHubOrigin.mockReset();
});

it("propagates Capsule visible/active split-pane state and pauses both when React Native AppState leaves foreground", async () => {
  const { owner, registeredTabs, context } = createTestClientModuleHarness({
    identity: "native-index-test",
    installationId: "install-native-index",
    fileMediaType: "application/octet-stream",
  });

  apply(context);
  const LaboratoryBody = registeredTabs.get("laboratory");
  expect(LaboratoryBody).toBeDefined();
  if (!LaboratoryBody) {
    throw new Error("Laboratory tab not registered");
  }

  const root = createRoot(document.createElement("div"));
  const baseProps: CapsuleExtensionProps = {
    address: "liyanlabs-resource://opensdl/laboratory",
    active: false,
    visible: true,
    sessionId: null,
    projectId: null,
  };

  try {
    await act(() => {
      root.render(<LaboratoryBody {...baseProps} />);
    });
    expect(nativeFixture.latestSurface).toEqual({
      visible: true,
      active: false,
    });
    expect(nativeFixture.listeners.size).toBe(1);

    await act(() => {
      root.render(
        <LaboratoryBody {...baseProps} visible={true} active={true} />,
      );
    });
    expect(nativeFixture.latestSurface).toEqual({
      visible: true,
      active: true,
    });

    await act(() => {
      nativeFixture.appState = "background";
      for (const listener of nativeFixture.listeners) {
        listener("background");
      }
    });
    expect(nativeFixture.latestSurface).toEqual({
      visible: false,
      active: false,
    });

    await act(() => {
      nativeFixture.appState = "active";
      for (const listener of nativeFixture.listeners) {
        listener("active");
      }
    });
    expect(nativeFixture.latestSurface).toEqual({
      visible: true,
      active: true,
    });
  } finally {
    await act(() => {
      root.unmount();
    });
    expect(nativeFixture.listeners.size).toBe(0);
    await owner.dispose();
  }
});

it("does not re-render a visible LaboratoryCapsuleBody view on active-only focus changes", async () => {
  const { owner, registeredTabs, context } = createTestClientModuleHarness({
    identity: "native-index-focus-test",
    installationId: "install-native-index-focus",
    fileMediaType: "application/octet-stream",
  });

  apply(context);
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
    expect(nativeFixture.laboratoryRenders).toBe(1);
    expect(nativeFixture.latestSurface).toEqual({
      visible: true,
      active: true,
    });

    await act(() => {
      root.render(<LaboratoryBody {...baseProps} active={false} />);
    });
    expect(nativeFixture.laboratoryRenders).toBe(1);
    expect(nativeFixture.latestSurface).toEqual({
      visible: true,
      active: false,
    });

    await act(() => {
      root.render(
        <LaboratoryBody {...baseProps} visible={false} active={false} />,
      );
    });
    expect(nativeFixture.laboratoryRenders).toBe(2);
    expect(nativeFixture.latestSurface).toEqual({
      visible: false,
      active: false,
    });
  } finally {
    await act(() => {
      root.unmount();
    });
    await owner.dispose();
  }
});

it("registers only laboratory in workspace entries while keeping workflow programmatic for UUID installations", async () => {
  const installationId = "0ad7b8c7-a027-41e5-b4aa-e7220a4b59a5";
  const { owner, capsules, registeredSettings, context } =
    createTestClientModuleHarness({
    installationId,
    fileMediaType: "application/octet-stream",
    registerInCapsules: true,
  });

  try {
    apply(context);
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
    expect(workflowEntry?.definition.icon).toBe("data:image/png;base64,AA==");
    expect(workflowEntry?.definition.autoOpenOnTools).toContain(
      "save_experiment_workflow",
    );
    expect(
      workflowEntry?.definition.canOpen?.(
        workflowAddress({ mode: "personal", installationId }),
      ),
    ).toBe(true);
  } finally {
    await owner.dispose();
  }
});

it("skips native settings registration and binds share-scoped laboratory and workflow URIs in shared mode", async () => {
  const installationId = "0ad7b8c7-a027-41e5-b4aa-e7220a4b59a5";
  const shareId = "55555555-5555-4555-8555-555555555555";
  const draftId = "66666666-6666-4666-8666-666666666666";
  const accessStore = new ClientModuleAccessStore({
    mode: "shared",
    role: "viewer",
    isOwner: false,
    canOperate: false,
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
      identity: `share:${shareId}/opensdl.native`,
      scopeId: sharedScopeId(shareId),
      access: accessStore.context,
      fileMediaType: "application/octet-stream",
      registerInCapsules: true,
    });

  try {
    apply(context);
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
  } finally {
    await owner.dispose();
  }
});

it("omits workflow registration when native installationId is not a valid UUID", async () => {
  const { owner, capsules, context } = createTestClientModuleHarness({
    installationId: "install-invalid-native-id",
    fileMediaType: "application/octet-stream",
    registerInCapsules: true,
  });
  try {
    apply(context);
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

it("skips bootstrapHubOrigin on native in shared mode while the owner device is offline", async () => {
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
    identity: `share:${shareId}/opensdl.native`,
    scopeId: sharedScopeId(shareId),
    access: accessStore.context,
    fileMediaType: "application/octet-stream",
    registerInCapsules: true,
  });

  try {
    apply(context);
    expect(nativeFixture.bootstrapHubOrigin).not.toHaveBeenCalled();
    expect(capsules.get("laboratory")).toBeDefined();
    expect(capsules.get("workflow")).toBeDefined();
  } finally {
    await owner.dispose();
  }
});

it("fails closed on native and registers no laboratory or workflow tabs for invalid shared UUIDs", async () => {
  const installationId = "0ad7b8c7-a027-41e5-b4aa-e7220a4b59a5";
  for (const invalidShareId of [
    "",
    "not-a-uuid",
    "00000000-0000-0000-0000-000000000000",
    "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
  ]) {
    nativeFixture.bootstrapHubOrigin.mockReset();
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
        identity: `share:${invalidShareId}/opensdl.native`,
        scopeId: `share:${invalidShareId}`,
        access: accessStore.context,
        fileMediaType: "application/octet-stream",
        registerInCapsules: true,
      });
    try {
      apply(context);
      expect(registeredSettings).toHaveLength(0);
      expect(capsules.get("laboratory")).toBeUndefined();
      expect(capsules.get("workflow")).toBeUndefined();
      expect(nativeFixture.bootstrapHubOrigin).not.toHaveBeenCalled();
    } finally {
      await owner.dispose();
    }
  }
});
