import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ClientModuleConfirmationCancelled,
  type CapsuleExtensionProps,
} from "@liyanlabs/plugin-sdk";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import { useWorkflow } from "./useWorkflow";
import { workflowAddress } from "./resources";
import type { Draft, DraftRead, Events, Run, RunSnapshot } from "./contract";
const installation = "11111111-1111-4111-8111-111111111111";
const personalScope = {
  mode: "personal" as const,
  installationId: installation,
};
const id = "22222222-2222-4222-8222-222222222222";
const fixture = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../runtime", () => ({ useOpenSDL: () => context }));
const context = {
  installationId: installation,
  scopeId: personalScopeId(installation),
  access: createPersonalClientModuleAccess(),
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};
let root: Root, value: ReturnType<typeof useWorkflow>;
let guard: () => Promise<boolean>;
const changeAddress = vi.fn();
let props: CapsuleExtensionProps;
const draft: Draft = {
  id,
  revision: 1,
  definition_digest: "d",
  definition: { title: "saved", steps: [] },
  updated_at: 1,
};
function Harness() {
  value = useWorkflow({ kind: "dock", props });
  return null;
}
beforeEach(() => {
  fixture.call.mockReset().mockImplementation(async (operation: string) => {
    if (operation === "workflow.list") return { drafts: [] };
    if (operation === "workflow.read") return { draft, recent_runs: [] };
    if (operation === "simulation.devices")
      throw { detail: "workflow_unavailable" };
    throw new Error(`Unexpected operation ${operation}`);
  });
  changeAddress.mockReset();
  props = {
    address: workflowAddress(personalScope),
    active: true,
    visible: true,
    sessionId: "s",
    projectId: null,
    onAddressChange: changeAddress,
    registerCloseGuard: (callback) => {
      guard = callback;
      return () => {};
    },
  };
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));
async function render() {
  await act(() => root.render(<Harness />));
}
it.each(["stopped", "running"])(
  "uses runtime status %s independently of an empty device inventory",
  async (state) => {
    fixture.call.mockImplementation(async (operation) => {
      if (operation === "workflow.list") return { drafts: [] };
      if (operation === "simulation.status") return { state };
      if (operation === "simulation.devices")
        return { devices: [], cameras: [] };
      throw new Error(`Unexpected operation ${operation}`);
    });
    await render();
    expect(value.labAvailable).toBe(state === "running");
    expect(value.devices).toEqual([]);
    expect(
      fixture.call.mock.calls.some(([op]) => op === "simulation.status"),
    ).toBe(true);
  },
);
it("shows canonical runtime status without waiting for the independent inventory", async () => {
  let finishInventory!: (value: { devices: []; cameras: [] }) => void;
  fixture.call.mockImplementation(async (operation) => {
    if (operation === "workflow.list") return { drafts: [] };
    if (operation === "simulation.status") return { state: "running" };
    if (operation === "simulation.devices")
      return new Promise((resolve) => {
        finishInventory = resolve;
      });
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  expect(value.labAvailable).toBe(true);
  await act(() => finishInventory({ devices: [], cameras: [] }));
});
it("clears a previously connected lab after Check reports unavailable", async () => {
  props = { ...props, address: workflowAddress(personalScope, id) };
  fixture.call.mockImplementation(async (operation) => {
    if (operation === "workflow.list") return { drafts: [] };
    if (operation === "workflow.read") return { draft, recent_runs: [] };
    if (operation === "simulation.status") return { state: "running" };
    if (operation === "simulation.devices") return { devices: [], cameras: [] };
    throw { detail: "workflow_unavailable" };
  });
  await render();
  expect(value.labAvailable).toBe(true);
  let finishStatus!: (status: { state: string }) => void;
  const call = fixture.call.getMockImplementation()!;
  fixture.call.mockImplementation((operation, ...args) =>
    operation === "simulation.status"
      ? new Promise((resolve) => {
          finishStatus = resolve;
        })
      : call(operation, ...args),
  );
  let refreshing!: Promise<void>;
  act(() => {
    refreshing = value.refreshDevices();
  });
  await act(() => value.checkDraft());
  await act(async () => {
    finishStatus({ state: "running" });
    await refreshing;
  });
  expect(value.error).toBe("workflow_unavailable");
  expect(value.labAvailable).toBe(false);
  expect(value.check).toBeNull();
});
it.each([false, true])(
  "updates only the saved draft summary (existing=%s)",
  async (existing) => {
    const untouched = {
      id: "33333333-3333-4333-8333-333333333333",
      revision: 4,
      title: "other",
      updated_at: 2,
    };
    const old = { id, revision: 1, title: "old", updated_at: 1 };
    const cursor = { id: untouched.id, updated_at: 2 };
    fixture.call.mockImplementation(async (operation, args) => {
      if (operation === "workflow.list")
        return {
          drafts: existing ? [old, untouched] : [untouched],
          next_before: cursor,
        };
      if (operation === "workflow.read") {
        const summary = args.workflow_id === id ? old : untouched;
        return {
          draft: {
            id: summary.id,
            revision: summary.revision,
            definition_digest: "d",
            definition: { title: summary.title, steps: [] },
            updated_at: summary.updated_at,
          },
          recent_runs: [],
        };
      }
      if (operation === "workflow.save")
        return {
          ...draft,
          revision: 2,
          updated_at: 3,
          definition: args.definition,
        };
      if (operation === "simulation.status") return { state: "stopped" };
      if (operation === "simulation.devices")
        return { devices: [], cameras: [] };
      throw new Error(`Unexpected operation ${operation}`);
    });
    await render();
    if (!existing) {
      await act(() => value.select());
    }
    const listCalls = fixture.call.mock.calls.filter(
      ([op]) => op === "workflow.list",
    ).length;
    act(() => value.change({ title: "renamed", steps: [] }));
    await act(() => value.save());
    expect(value.error).toBeNull();
    expect(value.page.drafts.find((row) => row.id === id)).toEqual({
      id,
      revision: 2,
      title: "renamed",
      updated_at: 3,
    });
    expect(value.page.drafts.filter((row) => row.id === id)).toHaveLength(1);
    expect(value.page.drafts.find((row) => row.id === untouched.id)).toBe(
      untouched,
    );
    expect(value.page.next_before).toBe(cursor);
    expect(
      fixture.call.mock.calls.filter(([op]) => op === "workflow.list"),
    ).toHaveLength(listCalls);
  },
);
it("saves offline-source incomplete drafts, uses CAS, changes locator only on success", async () => {
  await render();
  expect(value.labAvailable).toBe(false);
  act(() => value.change({ title: "new", steps: [] }));
  fixture.call.mockImplementation(async (operation, args) => {
    if (operation === "workflow.save")
      return { ...draft, definition: args.definition };
    throw new Error("unexpected");
  });
  await act(() => value.save());
  expect(fixture.call).toHaveBeenLastCalledWith(
    "workflow.save",
    { definition: { title: "new", steps: [] } },
    { signal: undefined },
  );
  expect(changeAddress).toHaveBeenLastCalledWith(
    workflowAddress(personalScope, id),
  );
  act(() => value.change({ title: "edited", steps: [] }));
  fixture.call.mockRejectedValue({ detail: "workflow_conflict" });
  changeAddress.mockClear();
  await act(() => value.save());
  expect(fixture.call).toHaveBeenLastCalledWith(
    "workflow.save",
    expect.objectContaining({ workflow_id: id, expected_revision: 1 }),
    { signal: undefined },
  );
  expect(value.definition.title).toBe("edited");
  expect(value.dirty).toBe(true);
  expect(changeAddress).not.toHaveBeenCalled();
  expect(
    fixture.call.mock.calls.every(
      ([operation]) => !operation.endsWith(".command"),
    ),
  ).toBe(true);
});
it("guards selection with cancel, failed save and explicit discard while retaining input on tab switch", async () => {
  await render();
  act(() => value.change({ title: "keep me", steps: [] }));
  let close!: Promise<boolean>;
  act(() => {
    close = guard();
  });
  expect(value.closeRequested).toBe(true);
  await act(() => value.resolveClose("cancel"));
  expect(await close).toBe(false);
  props = { ...props, active: false };
  await render();
  props = { ...props, active: true };
  await render();
  expect(value.definition.title).toBe("keep me");
  fixture.call.mockRejectedValue({ detail: "workflow_conflict" });
  act(() => {
    close = guard();
  });
  await act(() => value.resolveClose("save"));
  expect(value.closeRequested).toBe(true);
  expect(value.definition.title).toBe("keep me");
  await act(() => value.resolveClose("discard"));
  expect(await close).toBe(true);
  expect(value.dirty).toBe(false);
});
it("invalidates the previous check when editing and updates locator after explicit selection", async () => {
  props = { ...props, address: workflowAddress(personalScope, id) };
  await render();
  const checked = {
    workflow_id: id,
    revision: 1,
    definition_digest: "d",
    execution_digest: "e",
    definition: draft.definition,
    issues: [],
    runtime_epoch: 1,
    expires_at: 99,
  };
  fixture.call.mockResolvedValueOnce(checked);
  await act(() => value.checkDraft());
  act(() => value.change({ title: "later", steps: [] }));
  expect(value.check).toBeNull();
  let selected!: Promise<boolean>;
  act(() => {
    selected = value.select();
  });
  await act(async () => {
    await value.resolveClose("discard");
    await selected;
  });
  expect(changeAddress).toHaveBeenLastCalledWith(
    workflowAddress(personalScope),
  );
});

const otherId = "33333333-3333-4333-8333-333333333333";
function deferredRead() {
  let resolve!: (value: { draft: Draft; recent_runs: [] }) => void;
  const promise = new Promise<{ draft: Draft; recent_runs: [] }>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
it.each([otherId, undefined])(
  "only accepts the latest selection %s sharing one dirty prompt",
  async (target) => {
    await render();
    const read = deferredRead();
    fixture.call.mockReturnValue(read.promise);
    act(() => value.change({ title: "unsaved", steps: [] }));
    let first!: Promise<boolean>, second!: Promise<boolean>;
    act(() => {
      first = value.select(id);
      second = value.select(target);
    });
    await act(() => value.resolveClose("discard"));
    const calls = fixture.call.mock.calls.filter(
      ([operation]) => operation === "workflow.read",
    );
    expect(calls.map(([, args]) => args.workflow_id)).toEqual(
      target ? [target] : [],
    );
    await act(async () => {
      if (target)
        read.resolve({ draft: { ...draft, id: target }, recent_runs: [] });
      await Promise.all([first, second]);
    });
    expect(changeAddress).toHaveBeenCalledExactlyOnceWith(
      workflowAddress(personalScope, target),
    );
  },
);
it("ignores an aborted older read after the accepted draft has new edits", async () => {
  await render();
  const firstRead = deferredRead(),
    secondRead = deferredRead();
  fixture.call
    .mockReturnValueOnce(firstRead.promise)
    .mockReturnValueOnce(secondRead.promise);
  let first!: Promise<boolean>, second!: Promise<boolean>;
  await act(async () => {
    first = value.select(id);
  });
  await act(async () => {
    second = value.select(otherId);
  });
  const reads = fixture.call.mock.calls.filter(
    ([operation]) => operation === "workflow.read",
  );
  expect(reads).toHaveLength(2);
  expect(reads[0][2].signal.aborted).toBe(true);
  await act(async () => {
    secondRead.resolve({ draft: { ...draft, id: otherId }, recent_runs: [] });
    await second;
  });
  expect(value.busy).toBe(false);
  act(() => value.change({ title: "B new unsaved edit", steps: [] }));
  await act(async () => {
    firstRead.resolve({ draft, recent_runs: [] });
    await first;
  });
  expect(value.definition.title).toBe("B new unsaved edit");
  expect(value.dirty).toBe(true);
  expect(changeAddress).toHaveBeenCalledExactlyOnceWith(
    workflowAddress(personalScope, otherId),
  );
});
it("an older read settlement cannot clear a newer selection's busy state", async () => {
  await render();
  const firstRead = deferredRead(),
    secondRead = deferredRead();
  fixture.call
    .mockReturnValueOnce(firstRead.promise)
    .mockReturnValueOnce(secondRead.promise);
  let first!: Promise<boolean>, second!: Promise<boolean>;
  await act(async () => {
    first = value.select(id);
  });
  await act(async () => {
    second = value.select(otherId);
  });
  await act(async () => {
    firstRead.resolve({ draft, recent_runs: [] });
    await first;
  });
  expect(value.busy).toBe(true);
  expect(changeAddress).not.toHaveBeenCalled();
  await act(async () => {
    secondRead.resolve({ draft: { ...draft, id: otherId }, recent_runs: [] });
    await second;
  });
  expect(value.busy).toBe(false);
});

it("New supersedes an outstanding read without accepting its late result", async () => {
  await render();
  const read = deferredRead();
  fixture.call.mockReturnValueOnce(read.promise);
  let selected!: Promise<boolean>;
  await act(async () => {
    selected = value.select(id);
  });
  await act(() => value.select());
  act(() => value.change({ title: "new draft input", steps: [] }));
  await act(async () => {
    read.resolve({ draft, recent_runs: [] });
    await selected;
  });
  expect(value.definition.title).toBe("new draft input");
  expect(value.dirty).toBe(true);
  expect(changeAddress).toHaveBeenCalledExactlyOnceWith(
    workflowAddress(personalScope),
  );
});
it("does not supersede an in-flight save from the selection prompt", async () => {
  await render();
  act(() => value.change({ title: "save me", steps: [] }));
  let selected!: Promise<boolean>, saving!: Promise<void>;
  let finishSave!: (draft: Draft) => void;
  fixture.call.mockReturnValueOnce(
    new Promise<Draft>((resolve) => {
      finishSave = resolve;
    }),
  );
  act(() => {
    selected = value.select(id);
  });
  act(() => {
    saving = value.resolveClose("save");
  });
  await act(() => value.select(otherId));
  expect(value.busy).toBe(true);
  fixture.call.mockResolvedValueOnce({ draft, recent_runs: [] });
  await act(async () => {
    finishSave({ ...draft, definition: { title: "save me", steps: [] } });
    await saving;
    await selected;
  });
  const reads = fixture.call.mock.calls.filter(
    ([operation]) => operation === "workflow.read",
  );
  expect(reads.map(([, args]) => args.workflow_id)).toEqual([id]);
});

it("rechecks exclusive I/O after awaiting a clean close guard", async () => {
  await render();
  let finishSave!: (draft: Draft) => void;
  fixture.call.mockReturnValueOnce(
    new Promise<Draft>((resolve) => {
      finishSave = resolve;
    }),
  );
  let selecting!: Promise<boolean>, saving!: Promise<Draft | null>;
  act(() => {
    selecting = value.select(id);
    saving = value.save();
  });
  await act(() => selecting);
  expect(value.busy).toBe(true);
  expect(
    fixture.call.mock.calls.filter(([op]) => op === "workflow.read"),
  ).toHaveLength(0);
  await act(async () => {
    finishSave(draft);
    await saving;
  });
  expect(value.busy).toBe(false);
});

it("reloads an externally saved draft summary after a conflict without replacing the page", async () => {
  const untouched = { id: otherId, revision: 4, title: "other", updated_at: 2 };
  const cursor = { id: otherId, updated_at: 2 };
  let latest = draft;
  fixture.call.mockImplementation(async (operation) => {
    if (operation === "workflow.list")
      return {
        drafts: [{ id, revision: 1, title: "saved", updated_at: 1 }, untouched],
        next_before: cursor,
      };
    if (operation === "workflow.read")
      return { draft: latest, recent_runs: [] };
    if (operation === "workflow.save") throw { detail: "workflow_conflict" };
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "simulation.devices") return { devices: [], cameras: [] };
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  await act(() => value.select(id));
  act(() => value.change({ title: "local edit", steps: [] }));
  latest = {
    ...draft,
    revision: 2,
    updated_at: 3,
    definition: { title: "model edit", steps: [] },
  };
  await act(() => value.save());
  expect(value.definition.title).toBe("local edit");
  expect(value.page.drafts[0].title).toBe("saved");
  let reload!: Promise<boolean>;
  act(() => {
    reload = value.select(id);
  });
  await act(async () => {
    await value.resolveClose("discard");
    await reload;
  });
  expect(value.saved?.revision).toBe(2);
  expect(value.page.drafts).toEqual([
    { id, revision: 2, title: "model edit", updated_at: 3 },
    untouched,
  ]);
  expect(value.page.drafts[1]).toBe(untouched);
  expect(value.page.next_before).toBe(cursor);
  expect(
    fixture.call.mock.calls.filter(([op]) => op === "workflow.list"),
  ).toHaveLength(1);
});

it.each(["succeeded", "failed", "interrupted"] as const)(
  "keeps recent runs current through confirm and %s events without rereading history",
  async (status) => {
    props = { ...props, address: workflowAddress(personalScope, id) };
    const waiting: Run = {
      id: "run",
      workflow_id: id,
      workflow_revision: 1,
      revision: 1,
      definition_digest: "d",
      runtime_epoch: 1,
      status: "awaiting_confirmation",
      current_step_id: "step",
      created_at: 1,
      updated_at: 1,
    };
    const untouched: Run = { ...waiting, id: "other-run", status: "succeeded" };
    const snapshot: RunSnapshot = {
      run: waiting,
      definition: {
        ...draft.definition,
        steps: [
          {
            id: waiting.current_step_id ?? "manual",
            kind: "manual_confirm",
            label: "Review",
            prompt: "Ready?",
          },
        ],
      },
      steps: [],
      last_sequence: 1,
    };
    let finishEvents!: (page: Events) => void;
    let finishRead!: (read: DraftRead) => void;
    let reads = 0;
    fixture.call.mockImplementation(async (operation) => {
      if (operation === "workflow.list") return { drafts: [] };
      if (operation === "workflow.read") {
        if (++reads === 1) return { draft, recent_runs: [waiting, untouched] };
        return new Promise<DraftRead>((resolve) => {
          finishRead = resolve;
        });
      }
      if (operation === "workflow.run.read") return snapshot;
      if (operation === "workflow.run.events")
        return new Promise<Events>((resolve) => {
          finishEvents = resolve;
        });
      if (operation === "workflow.confirm")
        return { ...waiting, revision: 2, status: "running", updated_at: 2 };
      if (operation === "simulation.status") return { state: "running" };
      if (operation === "simulation.devices")
        return { devices: [], cameras: [] };
      throw new Error(`Unexpected operation ${operation}`);
    });
    await render();
    await act(() => value.run.select(waiting.id));
    await act(() => value.run.control("confirm"));
    expect(value.recent[0].status).toBe("running");
    let reloading!: Promise<boolean>;
    await act(async () => {
      reloading = value.select(id);
    });
    await act(async () =>
      finishEvents({
        events: [
          { sequence: 2, run_revision: 2, at: 2, run_status: "running" },
          { sequence: 3, run_revision: 3, at: 3, run_status: status },
        ],
        next_sequence: 3,
      }),
    );
    expect(value.recent[0]).toBe(value.run.snapshot?.run);
    expect(value.recent[0]).toMatchObject({
      status,
      revision: 3,
      finished_at: 3,
    });
    expect(value.recent[1]).toBe(untouched);
    await act(async () => {
      finishRead({ draft, recent_runs: [waiting, untouched] });
      await reloading;
    });
    expect(value.recent[0]).toBe(value.run.snapshot?.run);
    expect(value.recent[0].status).toBe(status);
    expect(
      fixture.call.mock.calls.filter(([op]) =>
        ["workflow.list", "workflow.read", "workflow.run.read"].includes(op),
      ),
    ).toHaveLength(4);
  },
);

it("shows the durable start receipt even when its snapshot read fails, then updates stop in place", async () => {
  props = { ...props, address: workflowAddress(personalScope, id) };
  let started!: Run;
  let reads = 0;
  fixture.call.mockImplementation(async (operation, args) => {
    if (operation === "workflow.list") return { drafts: [] };
    if (operation === "workflow.read") return { draft, recent_runs: [] };
    if (operation === "workflow.start")
      return (started = {
        id: args.run_id,
        workflow_id: id,
        workflow_revision: 1,
        revision: 1,
        definition_digest: "d",
        runtime_epoch: 1,
        status: "running",
        created_at: 1,
        updated_at: 1,
      });
    if (operation === "workflow.run.read") {
      if (++reads === 1) throw { detail: "workflow_unavailable" };
      return {
        run: started,
        definition: draft.definition,
        steps: [],
        last_sequence: 1,
      };
    }
    if (operation === "workflow.run.events") return new Promise(() => {});
    if (operation === "workflow.stop")
      return {
        ...started,
        revision: 2,
        status: "stopped",
        updated_at: 2,
        finished_at: 2,
      };
    if (operation === "simulation.status") return { state: "running" };
    if (operation === "simulation.devices") return { devices: [], cameras: [] };
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  await act(() =>
    value.run.start({
      workflow_id: id,
      revision: 1,
      definition_digest: "d",
      execution_digest: "e",
      definition: draft.definition,
      issues: [],
      runtime_epoch: 1,
      expires_at: 100,
    }),
  );
  expect(value.recent).toEqual([started]);
  await act(() => value.run.recover());
  await act(() => value.run.control("stop"));
  expect(value.recent).toHaveLength(1);
  expect(value.recent[0]).toMatchObject({
    id: started.id,
    status: "stopped",
    revision: 2,
  });
  expect(
    fixture.call.mock.calls.filter(([op]) => op === "workflow.start"),
  ).toHaveLength(1);
});

it("auto-loads the newest draft on home and keeps explicit new drafts blank across tab switches", async () => {
  const newestDraft: Draft = {
    id,
    revision: 1,
    definition_digest: "d",
    definition: {
      title: "台面标定 S1",
      steps: [
        { id: "step-1", kind: "wait_duration", label: "Wait", duration_s: 5 },
      ],
    },
    updated_at: 10,
  };
  fixture.call.mockImplementation(async (operation) => {
    if (operation === "workflow.list") {
      return {
        drafts: [{ id, revision: 1, title: "台面标定 S1", updated_at: 10 }],
      };
    }
    if (operation === "workflow.read") {
      return { draft: newestDraft, recent_runs: [] };
    }
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "simulation.devices") return { devices: [], cameras: [] };
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  expect(value.saved?.id).toBe(id);
  expect(value.definition.title).toBe("台面标定 S1");
  expect(changeAddress).toHaveBeenCalledWith(
    workflowAddress(personalScope, id),
  );

  await act(async () => {
    const switched = await value.select();
    expect(switched).toBe(true);
  });
  expect(value.saved).toBeUndefined();
  expect(value.definition).toEqual({ title: "", steps: [] });

  props = { ...props, active: false };
  await render();
  props = { ...props, active: true };
  await render();
  expect(value.saved).toBeUndefined();
  expect(value.definition).toEqual({ title: "", steps: [] });
});

it("switches to a historical draft after saving dirty changes without address-update races", async () => {
  const historicalDraft: Draft = {
    id: otherId,
    revision: 1,
    definition_digest: "h",
    definition: {
      title: "台面标定 S1",
      steps: [
        { id: "step-1", kind: "wait_duration", label: "Check", duration_s: 2 },
      ],
    },
    updated_at: 5,
  };
  const newlySavedDraft: Draft = {
    id,
    revision: 1,
    definition_digest: "n",
    definition: {
      title: "Temp draft",
      steps: [
        { id: "step-2", kind: "wait_duration", label: "Temp", duration_s: 1 },
      ],
    },
    updated_at: 10,
  };
  props = {
    ...props,
    onAddressChange: (nextAddress: string) => {
      changeAddress(nextAddress);
      props = { ...props, address: nextAddress };
      root.render(<Harness />);
    },
  };
  fixture.call.mockImplementation(async (operation, args) => {
    if (operation === "workflow.list") {
      return {
        drafts: [
          { id: otherId, revision: 1, title: "台面标定 S1", updated_at: 5 },
        ],
      };
    }
    if (operation === "workflow.read") {
      return {
        draft: args.workflow_id === otherId ? historicalDraft : newlySavedDraft,
        recent_runs: [],
      };
    }
    if (operation === "workflow.save") {
      return { ...newlySavedDraft, definition: args.definition };
    }
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "simulation.devices") return { devices: [], cameras: [] };
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  await act(() => value.select());
  changeAddress.mockClear();
  act(() =>
    value.change({
      title: "Temp draft",
      steps: [
        { id: "step-2", kind: "wait_duration", label: "Temp", duration_s: 1 },
      ],
    }),
  );
  let switchPromise!: Promise<boolean>;
  act(() => {
    switchPromise = value.select(otherId);
  });
  expect(value.closeRequested).toBe(true);
  expect(value.pendingSelection).toEqual({
    kind: "draft",
    id: otherId,
    title: "台面标定 S1",
  });
  await act(async () => {
    await value.resolveClose("save");
    expect(await switchPromise).toBe(true);
  });
  expect(value.saved?.id).toBe(otherId);
  expect(value.definition.title).toBe("台面标定 S1");
  expect(value.closeRequested).toBe(false);
  expect(value.pendingSelection).toBeNull();
  expect(changeAddress).toHaveBeenCalledExactlyOnceWith(
    workflowAddress(personalScope, otherId),
  );
});

it("treats host confirmation cancellation on save without reporting workflow_unavailable", async () => {
  await render();
  act(() => value.change({ title: "draft", steps: [] }));
  fixture.call.mockImplementation(async (operation) => {
    if (operation === "workflow.save") {
      throw new ClientModuleConfirmationCancelled();
    }
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "simulation.devices") return { devices: [], cameras: [] };
    throw new Error(`Unexpected operation ${operation}`);
  });
  await act(() => value.save());
  expect(value.error).toBeNull();
  expect(value.saveState).toBe("idle");
  expect(value.dirty).toBe(true);
});

it("clears dirty state when deleting all steps from an unsaved blank draft", async () => {
  await render();
  act(() =>
    value.change({
      title: "",
      steps: [{ id: "temp", kind: "wait_duration", label: "", duration_s: 1 }],
    }),
  );
  expect(value.dirty).toBe(true);
  act(() => value.change({ title: "", steps: [] }));
  expect(value.dirty).toBe(false);
});

it("reloads a newer revision on resourceVersion update when clean and keeps local edits when dirty", async () => {
  let currentDraft: Draft = {
    ...draft,
    revision: 1,
    definition: { title: "S1 v1", steps: [] },
  };
  props = {
    ...props,
    address: workflowAddress(personalScope, id),
    resourceVersion: 1,
  };
  fixture.call.mockImplementation(async (operation) => {
    if (operation === "workflow.list") {
      return {
        drafts: [
          {
            id,
            revision: currentDraft.revision,
            title: currentDraft.definition.title,
            updated_at: currentDraft.revision,
          },
        ],
      };
    }
    if (operation === "workflow.read") {
      return { draft: currentDraft, recent_runs: [] };
    }
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "simulation.devices") return { devices: [], cameras: [] };
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  expect(value.definition.title).toBe("S1 v1");

  currentDraft = {
    ...draft,
    revision: 2,
    definition: { title: "S1 v2", steps: [] },
  };
  props = { ...props, resourceVersion: 2 };
  await render();
  expect(value.saved?.revision).toBe(2);
  expect(value.definition.title).toBe("S1 v2");

  act(() => value.change({ title: "Local edit", steps: [] }));
  currentDraft = {
    ...draft,
    revision: 3,
    definition: { title: "S1 v3", steps: [] },
  };
  props = { ...props, resourceVersion: 3 };
  await render();
  expect(value.definition.title).toBe("Local edit");
  expect(value.page.drafts[0]?.revision).toBe(3);
});

it("reloads newer revisions on becoming active when clean", async () => {
  let currentDraft: Draft = {
    ...draft,
    revision: 1,
    definition: { title: "S1 v1", steps: [] },
  };
  props = { ...props, address: workflowAddress(personalScope, id) };
  fixture.call.mockImplementation(async (operation) => {
    if (operation === "workflow.list") {
      return {
        drafts: [
          {
            id,
            revision: currentDraft.revision,
            title: currentDraft.definition.title,
            updated_at: currentDraft.revision,
          },
        ],
      };
    }
    if (operation === "workflow.read") {
      return { draft: currentDraft, recent_runs: [] };
    }
    if (operation === "simulation.status") return { state: "stopped" };
    if (operation === "simulation.devices") return { devices: [], cameras: [] };
    throw new Error(`Unexpected operation ${operation}`);
  });
  await render();
  expect(value.definition.title).toBe("S1 v1");

  props = { ...props, active: false };
  await render();
  currentDraft = {
    ...draft,
    revision: 2,
    definition: { title: "S1 v2", steps: [] },
  };
  props = { ...props, active: true };
  await render();
  expect(value.saved?.revision).toBe(2);
  expect(value.definition.title).toBe("S1 v2");
});
