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

const INSTALLATION_ID = "11111111-1111-4111-8111-111111111111";
const SHARE_ID = "55555555-5555-4555-8555-555555555555";
const WORKFLOW_ID = "49703223-4bf7-4b94-8f35-6aa91ca5baf3";
const STEP_ID = "7b6900c2-ef4e-4b3a-a516-77bf7645017c";
const RUN_ONE_ID = "88888888-8888-4888-8888-888888888888";
const RUN_TWO_ID = "99999999-9999-4999-8999-999999999999";

const fixture = vi.hoisted(() => ({
  call: vi.fn(),
  access: undefined as ClientModuleAccessContext | undefined,
}));

const sharedContext = {
  installationId: INSTALLATION_ID,
  identity: `share:${SHARE_ID}/opensdl.web`,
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
    t: (key: string, options?: { title?: string; name?: string }) => {
      if (options?.name) return `${key}:${options.name}`;
      if (options?.title) return `${key}:${options.title}`;
      return key;
    },
  }),
}));

vi.mock("../../shared/runtime", () => ({
  useOpenSDL: () => sharedContext,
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
    }) => <div data-select-trigger={ariaLabel}>{children}</div>,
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
    title: "Shared Titration",
    steps: [
      {
        id: STEP_ID,
        kind: "manual_confirm",
        label: "Confirm reagent",
        prompt: "Check syringe",
      },
    ],
  },
  updated_at: 1700000000000,
};

const namedRun: Run = {
  id: RUN_ONE_ID,
  workflow_id: WORKFLOW_ID,
  workflow_revision: 2,
  revision: 1,
  definition_digest: "a".repeat(64),
  runtime_epoch: 1,
  status: "awaiting_confirmation",
  current_step_id: STEP_ID,
  started_by_subject: "user-bob",
  started_by_name: "Bob Chen",
  created_at: 1700000001000,
  updated_at: 1700000001000,
};

const subjectOnlyRun: Run = {
  id: RUN_TWO_ID,
  workflow_id: WORKFLOW_ID,
  workflow_revision: 2,
  revision: 2,
  definition_digest: "a".repeat(64),
  runtime_epoch: 1,
  status: "succeeded",
  started_by_subject: "user-carol",
  created_at: 1700000002000,
  updated_at: 1700000002000,
};

