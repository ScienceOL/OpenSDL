import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
import type { Draft } from "../../shared/workflow/contract";
import { workflowAddress } from "../../shared/workflow/resources";

const fixture = vi.hoisted(() => ({
  call: vi.fn(),
  selectHandlers: new Map<string, (value: string) => void>(),
}));

const installationId = "11111111-1111-4111-8111-111111111111";
const personalScope = {
  mode: "personal" as const,
  installationId,
};
const savedWorkflowId = "49703223-4bf7-4b94-8f35-6aa91ca5baf3";
const context = {
  installationId,
  identity: installationId,
  scopeId: personalScopeId(installationId),
  access: createPersonalClientModuleAccess(),
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { title?: string; name?: string }) => {
      if (options?.title) return `${key}:${options.title}`;
      if (options?.name) return `${key}:${options.name}`;
      return key;
    },
  }),
}));
vi.mock("../../shared/runtime", () => ({
  useOpenSDL: () => context,
}));
vi.mock("@liyanlabs/plugin-ui", () => {
  const SelectContext = React.createContext<(value: string) => void>(() => {});
  return {
    Button: ({
      children,
      onClick,
      disabled,
      ...rest
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
      variant?: string;
      size?: string;
    }) => (
      <button type="button" onClick={onClick} disabled={disabled} {...rest}>
        {children}
      </button>
    ),
    StatefulButton: ({
      children,
      onClick,
      disabled,
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
      state?: string;
      loadingText?: string;
      successText?: string;
      errorText?: string;
      variant?: string;
      size?: string;
    }) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
      <input {...props} />
    ),
    Textarea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => (
      <textarea {...props} />
    ),
    Select: ({
      children,
      onValueChange,
    }: {
      children: React.ReactNode;
      value?: string;
      disabled?: boolean;
      onValueChange?: (value: string) => void;
    }) => (
      <SelectContext.Provider value={onValueChange ?? (() => {})}>
        <div>{children}</div>
      </SelectContext.Provider>
    ),
    SelectTrigger: ({
      children,
      "aria-label": ariaLabel,
    }: {
      children: React.ReactNode;
      "aria-label"?: string;
    }) => {
      const onValueChange = React.useContext(SelectContext);
      if (ariaLabel) fixture.selectHandlers.set(ariaLabel, onValueChange);
      return <div data-select-trigger={ariaLabel}>{children}</div>;
    },
    SelectValue: ({ placeholder }: { placeholder?: string }) => (
      <span>{placeholder}</span>
    ),
    SelectContent: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    SelectItem: ({
      children,
      value,
    }: {
      children: React.ReactNode;
      value: string;
    }) => <span data-select-item={value}>{children}</span>,
  };
});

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

const savedDraft: Draft = {
  id: savedWorkflowId,
  revision: 1,
  definition_digest: "digest-s1",
  definition: {
    title: "台面标定 S1：安全自检与坐标读数",
    steps: [
      {
        id: "step-check",
        kind: "manual_confirm",
        label: "确认空台面",
        prompt: "检查台面是否清空",
      },
      {
        id: "step-wait",
        kind: "wait_duration",
        label: "稳定等待",
        duration_s: 3,
      },
    ],
  },
  updated_at: 100,
};

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;
let currentProps: CapsuleExtensionProps;

function findButton(label: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.includes(label),
  );
  if (!match) throw new Error(`Button not found: ${label}`);
  return match;
}

function renderElement(node: React.ReactElement) {
  return root.render(
    <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>,
  );
}

