import {
  AGV_ROUTE,
  WORKSTATION_FLOOR_Y,
  type Ur5eJointAngles,
} from "./simulationWorkstation";

export interface WorkstationPreviewPose {
  agv: { position: [number, number, number]; yaw: number };
  arms: readonly [Ur5eJointAngles, Ur5eJointAngles];
  phase: "collect" | "transport" | "handoff" | "dock";
}
type MutableAngles = [number, number, number, number, number, number];
/** The deck lift is renderer metadata, never scene bridge or device telemetry. */
export interface WorkstationPreviewFrame extends WorkstationPreviewPose {
  arms: [MutableAngles, MutableAngles];
  deckLift: number;
}
const REST: Ur5eJointAngles = [0, -1.2, 1.8, -2.17, -Math.PI / 2, 0];
// Actual pinned UR5e GLB FK: tool [.8999972,.1399994,-.00000023], tool z points down.
const HANDOFF: Ur5eJointAngles = [
  -0.14865831376468963, 0.13142225304378666, -0.47683375717765103,
  -1.2253910189862667, -1.5707958198823944, 1.377735808945688,
];
export const AGV_DECK_HEIGHT = 0.34;
export const AGV_HANDOFF_LIFT = 0.68;

type Stage = {
  start: number;
  duration: number;
  phase: WorkstationPreviewPose["phase"];
  from: readonly [number, number];
  to: readonly [number, number];
  yaw: number;
  nextYaw: number;
  arm: number | null;
};
const stages: Stage[] = [];
let duration = 0,
  heading = Math.PI / 2;
function add(
  from: Stage["from"],
  to: Stage["to"],
  seconds: number,
  phase: Stage["phase"],
  nextYaw = heading,
  arm: number | null = null,
) {
  stages.push({
    start: duration,
    duration: seconds,
    phase,
    from,
    to,
    yaw: heading,
    nextYaw,
    arm,
  });
  duration += seconds;
  heading = nextYaw;
}
add(AGV_ROUTE[0], AGV_ROUTE[0], 4, "collect");
for (let i = 1; i < AGV_ROUTE.length; i++) {
  const from = AGV_ROUTE[i - 1],
    to = AGV_ROUTE[i];
  const desired = Math.atan2(to[0] - from[0], to[1] - from[1]);
  const turn = Math.atan2(
    Math.sin(desired - heading),
    Math.cos(desired - heading),
  );
  if (Math.abs(turn) > 1e-8) add(from, from, 1.5, "transport", heading + turn);
  add(
    from,
    to,
    Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.45,
    "transport",
  );
  if (i === 2 || i === 4) add(to, to, 10, "handoff", heading, i === 2 ? 0 : 1);
}
// Restore the initial orientation while stationary, making the loop continuous.
add(AGV_ROUTE[0], AGV_ROUTE[0], 1.5, "dock", Math.PI / 2);
add(AGV_ROUTE[0], AGV_ROUTE[0], 4, "dock");
export const WORKSTATION_PREVIEW_DURATION = duration;
const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

export function createWorkstationPreviewFrame(): WorkstationPreviewFrame {
  return {
    agv: { position: [0, WORKSTATION_FLOOR_Y, 0], yaw: 0 },
    arms: [[...REST], [...REST]],
    phase: "collect",
    deckLift: 0,
  };
}
/** Canonical timeline writer: mutate caller-owned buffers without per-frame allocations. */
export function writeWorkstationPreview(
  seconds: number,
  frame: WorkstationPreviewFrame,
): void {
  if (!Number.isFinite(seconds))
    throw new Error("Invalid workstation preview time");
  const time = ((seconds % duration) + duration) % duration;
  let stage = stages[0];
  for (let i = 1; i < stages.length && time >= stages[i].start; i++)
    stage = stages[i];
  const local = time - stage.start,
    progress = smooth(local / stage.duration);
  frame.phase = stage.phase;
  frame.agv.position[0] =
    stage.from[0] + (stage.to[0] - stage.from[0]) * progress;
  frame.agv.position[1] = WORKSTATION_FLOOR_Y;
  frame.agv.position[2] =
    stage.from[1] + (stage.to[1] - stage.from[1]) * progress;
  frame.agv.yaw = stage.yaw + (stage.nextYaw - stage.yaw) * progress;
  // Lift (0-2), approach (2-4), hold (4-6), retract (6-8), lower (8-10).
  const reach =
    stage.arm === null
      ? 0
      : smooth((local - 2) / 2) * (1 - smooth((local - 6) / 2));
  frame.deckLift =
    stage.arm === null
      ? 0
      : AGV_HANDOFF_LIFT * smooth(local / 2) * (1 - smooth((local - 8) / 2));
  for (let arm = 0; arm < 2; arm++)
    for (let joint = 0; joint < 6; joint++)
      frame.arms[arm][joint] =
        REST[joint] +
        (HANDOFF[joint] - REST[joint]) * (arm === stage.arm ? reach : 0);
}
export function sampleWorkstationPreview(
  seconds: number,
): WorkstationPreviewPose {
  const frame = createWorkstationPreviewFrame();
  writeWorkstationPreview(seconds, frame);
  return { agv: frame.agv, arms: frame.arms, phase: frame.phase };
}
/** A newly permitted frame establishes a baseline; it never consumes a hidden/pause gap. */
export function createWorkstationPreviewClock() {
  let active = false;
  return {
    seconds: 0,
    step(delta: number, allowed: boolean) {
      if (!Number.isFinite(delta) || delta < 0)
        throw new Error("Invalid workstation frame delta");
      if (allowed && active)
        this.seconds = (this.seconds + Math.min(delta, 0.1)) % duration;
      active = allowed;
      return this.seconds;
    },
  };
}
