// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { CapsuleExtensionProps } from "@liyanlabs/plugin-sdk";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../../shared/__fixtures__/clientModuleContextFixture";
import {
  defaultRuntimeConfig,
  type RuntimeInspection,
} from "../../shared/hooks/runtimeSettingsState";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const fixture = vi.hoisted(() => ({
  layout: undefined as
    | undefined
    | ((event: { nativeEvent: { layout: { width: number } } }) => void),
  inputs: new Map<
    string,
    { value: string; onChangeText: (text: string) => void }
  >(),
  call: vi.fn(),
  keyboard: undefined as string | undefined,
  padding: 0,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) =>
      options?.name ? `${key}:${options.name}` : key,
  }),
}));
vi.mock("../../shared/runtime", () => ({ useOpenSDL: () => context }));
const context = {
  installationId: "11111111-1111-4111-8111-111111111111",
  identity: "11111111-1111-4111-8111-111111111111",
  scopeId: personalScopeId("11111111-1111-4111-8111-111111111111"),
  access: createPersonalClientModuleAccess(),
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  ActivityIndicator: () => <div data-testid="activity-indicator" />,
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: ({
    children,
    testID,
  }: {
    children: React.ReactNode;
    testID?: string;
  }) => <div data-testid={testID}>{children}</div>,
  Text: ({
    children,
    testID,
    accessibilityRole,
  }: {
    children: React.ReactNode;
    testID?: string;
    accessibilityRole?: string;
  }) => (
    <span data-testid={testID} role={accessibilityRole}>
      {children}
    </span>
  ),
  KeyboardAvoidingView: ({
    children,
    behavior,
  }: {
    children: React.ReactNode;
    behavior: string;
  }) => {
    fixture.keyboard = behavior;
    return <div>{children}</div>;
  },
  ScrollView: ({
    children,
    onLayout,
    contentContainerStyle,
    keyboardShouldPersistTaps,
    testID,
  }: {
    children: React.ReactNode;
    onLayout: typeof fixture.layout;
    contentContainerStyle: { padding: number };
    keyboardShouldPersistTaps: string;
    testID?: string;
  }) => {
    fixture.layout = onLayout;
    fixture.padding = contentContainerStyle.padding;
    return (
      <div data-testid={testID} data-keyboard-taps={keyboardShouldPersistTaps}>
        {children}
      </div>
    );
  },
}));
vi.mock("@liyanlabs/plugin-ui", () => ({
  useThemeColors: () => ({ colors: {} }),
  CapsuleContentViewport: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="capsule-viewport">{children}</div>
  ),
  Button: ({
    children,
    disabled,
    onPress,
  }: {
    children: React.ReactNode;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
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
          role="tab"
          aria-selected={segment.value === value}
          onClick={() => onChange(segment.value)}
        >
          {segment.label}
        </button>
      ))}
    </div>
  ),
  Input: (props: {
    label: string;
    value: string;
    onChangeText: (text: string) => void;
  }) => {
    fixture.inputs.set(props.label, props);
    return <input readOnly value={props.value} aria-label={props.label} />;
  },
  Select: () => null,
}));
import { WorkflowTab } from "./WorkflowTab";

function makeInspection(hasPhysical: boolean, name: string): RuntimeInspection {
  return {
    config: {
      ...defaultRuntimeConfig,
      connection: { mode: "local", simulation_only: !hasPhysical },
    },
    selected_profile_id: "profile-1",
    connections: [
      {
        id: "profile-1",
        adopted: false,
        connection: { mode: "local", simulation_only: !hasPhysical },
        name,
        has_physical: hasPhysical,
      },
    ],
    status: {
      state: "running",
      profile_id: "profile-1",
      last_error: null,
      capabilities: {
        has_physical: hasPhysical,
        has_simulation: true,
      },
      laboratory: {
        name,
        description: "",
        revision: "1",
        writable: true,
      },
      simulation: {
        state: "stopped",
        active_scene_id: "scene-1",
        running_scene_id: null,
        scene_revision: 1,
        device_count: 1,
        error_message: "",
        last_error: null,
      },
    },
    hub: null,
  };
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

afterEach(() => {
  fixture.call.mockReset();
  fixture.inputs.clear();
});

it("retains raw input on phone/tablet/split/rotation and inactive tabs with keyboard-safe scroll", async () => {
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "runtime.inspect") {
      return makeInspection(true, "Gamma Real");
    }
    return operation === "workflow.list" ? { drafts: [] } : { devices: [] };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  const queryClient = createTestQueryClient();
  const props: CapsuleExtensionProps = {
    active: true,
    visible: true,
    address: `liyanlabs-resource://opensdl/workflows/${context.installationId}`,
    sessionId: "s",
    projectId: null,
  };
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkflowTab {...props} />
        </QueryClientProvider>,
      ),
    );
    act(() =>
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "workflow.studio.edit")!
        .click(),
    );
    act(() =>
      fixture.inputs.get("workflow.name")!.onChangeText("retained draft"),
    );
    for (const width of [390, 1024, 420, 820, 390]) {
      act(() => fixture.layout!({ nativeEvent: { layout: { width } } }));
      await act(() =>
        root.render(
          <QueryClientProvider client={queryClient}>
            <WorkflowTab {...props} active={false} />
          </QueryClientProvider>,
        ),
      );
      await act(() =>
        root.render(
          <QueryClientProvider client={queryClient}>
            <WorkflowTab {...props} />
          </QueryClientProvider>,
        ),
      );
      expect(fixture.inputs.get("workflow.name *")!.value).toBe(
        "retained draft",
      );
      expect(fixture.padding).toBe(width >= 700 ? 24 : 16);
    }
    expect(fixture.keyboard).toBe("padding");
    expect(
      fixture.call.mock.calls.filter(
        ([operation]) => operation === "workflow.list",
      ),
    ).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    queryClient.clear();
  }
});

