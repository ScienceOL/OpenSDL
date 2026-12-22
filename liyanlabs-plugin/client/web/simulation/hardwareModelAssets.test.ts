import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  acquireEc66Asset: vi.fn(),
  createHardwareModel: vi.fn(),
}));

vi.mock("./ec66Rig", () => ({
  acquireEc66Asset: fixture.acquireEc66Asset,
}));

vi.mock("./models", () => ({
  createHardwareModel: fixture.createHardwareModel,
}));

import { loadHardwareModelAsset } from "./hardwareModelAssets";

describe("hardwareModelAssets", () => {
  afterEach(() => {
    fixture.acquireEc66Asset.mockReset();
    fixture.createHardwareModel.mockReset();
  });

  it("releases the asset pool subscriber on synchronous and asynchronous CAD fallback", async () => {
    const fallbackDispose = vi.fn();
    const fallbackApplyTelemetry = vi.fn();
    fixture.createHardwareModel.mockImplementation(() => ({
      root: new THREE.Group(),
      applyTelemetry: fallbackApplyTelemetry,
      dispose: fallbackDispose,
    }));

    const syncRelease = vi.fn();
    fixture.acquireEc66Asset.mockImplementationOnce(
      (_ready: unknown, failed: () => void) => {
        failed();
        return syncRelease;
      },
    );
    const syncAsset = await loadHardwareModelAsset(
      "elite-es66-robot",
      new AbortController().signal,
    );
    expect(syncRelease).toHaveBeenCalledTimes(1);
    syncAsset.dispose();
    expect(fallbackDispose).toHaveBeenCalledTimes(1);

    const asyncRelease = vi.fn();
    fixture.acquireEc66Asset.mockImplementationOnce(
      (_ready: unknown, failed: () => void) => {
        queueMicrotask(failed);
        return asyncRelease;
      },
    );
    const asyncAsset = await loadHardwareModelAsset(
      "elite-es66-robot",
      new AbortController().signal,
    );
    expect(asyncRelease).toHaveBeenCalledTimes(1);
    asyncAsset.dispose();
    expect(fallbackDispose).toHaveBeenCalledTimes(2);
  });

  it("releases the asset pool subscriber immediately when aborted before delivery", async () => {
    const release = vi.fn();
    fixture.acquireEc66Asset.mockImplementationOnce(() => release);
    const controller = new AbortController();
    const pending = loadHardwareModelAsset(
      "elite-es66-robot",
      controller.signal,
    );
    controller.abort();
    const result = await pending;
    expect(release).toHaveBeenCalledTimes(1);
    result.dispose();
  });

  it("applies live hardware telemetry on both packaged CAD rigs and procedural models", async () => {
    const cadApplyTelemetry = vi.fn();
    const cadRelease = vi.fn();
    fixture.acquireEc66Asset.mockImplementationOnce(
      (
        ready: (rig: {
          root: THREE.Group;
          applyTelemetry: ReturnType<typeof vi.fn>;
        }) => void,
      ) => {
        ready({ root: new THREE.Group(), applyTelemetry: cadApplyTelemetry });
        return cadRelease;
      },
    );
    const telemetry = {
      online: true,
      running: true,
      statusText: "Running",
      jointsRad: [0, -0.5, 1.2, -1.0, 0, 0.2],
      gripperRatio: 0.4,
    };
    const cadAsset = await loadHardwareModelAsset(
      "elite-es66-robot",
      new AbortController().signal,
      telemetry,
    );
    expect(cadApplyTelemetry).toHaveBeenCalledWith(telemetry);
    cadAsset.dispose();
    expect(cadRelease).toHaveBeenCalledTimes(1);

    const proceduralApplyTelemetry = vi.fn();
    const proceduralDispose = vi.fn();
    fixture.createHardwareModel.mockImplementationOnce(() => ({
      root: new THREE.Group(),
      applyTelemetry: proceduralApplyTelemetry,
      dispose: proceduralDispose,
    }));
    const proceduralAsset = await loadHardwareModelAsset(
      "jlm-qpcr",
      new AbortController().signal,
      {
        online: true,
        running: false,
        statusText: "Heating",
        temperatureC: 62.5,
      },
    );
    expect(proceduralApplyTelemetry).toHaveBeenCalledWith({
      online: true,
      running: false,
      statusText: "Heating",
      temperatureC: 62.5,
    });
    proceduralAsset.dispose();
    expect(proceduralDispose).toHaveBeenCalledTimes(1);
  });
});
