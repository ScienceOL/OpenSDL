// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PluginFailureError,
  type CapsuleExtensionProps,
  type ClientModuleAccessContext,
  type ClientModuleAccessSnapshot,
  type ClientModuleRole,
} from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  createTestPreferences,
  createTestToolAdapter,
  sharedScopeId,
} from "../../shared/__fixtures__/clientModuleContextFixture";
import type { Draft, Run, RunSnapshot } from "../../shared/workflow/contract";
import { workflowAddress } from "../../shared/workflow/resources";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => {
  const element =
    (tag: string) =>
    ({
      children,
      accessibilityLabel,
      accessibilityRole,
      testID,
    }: {
      children?: React.ReactNode;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      testID?: string;
    }) =>
      React.createElement(
        tag,
        {
          "aria-label": accessibilityLabel,
          role: accessibilityRole,
          "data-testid": testID,
        },
        children,
      );
  return {
    Platform: { OS: "ios" },
    View: element("div"),
    Text: element("span"),
    ScrollView: element("div"),
    KeyboardAvoidingView: element("div"),
    ActivityIndicator: element("div"),
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
  };
});

vi.mock("@liyanlabs/plugin-ui", () => ({
  CapsuleContentViewport: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="capsule-viewport">{children}</div>
  ),
  Input: ({
    label,
    value,
    onChangeText,
    editable,
    multiline,
    placeholder,
  }: {
    label?: string;
    value: string;
    onChangeText: (value: string) => void;
    editable?: boolean;
    multiline?: boolean;
    placeholder?: string;
  }) =>
    React.createElement(multiline ? "textarea" : "input", {
      value,
      placeholder,
      disabled: editable === false,
      "aria-label": label,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        onChangeText(event.target.value),
    }),
  SegmentedControl: ({
    segments,
    value,
    onChange,
  }: {
    segments: { value: string; label: string }[];
    value: string;
    onChange: (value: string) => void;
  }) => (
    <div role="tablist">
      {segments.map((segment) => (
        <button
          key={segment.value}
          type="button"
          role="tab"
          aria-selected={segment.value === value}
          onClick={() => onChange(segment.value)}
        >
          {segment.label}
        </button>
      ))}
    </div>
  ),
  useThemeColors: () => ({
    isDark: false,
    colors: {
      text: "#111",
      textSecondary: "#555",
      textTertiary: "#888",
      bg: "#fff",
      surface: "#eee",
      surfaceRaised: "#e5e5e5",
      separator: "#ddd",
      separatorStrong: "#ccc",
      accent: "#975",
      error: "#a00",
      success: "#080",
    },
  }),
  Button: ({
    children,
    onPress,
    disabled,
    loading,
    accessibilityLabel,
    testID,
  }: {
    children?: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
    accessibilityLabel?: string;
    testID?: string;
  }) => (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled || loading}
      aria-label={accessibilityLabel}
      data-testid={testID}
    >
      {children}
    </button>
  ),
  Select: ({
    label,
    value,
    disabled,
    options,
    onChange,
  }: {
    label: string;
    value: string;
    disabled?: boolean;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  }) => (
    <select
      value={value}
      disabled={disabled}
      aria-label={label}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" />
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

const INSTALLATION_ID = "11111111-1111-4111-8111-111111111111";
const SHARE_ID = "55555555-5555-4555-8555-555555555555";
const WORKFLOW_ID = "49703223-4bf7-4b94-8f35-6aa91ca5baf3";
const STEP_ID = "7b6900c2-ef4e-4b3a-a516-77bf7645017c";
const RUN_ID = "88888888-8888-4888-8888-888888888888";

const fixture = vi.hoisted(() => ({
  access: undefined as ClientModuleAccessContext | undefined,
  call: vi.fn(),
}));

const openSDLContext = {
  installationId: INSTALLATION_ID,
  identity: `share:${SHARE_ID}/opensdl.native`,
  scopeId: sharedScopeId(SHARE_ID),
  get access() {
    return fixture.access;
  },
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: string | { name?: string; defaultValue?: string },
    ) => {
      if (typeof options === "string") return options;
      if (options?.name) return `${key}:${options.name}`;
      return options?.defaultValue ?? key;
    },
    i18n: { resolvedLanguage: "en" },
  }),
}));

vi.mock("../../shared/runtime", () => ({
  useOpenSDL: () => openSDLContext,
}));

import { WorkflowTab } from "./WorkflowTab";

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

