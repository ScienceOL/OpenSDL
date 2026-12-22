import { expect, it } from "vitest";
import {
  sampleWorkstationPreview,
  createWorkstationPreviewClock,
} from "./simulationWorkstationPreview";
import {
  AGV_FOOTPRINT_RADIUS,
  workstationLayoutFor,
} from "./simulationWorkstation";
it("collects, travels, dwells at both mount-aligned handoffs, docks and loops with finite continuous poses", () => {
  expect(sampleWorkstationPreview(0).phase).toBe("collect");
  const phases = new Set<string>(),
    stops = new Set<number>();
  let positionStep = 0,
    yawStep = 0,
    jointStep = 0,
    clearance = Infinity,
    finite = true,
    dwell = true;
  const islands = workstationLayoutFor([]).islands;
  let previous = sampleWorkstationPreview(0);
  for (let t = 0.01; t < 180; t += 0.01) {
    const pose = sampleWorkstationPreview(t);
    phases.add(pose.phase);
    for (const n of [...pose.agv.position, pose.agv.yaw, ...pose.arms.flat()])
      finite &&= Number.isFinite(n);
    positionStep = Math.max(
      positionStep,
      Math.hypot(
        ...pose.agv.position.map((v, i) => v - previous.agv.position[i]),
      ),
    );
    yawStep = Math.max(yawStep, Math.abs(pose.agv.yaw - previous.agv.yaw));
    pose.arms.forEach((arm, i) =>
      arm.forEach(
        (n, j) =>
          (jointStep = Math.max(jointStep, Math.abs(n - previous.arms[i][j]))),
      ),
    );
    if (pose.phase === "handoff") {
      dwell &&= Math.abs(pose.agv.position[0]) < 1e-8;
      stops.add(Number(pose.agv.position[2].toFixed(1)));
      const next = sampleWorkstationPreview(t + 0.001);
      dwell &&= pose.agv.position.every((v, i) => v === next.agv.position[i]);
    }
    for (const island of islands) {
      const dx = Math.max(
        0,
        Math.abs(pose.agv.position[0] - island.center[0]) - island.size[0] / 2,
      );
      const dz = Math.max(
        0,
        Math.abs(pose.agv.position[2] - island.center[2]) - island.size[1] / 2,
      );
      clearance = Math.min(clearance, Math.hypot(dx, dz));
    }
    previous = pose;
  }
  expect(finite).toBe(true);
  expect(dwell).toBe(true);
  expect(positionStep).toBeLessThan(0.02);
  expect(yawStep).toBeLessThan(0.04);
  expect(jointStep).toBeLessThan(0.04);
  expect(clearance).toBeGreaterThan(AGV_FOOTPRINT_RADIUS);
  expect(phases).toEqual(new Set(["collect", "transport", "handoff", "dock"]));
  expect(stops).toEqual(new Set([-2.3, 1.1]));
  expect(sampleWorkstationPreview(0).agv.position).toEqual(
    sampleWorkstationPreview(1).agv.position,
  );
});
it("rejects nonfinite sample time and handles negative and huge finite time", () => {
  for (const t of [NaN, Infinity, -Infinity])
    expect(() => sampleWorkstationPreview(t)).toThrow();
  for (const t of [-123, Number.MAX_VALUE])
    expect(
      sampleWorkstationPreview(t).agv.position.every(Number.isFinite),
    ).toBe(true);
});
it("caps elapsed time and freezes pause, hidden and reduced-motion intervals without a resume jump", () => {
  const clock = createWorkstationPreviewClock();
  clock.step(0.016, true);
  clock.step(8, true);
  expect(clock.seconds).toBeCloseTo(0.1);
  for (let repeat = 0; repeat < 3; repeat++) {
    const stopped = clock.seconds;
    clock.step(100, false);
    expect(clock.seconds).toBe(stopped);
    clock.step(100, true);
    expect(clock.seconds).toBe(stopped);
    clock.step(0.02, true);
    expect(clock.seconds).toBeCloseTo(stopped + 0.02);
  }
});

it("retains caller-owned pose buffers, repeats periodically and bounds accumulated elapsed", async () => {
  const {
    createWorkstationPreviewFrame,
    writeWorkstationPreview,
    WORKSTATION_PREVIEW_DURATION,
  } = await import("./simulationWorkstationPreview");
  const frame = createWorkstationPreviewFrame(),
    agv = frame.agv,
    position = frame.agv.position,
    first = frame.arms[0],
    second = frame.arms[1];
  for (let i = 0; i < 50000; i++) writeWorkstationPreview(i / 60, frame);
  expect(frame.agv).toBe(agv);
  expect(frame.agv.position).toBe(position);
  expect(frame.arms[0]).toBe(first);
  expect(frame.arms[1]).toBe(second);
  const original = sampleWorkstationPreview(17.7),
    loop = sampleWorkstationPreview(17.7 + WORKSTATION_PREVIEW_DURATION);
  expect(loop.agv.position).toEqual(original.agv.position);
  expect(loop.arms).toEqual(original.arms);
  expect(Object.keys(original)).toEqual(["agv", "arms", "phase"]);
  const clock = createWorkstationPreviewClock();
  for (let i = 0; i < 50000; i++) clock.step(0.1, true);
  expect(clock.seconds).toBeGreaterThanOrEqual(0);
  expect(clock.seconds).toBeLessThan(WORKSTATION_PREVIEW_DURATION);
  for (const delta of [NaN, -1, Infinity])
    expect(() => clock.step(delta, true)).toThrow();
});
