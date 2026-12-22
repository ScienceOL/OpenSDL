import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  CapsuleExtensionProps,
  ClientModuleAccessContext,
  ClientModuleContext,
} from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
  sharedScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import { useWorkflow } from "./useWorkflow";
import { workflowAddress } from "./resources";
import type { Draft, DraftRead } from "./contract";

const installation = "11111111-1111-4111-8111-111111111111";
const personalScope = {
  mode: "personal" as const,
  installationId: installation,
};
const shareId = "44444444-4444-4444-8444-444444444444";
const sharedScope = { mode: "shared" as const, shareId };
const firstId = "22222222-2222-4222-8222-222222222222";
const secondId = "33333333-3333-4333-8333-333333333333";
const fixture = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../runtime", () => ({ useOpenSDL: () => context }));
function createWorkflowContext(
  scopeId: string,
  access: ClientModuleAccessContext,
): Pick<
  ClientModuleContext<unknown>,
  "installationId" | "scopeId" | "access" | "tools" | "media" | "preferences" | "users"
> {
  return {
    installationId: installation,
    scopeId,
    access,
    ...createTestToolAdapter((operation, args, options) =>
      fixture.call(operation, args, options),
    ),
    preferences: createTestPreferences(),
    users: { lookup: async () => ({}) },
  };
}
let context: {
  installationId: string;
  scopeId: string;
  access: ClientModuleAccessContext;
  tools: ClientModuleContext<unknown>["tools"];
  media: ClientModuleContext<unknown>["media"];
  preferences: ClientModuleContext<unknown>["preferences"];
  users: ClientModuleContext<unknown>["users"];
} = createWorkflowContext(
  personalScopeId(installation),
  createPersonalClientModuleAccess(),
);

let root: Root;
let controller: ReturnType<typeof useWorkflow>;
let closeGuard: (() => Promise<boolean>) | undefined;
const changeAddress = vi.fn();
let props: CapsuleExtensionProps;

const firstDraft: Draft = {
  id: firstId,
  revision: 1,
  definition_digest: "digest-1",
  definition: { title: "First", steps: [] },
  updated_at: 10,
};
const secondDraft: Draft = {
  id: secondId,
  revision: 1,
  definition_digest: "digest-2",
  definition: { title: "Second", steps: [] },
  updated_at: 20,
};

function Harness() {
  controller = useWorkflow({ kind: "dock", props });
  return null;
}

beforeEach(() => {
  fixture.call.mockReset();
  changeAddress.mockReset();
  closeGuard = undefined;
  context = createWorkflowContext(
    personalScopeId(installation),
    createPersonalClientModuleAccess(),
  );
  props = {
    address: workflowAddress(personalScope),
    active: true,
    visible: true,
    sessionId: "session-1",
    projectId: null,
    onAddressChange: changeAddress,
    registerCloseGuard: (callback) => {
      closeGuard = callback;
      return () => {
        closeGuard = undefined;
      };
    },
  };
  root = createRoot(document.createElement("div"));
});

afterEach(() => act(() => root.unmount()));

async function render() {
  await act(() => root.render(<Harness />));
}