beforeEach(() => {
  fixture.call.mockReset();
  fixture.selectHandlers.clear();
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  currentProps = {
    address: workflowAddress(personalScope),
    active: true,
    visible: true,
    sessionId: "session-1",
    projectId: null,
    onAddressChange: (nextAddress) => {
      currentProps = { ...currentProps, address: nextAddress };
      renderElement(<WorkflowTab {...currentProps} />);
    },
  };
  fixture.call.mockImplementation(async (operation, args) => {
    if (operation === "runtime.inspect") {
      return makeInspection(true, "Gamma Real");
    }
    if (operation === "workflow.list") {
      return {
        drafts: [
          {
            id: savedWorkflowId,
            revision: savedDraft.revision,
            title: savedDraft.definition.title,
            updated_at: savedDraft.updated_at,
          },
        ],
      };
    }
    if (operation === "workflow.read" && args.workflow_id === savedWorkflowId) {
      return { draft: savedDraft, recent_runs: [] };
    }
    if (operation === "simulation.status" || operation === "runtime.status") {
      return { state: "running" };
    }
    if (operation === "simulation.devices" || operation === "devices.list") {
      return { devices: [], cameras: [] };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
});

afterEach(() => {
  act(() => root.unmount());
  queryClient.clear();
  container.remove();
});

it("auto-loads the AI-saved draft, keeps edit mode intact on cancel, and switches cleanly on discard", async () => {
  await act(async () => {
    renderElement(<WorkflowTab {...currentProps} />);
  });
  expect(container.querySelector("h2")?.textContent).toBe(
    "台面标定 S1：安全自检与坐标读数",
  );
  expect(container.textContent).toContain("确认空台面");
  expect(
    findButton("台面标定 S1：安全自检与坐标读数").getAttribute("aria-current"),
  ).toBe("true");

  await act(async () => {
    findButton("workflow.new").click();
  });
  expect(
    container.querySelector('input[aria-label="workflow.name"]'),
  ).not.toBeNull();

  await act(async () => {
    fixture.selectHandlers.get("workflow.add")?.("wait_duration");
  });
  expect(container.textContent).toContain("workflow.kind.wait_duration");

  await act(async () => {
    findButton("台面标定 S1：安全自检与坐标读数").click();
  });
  const dialog = container.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain(
    "workflow.unsavedSwitch:台面标定 S1：安全自检与坐标读数",
  );
  expect(
    container.querySelector('input[aria-label="workflow.name"]'),
  ).not.toBeNull();

  await act(async () => {
    findButton("workflow.cancel").click();
  });
  expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  expect(
    container.querySelector('input[aria-label="workflow.name"]'),
  ).not.toBeNull();
  expect(container.textContent).toContain("workflow.kind.wait_duration");

  await act(async () => {
    findButton("台面标定 S1：安全自检与坐标读数").click();
  });
  await act(async () => {
    findButton("workflow.discard").click();
  });
  expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  expect(
    container.querySelector('input[aria-label="workflow.name"]'),
  ).toBeNull();
  expect(container.querySelector("h2")?.textContent).toBe(
    "台面标定 S1：安全自检与坐标读数",
  );
  expect(container.textContent).toContain("确认空台面");
});

it("shows target switcher for 1+1 labs, read-only badge for standalone 0+1 labs, and stopped hint for embedded 0+1 simulations", async () => {
  let resolveInspect!: (value: RuntimeInspection) => void;
  fixture.call.mockImplementation(async (operation, args) => {
    if (operation === "runtime.inspect") {
      return await new Promise<RuntimeInspection>((resolve) => {
        resolveInspect = resolve;
      });
    }
    if (operation === "workflow.list") {
      return {
        drafts: [
          {
            id: savedWorkflowId,
            revision: savedDraft.revision,
            title: savedDraft.definition.title,
            updated_at: savedDraft.updated_at,
          },
        ],
      };
    }
    if (operation === "workflow.read" && args.workflow_id === savedWorkflowId) {
      return { draft: savedDraft, recent_runs: [] };
    }
    if (operation === "runtime.status") {
      return { state: "running" };
    }
    if (operation === "simulation.status") {
      return { state: "stopped" };
    }
    if (operation === "simulation.devices" || operation === "devices.list") {
      return { devices: [], cameras: [] };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });

  await act(async () => {
    renderElement(<WorkflowTab {...currentProps} />);
  });
  expect(
    container.querySelector('[data-testid="workflow-target-badge"]'),
  ).toBeNull();
  expect(
    container.querySelector('[data-testid="workflow-target-switcher"]'),
  ).toBeNull();
  expect(
    fixture.call.mock.calls.some(
      ([operation]) =>
        operation === "simulation.status" || operation === "runtime.status",
    ),
  ).toBe(false);

  await act(async () => {
    resolveInspect(makeInspection(true, "Gamma Real"));
    await Promise.resolve();
  });
  await vi.waitFor(() => {
    expect(
      container.querySelector('[data-testid="workflow-target-switcher"]'),
    ).not.toBeNull();
  });
  expect(
    fixture.call.mock.calls.some(
      ([operation]) => operation === "runtime.status",
    ),
  ).toBe(true);
  await act(async () => {
    findButton("workflow.studio.simulation").click();
    await Promise.resolve();
  });
  expect(
    fixture.call.mock.calls.some(
      ([operation]) => operation === "simulation.status",
    ),
  ).toBe(true);

  fixture.call.mockImplementation(async (operation, args) => {
    if (operation === "runtime.inspect") {
      return makeInspection(false, "Synthesis Bench");
    }
    if (operation === "workflow.list") {
      return {
        drafts: [
          {
            id: savedWorkflowId,
            revision: savedDraft.revision,
            title: savedDraft.definition.title,
            updated_at: savedDraft.updated_at,
          },
        ],
      };
    }
    if (operation === "workflow.read" && args.workflow_id === savedWorkflowId) {
      return { draft: savedDraft, recent_runs: [] };
    }
    if (operation === "simulation.status") {
      return { state: "stopped" };
    }
    if (operation === "simulation.devices") {
      return { devices: [], cameras: [] };
    }
    return {};
  });
  await act(async () => {
    queryClient.clear();
    renderElement(<WorkflowTab {...currentProps} />);
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await vi.waitFor(() => {
    expect(
      container.querySelector('[data-testid="workflow-target-badge"]'),
    ).not.toBeNull();
  });
  expect(
    container.querySelector('[data-testid="workflow-target-switcher"]'),
  ).toBeNull();
  const badge = container.querySelector<HTMLElement>(
    '[data-testid="workflow-target-badge"]',
  );
  expect(badge?.dataset.target).toBe("simulation");
  expect(badge?.textContent).toContain("workflow.studio.simulation");

  await act(async () => {
    renderElement(
      <WorkflowTab
        embedded
        hasPhysical={false}
        laboratoryName="Synthesis Bench"
        simulationRunning={false}
      />,
    );
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(
    container.querySelector('[data-testid="workflow-target-badge"]'),
  ).toBeNull();
  expect(
    container.querySelector('[data-testid="workflow-target-switcher"]'),
  ).toBeNull();
  expect(container.textContent).toContain(
    "workflow.studio.startSimulationHint",
  );
  expect(findButton("workflow.start").disabled).toBe(true);
});
