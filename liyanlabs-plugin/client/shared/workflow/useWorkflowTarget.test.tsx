import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import type { Draft } from "./contract";
import type { WorkflowExecutionTarget } from "./executionTarget";
import { useWorkflow, type WorkflowSource } from "./useWorkflow";

const installationId = "11111111-1111-4111-8111-111111111111";
const workflowId = "22222222-2222-4222-8222-222222222222";
const fixture = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../runtime", () => ({ useOpenSDL: () => context }));
const context = {
  installationId,
  scopeId: personalScopeId(installationId),
  access: createPersonalClientModuleAccess(),
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

const savedDraft: Draft = {
  id: workflowId,
  revision: 1,
  definition_digest: "digest-1",
  definition: { title: "Saved Workflow", steps: [] },
  updated_at: 1,
};

let root: Root;
let controller: ReturnType<typeof useWorkflow>;
let source: WorkflowSource;
let executionTarget: WorkflowExecutionTarget;

function Harness() {
  controller = useWorkflow(source, executionTarget);
  return null;
}

async function render() {
  await act(async () => {
    root.render(<Harness />);
  });
}

beforeEach(() => {
  fixture.call.mockReset();
  source = { kind: "embedded", active: true };
  executionTarget = {
    target: "simulation",
    hasPhysical: false,
    canSwitchTarget: false,
    laboratoryName: null,
    ready: false,
    simulationStopped: false,
    runtimeStatusKey: "pending:simulation:0:0",
  };
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
});

it("defers target RPCs while pending and refreshes availability when runtimeStatusKey or target changes", async () => {
  let simulationState = "stopped";
  fixture.call.mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") {
      return {
        drafts: [
          {
            id: workflowId,
            revision: 1,
            title: "Saved Workflow",
            updated_at: 1,
          },
        ],
      };
    }
    if (operation === "workflow.read") {
      return { draft: savedDraft, recent_runs: [] };
    }
    if (operation === "runtime.status") return { state: "running" };
    if (operation === "devices.list") return { devices: [], cameras: [] };
    if (operation === "simulation.status") {
      return { state: simulationState };
    }
    if (operation === "simulation.devices") {
      return {
        devices: [
          {
            device_id: "sim:other",
            device_type: "pump",
            online: true,
            actions: [],
            last_status: null,
          },
        ],
        cameras: [],
      };
    }
    if (operation === "workflow.check") {
      return {
        workflow_id: workflowId,
        revision: 1,
        definition_digest: "d",
        execution_digest: "e",
        definition: savedDraft.definition,
        issues: [],
      };
    }
    throw new Error(`Unexpected operation ${operation}`);
  });

  await render();
  expect(controller.labAvailable).toBeNull();
  expect(
    fixture.call.mock.calls.some(
      ([operation]) =>
        operation === "simulation.status" ||
        operation === "simulation.devices" ||
        operation === "runtime.status",
    ),
  ).toBe(false);

  executionTarget = {
    target: "laboratory",
    hasPhysical: true,
    canSwitchTarget: true,
    laboratoryName: "Lab 1",
    ready: true,
    simulationStopped: false,
    runtimeStatusKey: "ready:laboratory:1:0",
  };
  await render();
  expect(controller.target).toBe("laboratory");
  expect(controller.labAvailable).toBe(true);
  expect(controller.saved?.id).toBe(workflowId);
  expect(
    fixture.call.mock.calls.some(
      ([operation]) => operation === "runtime.status",
    ),
  ).toBe(true);

  simulationState = "stopped";
  executionTarget = {
    target: "simulation",
    hasPhysical: true,
    canSwitchTarget: true,
    laboratoryName: "Lab 1",
    ready: true,
    simulationStopped: true,
    runtimeStatusKey: "ready:simulation:1:0",
  };
  await render();
  expect(controller.labAvailable).toBe(false);

  simulationState = "running";
  executionTarget = {
    target: "simulation",
    hasPhysical: true,
    canSwitchTarget: true,
    laboratoryName: "Lab 1",
    ready: true,
    simulationStopped: false,
    runtimeStatusKey: "ready:simulation:1:1",
  };
  await render();
  expect(controller.labAvailable).toBe(true);
  await act(() => controller.checkDraft());
  expect(
    fixture.call.mock.calls.some(
      ([operation]) => operation === "workflow.check",
    ),
  ).toBe(true);
});