it("keeps the draft YAML separate from a past run and from another workflow", async () => {
  const first = "22222222-2222-4222-8222-222222222222";
  const second = "33333333-3333-4333-8333-333333333333";
  const past = {
    id: "44444444-4444-4444-8444-444444444444",
    workflow_id: first,
    target: "simulation",
    status: "succeeded",
    revision: 4,
    created_at: 100,
  };
  fixture.call.mockImplementation(async (operation, args) => {
    if (operation === "runtime.inspect") {
      return makeInspection(true, "Gamma Real");
    }
    if (operation === "workflow.list")
      return {
        drafts: [
          { id: first, title: "Draft A" },
          { id: second, title: "Draft B" },
        ],
      };
    if (operation === "workflow.read")
      return {
        draft: {
          id: args.workflow_id,
          definition: {
            title: args.workflow_id === first ? "Draft A" : "Draft B",
            steps: [],
          },
          revision: 2,
        },
        recent_runs: args.workflow_id === first ? [past] : [],
      };
    if (operation === "workflow.run.read")
      return {
        run: past,
        definition: { title: "Old executed plan", steps: [] },
        steps: [],
      };
    return { devices: [] };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  const queryClient = createTestQueryClient();
  const click = (name: string) =>
    act(async () =>
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent?.includes(name))!
        .click(),
    );
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkflowTab
            active
            visible
            address={`liyanlabs-resource://opensdl/workflows/${context.installationId}/${first}`}
            sessionId={null}
            projectId={null}
          />
        </QueryClientProvider>,
      ),
    );
    await click("workflow.status.succeeded");
    await click("YAML");
    expect(container.textContent).toContain('title: "Draft A"');
    expect(container.textContent).not.toContain('title: "Old executed plan"');
    await click("workflow.studio.runYaml");
    expect(container.textContent).toContain('title: "Old executed plan"');
    await click("Draft B");
    expect(container.textContent).toContain('title: "Draft B"');
    expect(container.textContent).not.toContain("Old executed plan");
    await click("workflow.studio.edit");
    act(() => fixture.inputs.get("workflow.name")!.onChangeText("Updated B"));
    expect(container.textContent).toContain('title: "Updated B"');
  } finally {
    act(() => root.unmount());
    queryClient.clear();
  }
});

it("renders target switcher in standalone mode for 1+1 labs and switches between laboratory and simulation", async () => {
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "runtime.inspect") {
      return makeInspection(true, "Gamma Real");
    }
    if (operation === "workflow.list") return { drafts: [] };
    if (operation === "runtime.status") return { state: "running" };
    if (operation === "simulation.status") return { state: "running" };
    return { devices: [] };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  const queryClient = createTestQueryClient();
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkflowTab
            active
            visible
            address={`liyanlabs-resource://opensdl/workflows/${context.installationId}`}
            sessionId={null}
            projectId={null}
          />
        </QueryClientProvider>,
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      container.querySelector('[data-testid="capsule-viewport"]'),
    ).not.toBeNull();
    const switcher = container.querySelector(
      '[data-testid="workflow-target-switcher"]',
    );
    expect(switcher).not.toBeNull();
    expect(fixture.call).toHaveBeenCalledWith(
      "devices.list",
      {},
      expect.anything(),
    );
    expect(fixture.call).toHaveBeenCalledWith(
      "runtime.status",
      {},
      expect.anything(),
    );
    const simButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "workflow.studio.simulation",
    )!;
    await act(async () => {
      simButton.click();
      await Promise.resolve();
    });
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.devices",
      {},
      expect.anything(),
    );
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.status",
      {},
      expect.anything(),
    );
  } finally {
    act(() => root.unmount());
    queryClient.clear();
  }
});

it("locks embedded 0+1 workflow to simulation and allows switching in embedded 1+1 workflow", async () => {
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") return { drafts: [] };
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "runtime.status") return { state: "running" };
    return { devices: [] };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  const queryClient = createTestQueryClient();
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkflowTab
            embedded
            hasPhysical={false}
            laboratoryName="Sim Bench"
            simulationRunning={false}
          />
        </QueryClientProvider>,
      ),
    );
    expect(
      container.querySelector('[data-testid="capsule-viewport"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="workflow-target-badge"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="workflow-target-switcher"]'),
    ).toBeNull();
    expect(container.textContent).toContain(
      "workflow.studio.startSimulationHint",
    );
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.devices",
      {},
      expect.anything(),
    );
    expect(fixture.call).toHaveBeenCalledWith(
      "simulation.status",
      {},
      expect.anything(),
    );

    await act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <WorkflowTab
            embedded
            hasPhysical
            laboratoryName="Gamma Real"
            simulationRunning
          />
        </QueryClientProvider>,
      ),
    );
    expect(
      container.querySelector('[data-testid="workflow-target-switcher"]'),
    ).not.toBeNull();
    expect(fixture.call).toHaveBeenCalledWith(
      "devices.list",
      {},
      expect.anything(),
    );
  } finally {
    act(() => root.unmount());
    queryClient.clear();
  }
});
