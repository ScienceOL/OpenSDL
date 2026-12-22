import { describe, expect, it } from "vitest";
import { PluginFailureError } from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  sharedScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import { resolveOpenSDLScope } from "../core/openSDLScope";
import {
  createWorkflowExtensionDefinition,
  parseWorkflowAddress,
  workflowAddress,
} from "./resources";
import { workflowError } from "./service";
import { createStep, moveStep } from "./editor";
import { applyEvents } from "./progress";
import type { RunSnapshot } from "./contract";

const installation = "11111111-1111-4111-8111-111111111111";
const personalScope = {
  mode: "personal" as const,
  installationId: installation,
};
const shareId = "3333aaaa-3333-4333-8333-3333bbbb3333";
const otherShareId = "44444444-4444-4444-8444-444444444444";
const id = "22222222-2222-4222-8222-222222222222";
describe("exact workflow resources", () => {
  it("distinguishes home, exact draft and invalid links", () => {
    expect(
      parseWorkflowAddress(workflowAddress(personalScope), personalScope),
    ).toEqual({ kind: "home" });
    expect(
      parseWorkflowAddress(workflowAddress(personalScope, id), personalScope),
    ).toEqual({ kind: "draft", id });
    for (const address of [
      workflowAddress({ mode: "personal", installationId: id }, id),
      `${workflowAddress(personalScope, id)}?x=1`,
      `${workflowAddress(personalScope, id)}/`,
      `${workflowAddress(personalScope)}/%2f${id}`,
      "liyanlabs-resource://opensdl/workflows/nope",
      `liyanlabs-resource://user@opensdl/workflows/${installation}/${id}`,
    ]) {
      expect(parseWorkflowAddress(address, personalScope)).toBeNull();
    }
  });

  it("builds a consistent workflow capsule definition only for valid non-nil lowercase UUID installations", () => {
    const definition = createWorkflowExtensionDefinition(
      personalScope,
      () => "Experiment workflow",
      "data:image/png;base64,AA==",
    );
    expect(definition).not.toBeNull();
    expect(definition?.initialAddress).toBeUndefined();
    expect(definition?.workspaceAddress).toBeUndefined();
    expect(definition?.autoOpenOnTools).toEqual(["save_experiment_workflow"]);
    expect(definition?.icon).toBe("data:image/png;base64,AA==");
    expect(definition?.canOpen?.(workflowAddress(personalScope))).toBe(true);
    expect(definition?.canOpen?.(workflowAddress(personalScope, id))).toBe(
      true,
    );

    for (const invalidInstallation of [
      "not-a-uuid",
      "00000000-0000-0000-0000-000000000000",
      "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    ]) {
      expect(
        createWorkflowExtensionDefinition(
          { mode: "personal", installationId: invalidInstallation },
          () => "Experiment workflow",
        ),
      ).toBeNull();
    }
  });

  it("parses, formats, and registers shared workflow URIs matching backend share paths", () => {
    const sharedTarget = { mode: "shared" as const, shareId };
    const homeAddress = workflowAddress(sharedTarget);
    const draftAddress = workflowAddress(sharedTarget, id);
    expect(homeAddress).toBe(
      `liyanlabs-resource://opensdl/share:${shareId}/workflows`,
    );
    expect(draftAddress).toBe(
      `liyanlabs-resource://opensdl/share:${shareId}/workflows/${id}`,
    );
    expect(parseWorkflowAddress(homeAddress, sharedTarget)).toEqual({
      kind: "home",
    });
    expect(parseWorkflowAddress(draftAddress, sharedTarget)).toEqual({
      kind: "draft",
      id,
    });

    for (const invalidAddress of [
      workflowAddress(personalScope),
      workflowAddress(personalScope, id),
      workflowAddress({ mode: "shared", shareId: otherShareId }),
      workflowAddress({ mode: "shared", shareId: otherShareId }, id),
      `${draftAddress}/`,
      `${draftAddress}?x=1`,
      `liyanlabs-resource://opensdl/share:00000000-0000-0000-0000-000000000000/workflows/${id}`,
      `liyanlabs-resource://opensdl/share:${shareId}/workflows/00000000-0000-0000-0000-000000000000`,
      `liyanlabs-resource://opensdl/share:${shareId.toUpperCase()}/workflows`,
    ]) {
      expect(parseWorkflowAddress(invalidAddress, sharedTarget)).toBeNull();
    }
    expect(parseWorkflowAddress(homeAddress, personalScope)).toBeNull();
    expect(parseWorkflowAddress(draftAddress, personalScope)).toBeNull();

    const definition = createWorkflowExtensionDefinition(
      sharedTarget,
      () => "Experiment workflow",
    );
    expect(definition).not.toBeNull();
    expect(definition?.patterns).toEqual([homeAddress, `${homeAddress}/*`]);
    expect(definition?.canOpen?.(homeAddress)).toBe(true);
    expect(definition?.canOpen?.(draftAddress)).toBe(true);
    expect(definition?.canOpen?.(workflowAddress(personalScope, id))).toBe(
      false,
    );
    for (const invalidShareId of [
      "",
      "not-a-uuid",
      "00000000-0000-0000-0000-000000000000",
      shareId.toUpperCase(),
    ]) {
      expect(
        createWorkflowExtensionDefinition(
          { mode: "shared", shareId: invalidShareId },
          () => "Experiment workflow",
        ),
      ).toBeNull();
    }

    const sharedAccess = new ClientModuleAccessStore({
      mode: "shared",
      role: "viewer",
      isOwner: false,
      canOperate: false,
      canManage: false,
      shareId,
    }).context;
    expect(
      resolveOpenSDLScope({
        installationId: installation,
        scopeId: sharedScopeId(shareId),
        access: sharedAccess,
      }),
    ).toEqual({ mode: "shared", shareId });

    const scopeOnlyAccess = new ClientModuleAccessStore({
      mode: "shared",
      role: "operator",
      isOwner: false,
      canOperate: true,
      canManage: false,
    }).context;
    expect(
      resolveOpenSDLScope({
        installationId: installation,
        scopeId: sharedScopeId(shareId),
        access: scopeOnlyAccess,
      }),
    ).toEqual({ mode: "shared", shareId });
  });

  it("normalizes workflow_busy errors across detail, failure reason, and error message", () => {
    expect(workflowError({ detail: "workflow_busy" })).toBe("workflow_busy");
    expect(
      workflowError(
        new PluginFailureError({
          reason: "workflow_busy",
          phase: "execution",
          details: null,
        }),
      ),
    ).toBe("workflow_busy");
    expect(workflowError(new Error("workflow_busy"))).toBe("workflow_busy");
    expect(workflowError(new Error("unexpected_boom"))).toBe(
      "workflow_unavailable",
    );
  });
});
it("edits immutable steps with stable identities", () => {
  const first = createStep("manual_confirm");
  const second = createStep("wait_duration");
  const definition = { title: "test", steps: [first, second] };
  expect(moveStep(definition, second.id, -1).steps).toEqual([second, first]);
  expect(definition.steps).toEqual([first, second]);
  expect(moveStep(definition, first.id, -1)).toBe(definition);
});
it("merges only the affected step, retains definition, ignores stale pages", () => {
  const definition = {
    title: "test",
    steps: [createStep("manual_confirm"), createStep("wait_duration")],
  };
  const snapshot: RunSnapshot = {
    run: {
      id,
      workflow_id: id,
      workflow_revision: 1,
      revision: 1,
      definition_digest: "digest",
      runtime_epoch: 1,
      status: "running",
      created_at: 1,
      updated_at: 1,
    },
    definition,
    steps: definition.steps.map((s, position) => ({
      step_id: s.id,
      position,
      status: "pending",
    })),
    last_sequence: 1,
  };
  const step = {
    ...snapshot.steps[0],
    status: "awaiting_confirmation" as const,
  };
  const next = applyEvents(snapshot, {
    events: [
      {
        sequence: 2,
        at: 2,
        run_revision: 2,
        run_status: "awaiting_confirmation",
        step,
      },
    ],
    next_sequence: 2,
  });
  expect(next.definition).toBe(definition);
  expect(next.steps[1]).toBe(snapshot.steps[1]);
  expect(next.run.current_step_id).toBe(step.step_id);
  expect(
    applyEvents(next, {
      events: [
        {
          sequence: 2,
          at: 2,
          run_revision: 2,
          run_status: "awaiting_confirmation",
          step,
        },
      ],
      next_sequence: 2,
    }),
  ).toBe(next);
});

it("keeps two interleaved long-run projections bounded without retaining event history", () => {
  const definition = {
    title: "bounded",
    steps: Array.from({ length: 128 }, () => createStep("wait_duration")),
  };
  const seed = (): RunSnapshot => ({
    run: {
      id,
      workflow_id: id,
      workflow_revision: 1,
      revision: 0,
      definition_digest: "d",
      runtime_epoch: 1,
      status: "running",
      created_at: 1,
      updated_at: 1,
    },
    definition,
    steps: definition.steps.map((step, position) => ({
      step_id: step.id,
      position,
      status: "pending",
    })),
    last_sequence: 0,
  });
  const results = [];
  for (const historyLength of [10, 10000]) {
    const current = [seed(), seed()];
    const started = performance.now();
    let pageBytes = 0;
    for (let sequence = 1; sequence <= historyLength; sequence++) {
      const position = sequence % 128;
      const page = {
        events: [
          {
            sequence,
            at: sequence,
            run_revision: sequence,
            run_status: "running" as const,
            step: { ...current[0].steps[position], status: "running" as const },
          },
        ],
        next_sequence: sequence,
      };
      current[0] = applyEvents(current[0], page);
      current[1] = applyEvents(current[1], page);
      if (sequence === historyLength)
        pageBytes = new TextEncoder().encode(JSON.stringify(page)).length;
    }
    const elapsedMs = performance.now() - started;
    for (const value of current) {
      expect(value.steps).toHaveLength(128);
      expect(value.definition).toBe(definition);
      expect(value.last_sequence).toBe(historyLength);
      expect(Object.keys(value)).toEqual([
        "run",
        "definition",
        "steps",
        "last_sequence",
      ]);
    }
    results.push({
      historyLength,
      interleavedRuns: 2,
      elapsedMs: Math.round(elapsedMs * 100) / 100,
      incrementalPageBytes: pageBytes,
      retainedStepsPerRun: 128,
    });
  }
  console.info(
    "Workflow projection bounded-state measurement",
    JSON.stringify(results),
  );
});