function makeSnapshot(run: Run): RunSnapshot {
  return {
    run,
    definition: savedDraft.definition,
    steps: [
      {
        step_id: STEP_ID,
        position: 0,
        status:
          run.status === "awaiting_confirmation"
            ? "awaiting_confirmation"
            : "succeeded",
      },
    ],
    last_sequence: 1,
  };
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;
let previousScrollIntoView: PropertyDescriptor | undefined;

beforeEach(() => {
  previousScrollIntoView = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView",
  );
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  queryClient.clear();
  fixture.call.mockReset();
  fixture.access = undefined;
  if (previousScrollIntoView) {
    Object.defineProperty(
      HTMLElement.prototype,
      "scrollIntoView",
      previousScrollIntoView,
    );
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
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

function configureWorkflowRpc(options?: { failStartBusy?: boolean }) {
  fixture.call.mockImplementation(
    async (operation: string, args: { run_id?: string }) => {
      switch (operation) {
        case "workflow.list":
          return {
            drafts: [
              {
                id: WORKFLOW_ID,
                revision: 2,
                title: "Shared Titration",
                updated_at: 1700000000000,
              },
            ],
          };
        case "workflow.read":
          return {
            draft: savedDraft,
            recent_runs: [namedRun, subjectOnlyRun],
          };
        case "devices.list":
        case "simulation.devices":
          return { devices: [] };
        case "runtime.status":
        case "simulation.status":
          return { state: "running", last_error: null };
        case "workflow.run.read":
          return makeSnapshot(
            args.run_id === RUN_TWO_ID ? subjectOnlyRun : namedRun,
          );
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
          if (options?.failStartBusy) {
            throw new PluginFailureError({
              reason: "workflow_busy",
              phase: "execution",
              details: null,
            });
          }
          return namedRun;
        default:
          return {};
      }
    },
  );
}

describe("web shared workflow role gating, attribution, and workflow_busy", () => {
  it("gates actions by role, renders started_by attribution, and exits edit mode on live demotion", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("viewer"));
    fixture.access = store.context;
    configureWorkflowRpc();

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
    expect(findButton("workflow.start")).toBeUndefined();
    expect(findButton("workflow.save")).toBeUndefined();
    expect(container.textContent).toContain("workflow.startedBy:Bob Chen");
    expect(container.textContent).toContain("workflow.startedBy:user-carol");

    const namedRunButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Bob Chen"),
    );
    expect(namedRunButton).toBeDefined();
    await act(async () => {
      namedRunButton?.click();
    });
    await flush();
    expect(
      container.querySelector('[data-testid="workflow-run-starter"]')
        ?.textContent,
    ).toBe("workflow.startedBy:Bob Chen");
    expect(findButton("workflow.confirm")).toBeUndefined();
    expect(findButton("workflow.stop")).toBeUndefined();

    await act(async () => {
      store.update(buildSharedSnapshot("operator"));
    });
    expect(findButton("workflow.confirm")).toBeDefined();
    expect(findButton("workflow.stop")).toBeDefined();
    expect(findButton("workflow.new")).toBeUndefined();
    expect(findButton("workflow.studio.edit")).toBeUndefined();

    const subjectRunButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("user-carol"),
    );
    await act(async () => {
      subjectRunButton?.click();
    });
    await flush();
    expect(
      container.querySelector('[data-testid="workflow-run-starter"]')
        ?.textContent,
    ).toBe("workflow.startedBy:user-carol");

    const backButton = findButton("workflow.studio.backToDraft");
    await act(async () => {
      backButton?.click();
    });
    await flush();
    expect(findButton("workflow.start")).toBeDefined();
    expect(findButton("workflow.studio.edit")).toBeUndefined();

    await act(async () => {
      store.update(buildSharedSnapshot("manager"));
    });
    const editButton = findButton("workflow.studio.edit");
    expect(editButton).toBeDefined();
    expect(findButton("workflow.new")).toBeDefined();
    await act(async () => {
      editButton?.click();
    });
    expect(findButton("workflow.save")).toBeDefined();
    expect(container.querySelector('input[aria-label="workflow.name"]')).not.toBeNull();

    await act(async () => {
      store.update(buildSharedSnapshot("viewer"));
    });
    await flush();
    expect(findButton("workflow.save")).toBeUndefined();
    expect(findButton("workflow.studio.edit")).toBeUndefined();
    expect(findButton("workflow.start")).toBeUndefined();
    expect(container.querySelector('input[aria-label="workflow.name"]')).toBeNull();
  });

  it("displays workflow.error.workflow_busy when concurrent workflow.start is rejected", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("operator"));
    fixture.access = store.context;
    configureWorkflowRpc({ failStartBusy: true });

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

  it("suspends dock workflow RPCs while shared device is offline, renders waiting states, and loads cleanly on reconnect", async () => {
    const store = new ClientModuleAccessStore(
      buildSharedSnapshot("operator", false),
    );
    fixture.access = store.context;
    let runtimeState = "stopped";
    fixture.call.mockImplementation(
      async (operation: string, args: { run_id?: string }) => {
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
                title: "Shared Titration",
                updated_at: 1700000000000,
              },
            ],
          };
        }
        if (operation === "workflow.read") {
          return {
            draft: savedDraft,
            recent_runs: [namedRun],
          };
        }
        if (operation === "devices.list" || operation === "simulation.devices") {
          return { devices: [] };
        }
        if (operation === "runtime.status" || operation === "simulation.status") {
          return { state: "running", last_error: null };
        }
        if (operation === "workflow.run.read") {
          return makeSnapshot(
            args.run_id === RUN_TWO_ID ? subjectOnlyRun : namedRun,
          );
        }
        return {};
      },
    );

    const dockProps: CapsuleExtensionProps = {
      address: workflowAddress({ mode: "shared", shareId: SHARE_ID }),
      active: true,
      visible: true,
      sessionId: "session-shared",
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
    const offlineCard = container.querySelector(
      '[data-slot="shared-laboratory-waiting"]',
    );
    expect(offlineCard?.getAttribute("data-reason")).toBe("offline");
    expect(offlineCard?.querySelector("button")).toBeNull();
    expect(container.textContent).not.toContain("workflow_unavailable");

    await act(async () => {
      store.update(buildSharedSnapshot("operator", true));
    });
    await vi.waitFor(() => {
      const waitingCard = container.querySelector(
        '[data-slot="shared-laboratory-waiting"]',
      );
      expect(waitingCard?.getAttribute("data-reason")).toBe("disconnected");
    });
    expect(
      fixture.call.mock.calls.some(
        ([operation]) =>
          operation === "workflow.list" || operation === "workflow.read",
      ),
    ).toBe(false);

    runtimeState = "running";
    const refreshButton = container.querySelector<HTMLButtonElement>(
      '[data-slot="shared-laboratory-waiting"] button',
    );
    expect(refreshButton).not.toBeNull();
    await act(async () => {
      refreshButton?.click();
    });
    await vi.waitFor(() => {
      expect(
        container.querySelector('[data-slot="shared-laboratory-waiting"]'),
      ).toBeNull();
      expect(container.textContent).toContain("Shared Titration");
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