const savedDraft: Draft = {
  id: WORKFLOW_ID,
  revision: 2,
  definition_digest: "a".repeat(64),
  definition: {
    title: "Native Shared Run",
    steps: [
      {
        id: STEP_ID,
        kind: "manual_confirm",
        label: "Confirm sample",
        prompt: "Verify vial",
      },
    ],
  },
  updated_at: 1700000000000,
};

const activeRun: Run = {
  id: RUN_ID,
  workflow_id: WORKFLOW_ID,
  workflow_revision: 2,
  revision: 1,
  definition_digest: "a".repeat(64),
  runtime_epoch: 1,
  status: "awaiting_confirmation",
  current_step_id: STEP_ID,
  started_by_subject: "user-alice",
  started_by_name: "Alice Wang",
  created_at: 1700000001000,
  updated_at: 1700000001000,
};

const activeSnapshot: RunSnapshot = {
  run: activeRun,
  definition: savedDraft.definition,
  steps: [
    {
      step_id: STEP_ID,
      position: 0,
      status: "awaiting_confirmation",
    },
  ],
  last_sequence: 1,
};

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  fixture.call.mockReset();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  queryClient.clear();
  fixture.access = undefined;
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function findButton(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === label,
  );
}

describe("native shared workflow role gating, attribution, and offline dock waiting states", () => {
  it("gates native workflow controls by role, renders started_by attribution, and exits edit mode on live demotion", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("viewer"));
    fixture.access = store.context;
    fixture.call.mockImplementation(async (operation: string) => {
      switch (operation) {
        case "workflow.list":
          return {
            drafts: [
              {
                id: WORKFLOW_ID,
                revision: 2,
                title: "Native Shared Run",
                updated_at: 1700000000000,
              },
            ],
          };
        case "workflow.read":
          return { draft: savedDraft, recent_runs: [activeRun] };
        case "devices.list":
        case "simulation.devices":
          return { devices: [] };
        case "runtime.status":
        case "simulation.status":
          return { state: "running", last_error: null };
        case "workflow.run.read":
          return activeSnapshot;
        case "workflow.run.events":
          return new Promise(() => {});
        case "workflow.check":
          return {
            workflow_id: WORKFLOW_ID,
            revision: 2,
            definition_digest: "a".repeat(64),
            execution_digest: "b".repeat(64),
            definition: savedDraft.definition,
            runtime_epoch: 1,
            expires_at: 1900000000000,
            issues: [],
          };
        case "workflow.start":
          throw new PluginFailureError({
            reason: "workflow_busy",
            phase: "execution",
            details: null,
          });
        default:
          return {};
      }
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkflowTab
            embedded
            hasPhysical={true}
            laboratoryName="Bio Lab"
            simulationRunning={true}
          />
        </QueryClientProvider>,
      );
    });
    await flush();

    expect(findButton("workflow.new")).toBeUndefined();
    expect(findButton("workflow.studio.edit")).toBeUndefined();
    expect(findButton("workflow.save")).toBeUndefined();
    expect(findButton("workflow.check")).toBeUndefined();
    expect(container.textContent).toContain("workflow.startedBy:Alice Wang");

    const runButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Alice Wang"),
    );
    await act(async () => {
      runButton?.click();
    });
    await flush();
    expect(
      container.querySelector('[data-testid="workflow-run-starter"]')
        ?.textContent,
    ).toBe("workflow.startedBy:Alice Wang");
    expect(findButton("workflow.confirm")).toBeUndefined();
    expect(findButton("workflow.stop")).toBeUndefined();

    await act(async () => {
      store.update(buildSharedSnapshot("operator"));
    });
    expect(findButton("workflow.confirm")).toBeDefined();
    expect(findButton("workflow.stop")).toBeDefined();
    expect(findButton("workflow.new")).toBeUndefined();
    expect(findButton("workflow.studio.edit")).toBeUndefined();

    await act(async () => {
      store.update(buildSharedSnapshot("manager"));
    });
    const editButton = findButton("workflow.studio.edit");
    expect(editButton).toBeDefined();
    await act(async () => {
      editButton?.click();
    });
    expect(
      container.querySelector('input[aria-label="workflow.name"]'),
    ).not.toBeNull();

    await act(async () => {
      store.update(buildSharedSnapshot("operator"));
    });
    await flush();
    expect(
      container.querySelector('input[aria-label="workflow.name"]'),
    ).toBeNull();
  });

  it("surfaces native workflow.error.workflow_busy when concurrent workflow.start is rejected", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("operator"));
    fixture.access = store.context;
    fixture.call.mockImplementation(async (operation: string) => {
      switch (operation) {
        case "workflow.list":
          return {
            drafts: [
              {
                id: WORKFLOW_ID,
                revision: 2,
                title: "Native Shared Run",
                updated_at: 1700000000000,
              },
            ],
          };
        case "workflow.read":
          return { draft: savedDraft, recent_runs: [] };
        case "devices.list":
        case "simulation.devices":
          return { devices: [] };
        case "runtime.status":
        case "simulation.status":
          return { state: "running", last_error: null };
        case "workflow.check":
          return {
            workflow_id: WORKFLOW_ID,
            revision: 2,
            definition_digest: "a".repeat(64),
            execution_digest: "b".repeat(64),
            definition: savedDraft.definition,
            runtime_epoch: 1,
            expires_at: 1900000000000,
            issues: [],
          };
        case "workflow.start":
          throw new PluginFailureError({
            reason: "workflow_busy",
            phase: "execution",
            details: null,
          });
        default:
          return {};
      }
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkflowTab
            embedded
            hasPhysical={true}
            laboratoryName="Bio Lab"
            simulationRunning={true}
          />
        </QueryClientProvider>,
      );
    });
    await flush();

    const checkButton = findButton("workflow.check");
    expect(checkButton).toBeDefined();
    await act(async () => {
      checkButton?.click();
    });
    await flush();
    const startButton = findButton("workflow.start");
    expect(startButton).toBeDefined();
    await act(async () => {
      startButton?.click();
    });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "workflow.error.workflow_busy",
    );
  });

  it("suspends native dock workflow RPCs while shared device is offline, renders waiting states, and loads on reconnect", async () => {
    const store = new ClientModuleAccessStore(
      buildSharedSnapshot("operator", false),
    );
    fixture.access = store.context;
    let runtimeState = "stopped";
    fixture.call.mockImplementation(async (operation: string) => {
      if (operation === "runtime.inspect") {
        return {
          status: {
            state: runtimeState,
            last_error: null,
            capabilities: { has_physical: true, has_simulation: true },
            laboratory: { name: "Shared Bench" },
            simulation: { state: "running" },
          },
        };
      }
      if (operation === "workflow.list") {
        return {
          drafts: [
            {
              id: WORKFLOW_ID,
              revision: 2,
              title: "Native Shared Run",
              updated_at: 1700000000000,
            },
          ],
        };
      }
      if (operation === "workflow.read") {
        return { draft: savedDraft, recent_runs: [activeRun] };
      }
      if (operation === "devices.list" || operation === "simulation.devices") {
        return { devices: [] };
      }
      if (operation === "runtime.status" || operation === "simulation.status") {
        return { state: "running", last_error: null };
      }
      return {};
    });

    const dockProps: CapsuleExtensionProps = {
      address: workflowAddress({ mode: "shared", shareId: SHARE_ID }),
      active: true,
      visible: true,
      sessionId: "session-native-shared",
      projectId: null,
    };

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkflowTab {...dockProps} />
        </QueryClientProvider>,
      );
    });
    await flush();

    expect(fixture.call).not.toHaveBeenCalled();
    expect(
      container.querySelector('[data-testid="shared-laboratory-waiting"]'),
    ).not.toBeNull();
    expect(findButton("laboratories.shared.refresh")).toBeUndefined();
    expect(container.textContent).not.toContain("workflow_unavailable");

    await act(async () => {
      store.update(buildSharedSnapshot("operator", true));
    });
    await vi.waitFor(() => {
      expect(findButton("laboratories.shared.refresh")).toBeDefined();
    });
    expect(
      fixture.call.mock.calls.some(
        ([operation]) =>
          operation === "workflow.list" || operation === "workflow.read",
      ),
    ).toBe(false);

    runtimeState = "running";
    await act(async () => {
      findButton("laboratories.shared.refresh")?.click();
    });
    await vi.waitFor(() => {
      expect(
        container.querySelector('[data-testid="shared-laboratory-waiting"]'),
      ).toBeNull();
      expect(container.textContent).toContain("Native Shared Run");
    });
    expect(
      fixture.call.mock.calls.some(
        ([operation]) => operation === "workflow.list",
      ),
    ).toBe(true);
    expect(
      fixture.call.mock.calls.some(
        ([operation]) => operation === "workflow.read",
      ),
    ).toBe(true);
  });
});
