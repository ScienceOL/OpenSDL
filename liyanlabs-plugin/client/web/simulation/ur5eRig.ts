import type { Group, Object3D, Vector3 } from "three";
import type { Ur5eJointAngles } from "../../shared/core/simulationWorkstation";
import {
  createArticulatedRig,
  validateArticulatedHierarchy,
  type ArticulatedRigSpec,
} from "./articulatedRig";

const UR5E_RIG_SPEC: ArticulatedRigSpec = {
  label: "UR5e",
  baseNode: "base_link",
  toolNode: "tool0",
  joints: [
    { name: "shoulder_pan_joint", axis: "z" },
    { name: "shoulder_lift_joint", axis: "z" },
    { name: "elbow_joint", axis: "z" },
    { name: "wrist_1_joint", axis: "z" },
    { name: "wrist_2_joint", axis: "z" },
    { name: "wrist_3_joint", axis: "z" },
  ],
};

export interface Ur5eRig {
  readonly scene: Group;
  readonly base: Object3D;
  readonly joints: readonly Object3D[];
  readonly tool: Object3D;
  setJoints(angles: Ur5eJointAngles): void;
  toolPosition(): Vector3;
  basePosition(): Vector3;
  dispose(): void;
}

export function validateUr5eHierarchy(root: Object3D) {
  return validateArticulatedHierarchy(root, UR5E_RIG_SPEC);
}

export function createUr5eRig(source: Group): Ur5eRig {
  return createArticulatedRig(source, UR5E_RIG_SPEC);
}
