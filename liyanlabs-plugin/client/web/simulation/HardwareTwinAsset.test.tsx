// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Group } from "three";
import { afterEach, expect, it, vi } from "vitest";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import type { HardwareTwinTelemetry } from "../../shared/core/liveLabTelemetry";
import { HardwareTwinAsset } from "./HardwareTwinAsset";

const twinFixture = vi.hoisted(() => ({
  invalidate: vi.fn(),
  applyTelemetry: vi.fn(),
  setShowFrustum: vi.fn(),
  dispose: vi.fn(),
  instance: null as {
    root: Group;
    applyTelemetry: ReturnType<typeof vi.fn>;
    setShowFrustum: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  } | null,
}));

vi.mock("@react-three/fiber", () => ({
  useThree: (selector: (state: { invalidate: () => void }) => unknown) =>
    selector({ invalidate: twinFixture.invalidate }),
}));

vi.mock("./useHardwareModelInstance", () => ({
  useHardwareModelInstance: () => twinFixture.instance,
}));

vi.mock("./BenchSelectionRing", () => ({
  BenchSelectionRing: () => null,
  computeFootprintRadius: () => 0.24,
  useInstrumentObstacleBounds: () => {},
}));

function makeEntity(telemetry: HardwareTwinTelemetry): LiveTwinSceneEntity {
  return {
    id: "gamma:xyz",
    source: "live-twin",
    liveDeviceIds: ["gamma:xyz"],
    deviceType: "stepper_motor.laiyu_xyz.X",
    label: "XYZ Stage",
    kind: "generic",
    hardwareModelId: "laiyu-xyz-pipette",
    position: [0, 0.86, 0],
    rotation: [0, 0, 0],
    parent: null,
    online: telemetry.online,
    running: telemetry.running,
    temperature: telemetry.temperatureC ?? null,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    transition: null,
    asset: null,
    telemetry,
  };
}

afterEach(() => {
  twinFixture.invalidate.mockReset();
  twinFixture.applyTelemetry.mockReset();
  twinFixture.setShowFrustum.mockReset();
  twinFixture.dispose.mockReset();
  twinFixture.instance = null;
});

it("skips applyTelemetry and invalidate when telemetry values are unchanged and runs when values change", async () => {
  twinFixture.instance = {
    root: new Group(),
    applyTelemetry: twinFixture.applyTelemetry,
    setShowFrustum: twinFixture.setShowFrustum,
    dispose: twinFixture.dispose,
  };
  const initialTelemetry: HardwareTwinTelemetry = {
    online: true,
    running: false,
    statusText: "Idle",
    axisMm: { x: 10, y: 20, z: 30 },
    pipetteVolumeUl: 150,
    jointsRad: [0.1, -0.2, 0.3],
    temperatureC: 37.5,
  };

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(<HardwareTwinAsset entity={makeEntity(initialTelemetry)} />),
    );
    expect(twinFixture.applyTelemetry).toHaveBeenCalledTimes(1);
    const initialInvalidations = twinFixture.invalidate.mock.calls.length;

    const clonedSameTelemetry: HardwareTwinTelemetry = {
      online: true,
      running: false,
      statusText: "Idle",
      axisMm: { x: 10, y: 20, z: 30 },
      pipetteVolumeUl: 150,
      jointsRad: [0.1, -0.2, 0.3],
      temperatureC: 37.5,
    };
    await act(() =>
      root.render(
        <HardwareTwinAsset entity={makeEntity(clonedSameTelemetry)} />,
      ),
    );
    expect(twinFixture.applyTelemetry).toHaveBeenCalledTimes(1);
    expect(twinFixture.invalidate).toHaveBeenCalledTimes(initialInvalidations);

    const changedTelemetry: HardwareTwinTelemetry = {
      ...clonedSameTelemetry,
      axisMm: { x: 12.5, y: 20, z: 30 },
    };
    await act(() =>
      root.render(<HardwareTwinAsset entity={makeEntity(changedTelemetry)} />),
    );
    expect(twinFixture.applyTelemetry).toHaveBeenCalledTimes(2);
    expect(twinFixture.applyTelemetry).toHaveBeenLastCalledWith(
      changedTelemetry,
    );
    expect(twinFixture.invalidate).toHaveBeenCalledTimes(
      initialInvalidations + 1,
    );
  } finally {
    await act(() => root.unmount());
  }
});