it("clears busy when an in-flight route read is aborted and the next route skips reading", async () => {
  let finishRead!: (value: DraftRead) => void;
  const pendingRead = new Promise<DraftRead>((resolve) => {
    finishRead = resolve;
  });
  fixture.call.mockImplementation((operation: string) => {
    if (operation === "workflow.list") return Promise.resolve({ drafts: [] });
    if (operation === "workflow.read") return pendingRead;
    if (operation === "simulation.status") {
      return Promise.resolve({ state: "stopped" });
    }
    if (operation === "simulation.devices") {
      return Promise.resolve({ devices: [], cameras: [] });
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  props = { ...props, address: workflowAddress(personalScope, firstId) };
  await render();
  expect(controller.busy).toBe(true);

  props = { ...props, address: workflowAddress(personalScope) };
  await render();
  expect(controller.busy).toBe(false);

  await act(async () => {
    finishRead({ draft: firstDraft, recent_runs: [] });
    await Promise.resolve();
  });
  expect(controller.busy).toBe(false);
  expect(controller.saved).toBeUndefined();
});

it("refuses draft switching while a host close guard is pending and updates address when host close saves", async () => {
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") {
      return {
        drafts: [
          {
            id: secondId,
            revision: 1,
            title: "Second",
            updated_at: 20,
          },
        ],
      };
    }
    if (operation === "workflow.read") {
      return { draft: secondDraft, recent_runs: [] };
    }
    if (operation === "workflow.save") {
      return firstDraft;
    }
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "simulation.devices") {
      return { devices: [], cameras: [] };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  await act(async () => {
    await controller.select();
  });
  await act(async () => {
    controller.change({ title: "Unsaved", steps: [] });
  });
  expect(closeGuard).toBeTypeOf("function");
  changeAddress.mockClear();

  let hostDecision: Promise<boolean> | undefined;
  await act(async () => {
    hostDecision = closeGuard!();
  });
  expect(controller.closeRequested).toBe(true);
  expect(controller.pendingSelection).toBeNull();

  let switchOutcome = true;
  await act(async () => {
    switchOutcome = await controller.select(secondId);
  });
  expect(switchOutcome).toBe(false);
  expect(controller.closeRequested).toBe(true);
  expect(controller.pendingSelection).toBeNull();

  await act(async () => {
    await controller.resolveClose("save");
  });
  expect(await hostDecision).toBe(true);
  expect(changeAddress).toHaveBeenCalledExactlyOnceWith(
    workflowAddress(personalScope, firstId),
  );
});

it("resets dirty when markInput clears the last invalid input on a blank unsaved draft", async () => {
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") return { drafts: [] };
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "simulation.devices") {
      return { devices: [], cameras: [] };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  await act(async () => {
    controller.markInput("step-1:timeout", false);
  });
  expect(controller.dirty).toBe(true);

  await act(async () => {
    controller.markInput("step-1:timeout", true);
  });
  expect(controller.dirty).toBe(false);
});

it("lets the newer clean select win when two selections fire in the same tick", async () => {
  fixture.call.mockImplementation(
    async (operation: string, args?: { workflow_id?: string }) => {
      if (operation === "workflow.list") {
        return {
          drafts: [
            { id: firstId, revision: 1, title: "First", updated_at: 10 },
            { id: secondId, revision: 1, title: "Second", updated_at: 20 },
          ],
        };
      }
      if (operation === "workflow.read") {
        return {
          draft: args?.workflow_id === secondId ? secondDraft : firstDraft,
          recent_runs: [],
        };
      }
      if (operation === "simulation.status") return { state: "stopped" };
      if (operation === "simulation.devices") {
        return { devices: [], cameras: [] };
      }
      throw new Error(`Unexpected operation ${operation}`);
    },
  );
  await render();
  let firstResult = true;
  let secondResult = false;
  await act(async () => {
    const firstPromise = controller.select(firstId);
    const secondPromise = controller.select(secondId);
    [firstResult, secondResult] = await Promise.all([
      firstPromise,
      secondPromise,
    ]);
  });
  expect(firstResult).toBe(false);
  expect(secondResult).toBe(true);
  expect(controller.saved?.id).toBe(secondId);
});

it("suspends workflow RPCs while shared device is offline and loads cleanly on reconnect", async () => {
  const accessStore = new ClientModuleAccessStore({
    mode: "shared",
    role: "operator",
    isOwner: false,
    canOperate: true,
    canManage: false,
    shareId,
    deviceOnline: false,
  });
  context = createWorkflowContext(sharedScopeId(shareId), accessStore.context);
  props = {
    ...props,
    address: workflowAddress(sharedScope, firstId),
  };
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") {
      return {
        drafts: [
          { id: firstId, revision: 1, title: "First", updated_at: 10 },
        ],
      };
    }
    if (operation === "workflow.read") {
      return { draft: firstDraft, recent_runs: [] };
    }
    if (operation === "simulation.status") return { state: "running" };
    if (operation === "simulation.devices") {
      return { devices: [], cameras: [] };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });

  await render();
  expect(fixture.call).not.toHaveBeenCalled();
  expect(controller.error).toBeNull();

  await act(async () => {
    accessStore.update({
      mode: "shared",
      role: "operator",
      isOwner: false,
      canOperate: true,
      canManage: false,
      shareId,
      deviceOnline: true,
    });
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(controller.saved?.id).toBe(firstId);
  expect(controller.error).toBeNull();

  const callsBeforeOffline = fixture.call.mock.calls.length;
  await act(async () => {
    accessStore.update({
      mode: "shared",
      role: "operator",
      isOwner: false,
      canOperate: true,
      canManage: false,
      shareId,
      deviceOnline: false,
    });
  });
  await act(async () => {
    await controller.refresh();
    await controller.list();
  });
  expect(fixture.call.mock.calls.length).toBe(callsBeforeOffline);

  await act(async () => {
    accessStore.update({
      mode: "shared",
      role: "operator",
      isOwner: false,
      canOperate: true,
      canManage: false,
      shareId,
      deviceOnline: true,
    });
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(fixture.call.mock.calls.length).toBeGreaterThan(callsBeforeOffline);
  expect(controller.saved?.id).toBe(firstId);
});

it("blocks change, markInput, and new draft selection when canManage is false", async () => {
  const accessStore = new ClientModuleAccessStore({
    mode: "shared",
    role: "operator",
    isOwner: false,
    canOperate: true,
    canManage: false,
    shareId,
    deviceOnline: true,
  });
  context = createWorkflowContext(sharedScopeId(shareId), accessStore.context);
  props = {
    ...props,
    address: workflowAddress(sharedScope, firstId),
  };
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") {
      return {
        drafts: [
          { id: firstId, revision: 1, title: "First", updated_at: 10 },
        ],
      };
    }
    if (operation === "workflow.read") {
      return { draft: firstDraft, recent_runs: [] };
    }
    if (operation === "simulation.status") return { state: "running" };
    if (operation === "simulation.devices") {
      return { devices: [], cameras: [] };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });

  await render();
  expect(controller.saved?.id).toBe(firstId);

  let newSelected = true;
  await act(async () => {
    controller.change({ title: "Tampered", steps: [] });
    controller.markInput("step-1:timeout", false);
    newSelected = await controller.select(undefined);
  });
  expect(controller.definition.title).toBe("First");
  expect(controller.dirty).toBe(false);
  expect(newSelected).toBe(false);
});

it("aborts active run event polling while offline and resumes following on reconnect", async () => {
  const accessStore = new ClientModuleAccessStore({
    mode: "shared",
    role: "operator",
    isOwner: false,
    canOperate: true,
    canManage: false,
    shareId,
    deviceOnline: true,
  });
  context = createWorkflowContext(sharedScopeId(shareId), accessStore.context);
  props = {
    ...props,
    address: workflowAddress(sharedScope, firstId),
  };
  const runId = "99999999-9999-4999-8999-999999999999";
  const activeRun = {
    id: runId,
    workflow_id: firstId,
    workflow_revision: 1,
    revision: 1,
    definition_digest: "a".repeat(64),
    runtime_epoch: 1,
    target: "simulation",
    status: "running",
    created_at: 10,
    updated_at: 10,
  };
  let abortedEvents = 0;
  let eventPollCount = 0;
  let runReadCount = 0;
  fixture.call.mockImplementation(
    async (
      operation: string,
      _args: object,
      options?: { signal?: AbortSignal },
    ) => {
      if (operation === "workflow.list") {
        return {
          drafts: [
            { id: firstId, revision: 1, title: "First", updated_at: 10 },
          ],
        };
      }
      if (operation === "workflow.read") {
        return { draft: firstDraft, recent_runs: [activeRun] };
      }
      if (operation === "workflow.run.read") {
        runReadCount += 1;
        return {
          run: activeRun,
          definition: firstDraft.definition,
          steps: [],
          last_sequence: 1,
        };
      }
      if (operation === "workflow.run.events") {
        eventPollCount += 1;
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => {
              abortedEvents += 1;
              reject(new DOMException("aborted", "AbortError"));
            },
            { once: true },
          );
        });
      }
      if (operation === "simulation.status") return { state: "running" };
      if (operation === "simulation.devices") {
        return { devices: [], cameras: [] };
      }
      throw new Error(`Unexpected operation ${operation}`);
    },
  );

  await render();
  await act(async () => {
    await controller.run.select(runId);
  });
  expect(runReadCount).toBe(1);
  expect(eventPollCount).toBe(1);

  const callsBeforeOffline = fixture.call.mock.calls.length;
  await act(async () => {
    accessStore.update({
      ...accessStore.getSnapshot(),
      deviceOnline: false,
    });
    await Promise.resolve();
  });
  expect(abortedEvents).toBe(1);
  expect(controller.run.error).toBeNull();
  await act(async () => {
    expect(await controller.run.select(runId)).toBe(false);
    expect(await controller.run.recover()).toBe(false);
  });
  expect(fixture.call.mock.calls.length).toBe(callsBeforeOffline);

  await act(async () => {
    accessStore.update({
      ...accessStore.getSnapshot(),
      deviceOnline: true,
    });
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(runReadCount).toBeGreaterThanOrEqual(2);
  expect(eventPollCount).toBeGreaterThanOrEqual(2);
});

it("preserves the saved draft on manager demotion during an open new-draft guard and unblocks close guard offline", async () => {
  const accessStore = new ClientModuleAccessStore({
    mode: "shared",
    role: "manager",
    isOwner: false,
    canOperate: true,
    canManage: true,
    shareId,
    deviceOnline: true,
  });
  context = createWorkflowContext(sharedScopeId(shareId), accessStore.context);
  props = {
    ...props,
    address: workflowAddress(sharedScope, firstId),
  };
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") {
      return {
        drafts: [
          { id: firstId, revision: 1, title: "First", updated_at: 10 },
        ],
      };
    }
    if (operation === "workflow.read") {
      return { draft: firstDraft, recent_runs: [] };
    }
    if (operation === "simulation.status") return { state: "running" };
    if (operation === "simulation.devices") {
      return { devices: [], cameras: [] };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });

  await render();
  await act(async () => {
    controller.change({ ...firstDraft.definition, title: "Unsaved edit" });
  });
  expect(controller.dirty).toBe(true);
  expect(closeGuard).toBeDefined();

  let newDraftPromise!: Promise<boolean>;
  await act(async () => {
    newDraftPromise = controller.select(undefined);
    await Promise.resolve();
  });
  expect(controller.pendingSelection?.kind).toBe("new");

  await act(async () => {
    accessStore.update({
      ...accessStore.getSnapshot(),
      role: "operator",
      canManage: false,
    });
    await Promise.resolve();
  });
  expect(await newDraftPromise).toBe(false);
  expect(controller.saved?.id).toBe(firstId);
  expect(controller.definition.title).toBe("First");
  expect(controller.dirty).toBe(false);

  await act(async () => {
    accessStore.update({
      ...accessStore.getSnapshot(),
      role: "manager",
      canManage: true,
    });
    await Promise.resolve();
  });
  await act(async () => {
    controller.change({ ...firstDraft.definition, title: "Dirty before offline" });
  });
  expect(closeGuard).toBeDefined();
  let closePromise!: Promise<boolean>;
  await act(async () => {
    closePromise = closeGuard!();
    await Promise.resolve();
  });
  expect(controller.closeRequested).toBe(true);

  await act(async () => {
    accessStore.update({
      ...accessStore.getSnapshot(),
      deviceOnline: false,
    });
    await Promise.resolve();
  });
  expect(await closePromise).toBe(true);
  expect(controller.closeRequested).toBe(false);
  expect(closeGuard).toBeUndefined();
});
