import { useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import {
  WORKSTATION_ARM_MOUNTS,
  workstationPreviewEligible,
  workstationLayoutFor,
} from "../../shared/core/simulationWorkstation";
import type { SimulationSceneEntity } from "../../shared/core/simulationSceneDisplay";
import {
  createWorkstationPreviewClock,
  createWorkstationPreviewFrame,
  writeWorkstationPreview,
} from "../../shared/core/simulationWorkstationPreview";
import { LabAgv } from "./LabAgv";
import type { LabAgvModel } from "./labAgvModel";
import { UrRobotArm } from "./UrRobotArm";
import type { Ur5eRig } from "./ur5eRig";
import { Solid, Cylinder } from "./LabPrimitives";
const localizedArmError = () => {};
function TrayGripper() {
  return (
    <group>
      <Cylinder
        radius={0.023}
        height={0.026}
        rotation={[Math.PI / 2, 0, 0]}
        position={[0, 0, 0.013]}
        color="#728981"
      />
      {[-0.016, 0.016].map((x) => (
        <Solid
          key={x}
          size={[0.008, 0.018, 0.036]}
          position={[x, 0, 0.037]}
          color="#c4cec7"
          radius={0.002}
        />
      ))}
    </group>
  );
}
/** Presentation actors share one elapsed clock and pose buffer, separate from device truth. */
export function WorkstationActors({
  entities,
  previewPlaying,
  reducedMotion,
}: {
  entities: SimulationSceneEntity[];
  previewPlaying: boolean;
  reducedMotion: boolean;
}) {
  const agv = useRef<LabAgvModel | null>(null),
    first = useRef<Ur5eRig | null>(null),
    second = useRef<Ur5eRig | null>(null);
  const [frame] = useState(() => {
    const pose = createWorkstationPreviewFrame();
    writeWorkstationPreview(0, pose);
    return pose;
  });
  const [clock] = useState(createWorkstationPreviewClock);
  const floorY = workstationLayoutFor(entities).floorY;
  const eligible = workstationPreviewEligible(entities);
  const allowed = previewPlaying && eligible && !reducedMotion;
  useEffect(() => {
    // A hidden document may produce no RAF callbacks. Mark its clock suspended at the event.
    const suspend = () => {
      clock.step(0, false);
    };
    document.addEventListener("visibilitychange", suspend);
    return () => document.removeEventListener("visibilitychange", suspend);
  }, [clock]);
  useEffect(() => {
    if (!allowed) clock.step(0, false);
  }, [allowed, clock]);
  useFrame((_state, delta) => {
    writeWorkstationPreview(
      clock.step(delta, allowed && !document.hidden),
      frame,
    );
    const vehicle = agv.current;
    if (vehicle) {
      vehicle.body.position.set(
        frame.agv.position[0],
        floorY,
        frame.agv.position[2],
      );
      vehicle.body.rotation.y = frame.agv.yaw;
      vehicle.setDeckLift(frame.deckLift);
    }
    first.current?.setJoints(frame.arms[0]);
    second.current?.setJoints(frame.arms[1]);
  });
  return (
    <>
      <LabAgv actorRef={agv} />
      <UrRobotArm
        position={WORKSTATION_ARM_MOUNTS[0].position}
        yaw={WORKSTATION_ARM_MOUNTS[0].yaw}
        joints={frame.arms[0]}
        rigRef={first}
        onError={localizedArmError}
        toolAttachment={<TrayGripper />}
      />
      <UrRobotArm
        position={WORKSTATION_ARM_MOUNTS[1].position}
        yaw={WORKSTATION_ARM_MOUNTS[1].yaw}
        joints={frame.arms[1]}
        rigRef={second}
        onError={localizedArmError}
        toolAttachment={<TrayGripper />}
      />
    </>
  );
}
