import { describe, expect, it } from "vitest";
import {
  formatWorkflowTargetLabel,
  resolveWorkflowExecutionTarget,
} from "./executionTarget";

describe("resolveWorkflowExecutionTarget", () => {
  it("defaults dual-plane laboratories to laboratory target and allows switching to simulation", () => {
    expect(
      resolveWorkflowExecutionTarget({
        hasPhysical: true,
        laboratoryName: "Gamma Real",
        simulationRunning: true,
      }),
    ).toEqual({
      target: "laboratory",
      hasPhysical: true,
      canSwitchTarget: true,
      laboratoryName: "Gamma Real",
      ready: true,
      simulationStopped: false,
      runtimeStatusKey: "ready:laboratory:1:1",
    });

    expect(
      resolveWorkflowExecutionTarget({
        hasPhysical: true,
        preferredTarget: "simulation",
        laboratoryName: "Gamma Real",
        simulationRunning: false,
      }),
    ).toEqual({
      target: "simulation",
      hasPhysical: true,
      canSwitchTarget: true,
      laboratoryName: "Gamma Real",
      ready: true,
      simulationStopped: true,
      runtimeStatusKey: "ready:simulation:1:0",
    });
  });

  it("locks simulation-only laboratories to simulation target regardless of preferredTarget", () => {
    expect(
      resolveWorkflowExecutionTarget({
        hasPhysical: false,
        preferredTarget: "laboratory",
        simulationRunning: true,
      }),
    ).toEqual({
      target: "simulation",
      hasPhysical: false,
      canSwitchTarget: false,
      laboratoryName: null,
      ready: true,
      simulationStopped: false,
      runtimeStatusKey: "ready:simulation:0:1",
    });
  });

  it("stays not ready while runtime inspection is pending", () => {
    expect(
      resolveWorkflowExecutionTarget({
        hasPhysical: false,
        runtimePending: true,
        simulationRunning: false,
      }),
    ).toEqual({
      target: "simulation",
      hasPhysical: false,
      canSwitchTarget: false,
      laboratoryName: null,
      ready: false,
      simulationStopped: false,
      runtimeStatusKey: "pending:simulation:0:0",
    });
  });

  it("omits current lab names when formatting completed historical runs", () => {
    const translate = (key: string, options?: Record<string, unknown>) =>
      options?.name ? `${key}:${String(options.name)}` : key;
    expect(
      formatWorkflowTargetLabel({
        target: "simulation",
        historicalRun: true,
        translate,
      }),
    ).toBe("workflow.studio.simulation");
    expect(
      formatWorkflowTargetLabel({
        target: "laboratory",
        laboratoryName: "Gamma Real",
        historicalRun: true,
        translate,
      }),
    ).toBe("workflow.studio.laboratory");
    expect(
      formatWorkflowTargetLabel({
        target: "simulation",
        historicalRun: false,
        translate,
      }),
    ).toBe("workflow.studio.simulation");
    expect(
      formatWorkflowTargetLabel({
        target: "laboratory",
        laboratoryName: "Gamma Real",
        historicalRun: false,
        translate,
      }),
    ).toBe("workflow.studio.laboratoryWithLab:Gamma Real");
  });
});
