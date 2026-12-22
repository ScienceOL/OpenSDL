import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
const roots = new Set<Root>();
function cleanup() {
  for (const root of roots) act(() => root.unmount());
  roots.clear();
}
function renderHook<T>(hook: () => T) {
  const result = { current: undefined as T };
  function Probe() {
    result.current = hook();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.add(root);
  const rerender = () => act(() => root.render(<Probe />));
  rerender();
  return {
    result,
    rerender,
    unmount: () => {
      act(() => root.unmount());
      roots.delete(root);
    },
  };
}
import { afterEach, expect, it, vi } from "vitest";
import { ClientModuleConfirmationCancelled } from "@liyanlabs/plugin-sdk";
import { createTestClientModuleHarness } from "../__fixtures__/clientModuleContextFixture";
import { useWorkflowRun } from "./useWorkflowRun";
import { useStepEditor } from "./useStepEditor";
import type { Check, RunSnapshot, WorkflowStep } from "./contract";
import type { workflowService } from "./service";

afterEach(cleanup);
const ignoreRun = () => {};
const id = "22222222-2222-4222-8222-222222222222";
const personalContext = createTestClientModuleHarness({
  installationId: "11111111-1111-4111-8111-111111111111",
}).context;
const definition = {
  title: "frozen",
  steps: [
    {
      id,
      label: "review",
      kind: "manual_confirm" as const,
      prompt: "Continue?",
    },
  ],
};
const check: Check = {
  workflow_id: id,
  revision: 1,
  definition_digest: "d",
  execution_digest: "e",
  definition,
  issues: [],
  runtime_epoch: 1,
  expires_at: 100,
};
const snapshot = (runId: string): RunSnapshot => ({
  run: {
    id: runId,
    workflow_id: id,
    workflow_revision: 1,
    revision: 1,
    definition_digest: "d",
    runtime_epoch: 1,
    status: "awaiting_confirmation",
    current_step_id: id,
    created_at: 1,
    updated_at: 1,
  },
  definition,
  steps: [{ step_id: id, position: 0, status: "awaiting_confirmation" }],
  last_sequence: 1,
});
function fixture() {
  return {
    start: vi.fn(),
    run: vi.fn(),
    events: vi.fn(
      (_id: string, _after: number, signal: AbortSignal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    ),
    confirm: vi.fn(),
    stop: vi.fn(),
  };
}
it("retains exact uncertain admission and resolves by reading without replay", async () => {
  const api = fixture();
  api.start.mockRejectedValue(new TypeError("network"));
  const { result } = renderHook(() =>
    useWorkflowRun(
      api as unknown as ReturnType<typeof workflowService>,
      ignoreRun,
      personalContext,
    ),
  );
  await act(() => result.current.start(check));
  const body = api.start.mock.calls[0][0];
  expect(result.current.attempt).toBe(body);
  expect(body.definition).toBe(check.definition);
  await act(() => result.current.start(check));
  expect(api.start).toHaveBeenCalledOnce();
  api.run.mockRejectedValueOnce({ detail: "workflow_not_found" });
  await act(() => result.current.recover());
  expect(result.current.attempt?.run_id).toBe(body.run_id);
  api.run.mockResolvedValue(snapshot(body.run_id));
  await act(() => result.current.recover());
  expect(api.run).toHaveBeenLastCalledWith(
    body.run_id,
    expect.any(AbortSignal),
  );
  expect(result.current.attempt).toBeNull();
  expect(api.start).toHaveBeenCalledOnce();
  expect(api.events).toHaveBeenCalledTimes(1);
});
it("known host decline permits a new reviewed attempt; unmount never stops", async () => {
  const api = fixture();
  api.start.mockRejectedValue(new ClientModuleConfirmationCancelled());
  const { result, unmount } = renderHook(() =>
    useWorkflowRun(
      api as unknown as ReturnType<typeof workflowService>,
      ignoreRun,
      personalContext,
    ),
  );
  await act(() => result.current.start(check));
  expect(result.current.attempt).toBeNull();
  await act(() => result.current.start(check));
  expect(api.start.mock.calls[0][0].run_id).not.toBe(
    api.start.mock.calls[1][0].run_id,
  );
  api.run.mockResolvedValue(snapshot(id));
  await act(() => result.current.select(id));
  const signal = api.events.mock.calls[0][2];
  unmount();
  expect(signal.aborted).toBe(true);
  expect(api.stop).not.toHaveBeenCalled();
});
it("ignores a stale selected-run read and uses exact manual revision", async () => {
  const api = fixture();
  let resolve!: (value: RunSnapshot) => void;
  api.run
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce(snapshot("new"));
  api.confirm.mockResolvedValue({
    ...snapshot("new").run,
    revision: 2,
    status: "running",
  });
  const { result } = renderHook(() =>
    useWorkflowRun(
      api as unknown as ReturnType<typeof workflowService>,
      ignoreRun,
      personalContext,
    ),
  );
  let old!: Promise<boolean>;
  act(() => {
    old = result.current.select("old");
  });
  await act(() => result.current.select("new"));
  await act(async () => {
    resolve(snapshot("old"));
    await old;
  });
  expect(result.current.snapshot?.run.id).toBe("new");
  await act(() => result.current.control("confirm"));
  expect(api.confirm.mock.calls[0][0]).toMatchObject({
    run: { id: "new", current_step_id: id, revision: 1 },
    definition,
  });
});
it("drains terminal incremental events then stops polling without another snapshot", async () => {
  const api = fixture();
  api.run.mockResolvedValue(snapshot(id));
  api.events.mockResolvedValueOnce({
    events: [
      {
        sequence: 2,
        at: 2,
        run_revision: 2,
        run_status: "succeeded",
        step: { step_id: id, position: 0, status: "succeeded", finished_at: 2 },
      },
    ],
    next_sequence: 2,
  } as never);
  const { result } = renderHook(() =>
    useWorkflowRun(
      api as unknown as ReturnType<typeof workflowService>,
      ignoreRun,
      personalContext,
    ),
  );
  await act(() => result.current.select(id));
  expect(result.current.snapshot?.run.status).toBe("succeeded");
  expect(api.events).toHaveBeenCalledOnce();
  expect(api.run).toHaveBeenCalledOnce();
});
it("retains invalid JSON and numeric input while only committing finite typed params", () => {
  const step: WorkflowStep = {
    id,
    label: "",
    kind: "device_action",
    device_id: "d",
    action: "a",
    params: { speed: 1, enabled: false },
    completion: "dispatch",
    timeout_s: 20,
  };
  const change = vi.fn(),
    mark = vi.fn();
  const devices = [
    {
      device_id: "d",
      device_type: "test",
      description: "",
      online: true,
      last_status: null,
      actions: [
        {
          name: "a",
          description: "",
          params_schema: {
            type: "object",
            properties: {
              speed: { type: "number" },
              enabled: { type: "boolean" },
            },
          },
        },
      ],
    },
  ];
  const { result, rerender } = renderHook(() => {
    const [current, setCurrent] = useState<WorkflowStep>(step);
    return useStepEditor(
      current,
      devices,
      (next) => {
        setCurrent(next);
        change(next);
      },
      mark,
    );
  });
  act(() => result.current.field("enabled", "true"));
  expect(change).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: { speed: 1, enabled: true } }),
  );
  act(() => result.current.switchMode());
  act(() => result.current.editParams("{bad"));
  rerender();
  expect(result.current.text("params", "{}")).toBe("{bad");
  expect(mark).toHaveBeenLastCalledWith(`${id}:params`, false);
  act(() => result.current.switchMode());
  expect(result.current.advanced).toBe(true);
  expect(result.current.text("params", "{}")).toBe("{bad");
  act(() => result.current.number("timeout_s", "1e"));
  expect(result.current.text("timeout_s", "20")).toBe("1e");
});
