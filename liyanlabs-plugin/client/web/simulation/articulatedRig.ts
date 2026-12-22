import { Group, Vector3, type Object3D } from "three";
import { configureAssetShadows } from "./simulationAssetResources";

export type JointRotationAxis = "x" | "y" | "z" | "-x" | "-y" | "-z";

export interface ArticulatedJointSpec {
  readonly name: string;
  readonly axis: JointRotationAxis;
}

export interface ArticulatedRigSpec {
  readonly label: string;
  readonly baseNode: string;
  readonly toolNode: string;
  readonly joints: readonly ArticulatedJointSpec[];
}

export interface ArticulatedHierarchy {
  readonly base: Object3D;
  readonly tool: Object3D;
  readonly joints: readonly Object3D[];
}

export interface ArticulatedRig extends ArticulatedHierarchy {
  readonly scene: Group;
  setJoints(angles: readonly number[]): void;
  toolPosition(): Vector3;
  basePosition(): Vector3;
  dispose(): void;
}

function applyJointRotation(
  joint: Object3D,
  axis: JointRotationAxis,
  radians: number,
): void {
  switch (axis) {
    case "x":
      joint.rotation.set(radians, 0, 0);
      return;
    case "-x":
      joint.rotation.set(-radians, 0, 0);
      return;
    case "y":
      joint.rotation.set(0, radians, 0);
      return;
    case "-y":
      joint.rotation.set(0, -radians, 0);
      return;
    case "z":
      joint.rotation.set(0, 0, radians);
      return;
    case "-z":
      joint.rotation.set(0, 0, -radians);
      return;
  }
}

export function validateArticulatedHierarchy(
  root: Object3D,
  spec: ArticulatedRigSpec,
): ArticulatedHierarchy {
  const counts = new Map<string, number>();
  const matches = new Map<string, Object3D>();
  counts.set(spec.baseNode, 0);
  counts.set(spec.toolNode, 0);
  for (const jointSpec of spec.joints) {
    counts.set(jointSpec.name, 0);
  }

  root.traverse((candidate) => {
    const seen = counts.get(candidate.name);
    if (seen === undefined) return;
    counts.set(candidate.name, seen + 1);
    if (seen === 0) {
      matches.set(candidate.name, candidate);
    }
  });

  const requireUnique = (nodeName: string): Object3D => {
    if (counts.get(nodeName) !== 1) {
      throw new Error(`Malformed ${spec.label} node: ${nodeName}`);
    }
    return matches.get(nodeName)!;
  };

  const joints = spec.joints.map((jointSpec) => requireUnique(jointSpec.name));
  const base = requireUnique(spec.baseNode);
  const tool = requireUnique(spec.toolNode);

  let ancestor = tool.parent;
  for (let jointIndex = joints.length - 1; jointIndex >= 0; jointIndex -= 1) {
    while (ancestor && ancestor !== joints[jointIndex]) {
      ancestor = ancestor.parent;
    }
    if (!ancestor) {
      throw new Error(
        `Malformed ${spec.label} joint chain: ${spec.joints[jointIndex].name}`,
      );
    }
    ancestor = ancestor.parent;
  }
  while (ancestor && ancestor !== base) {
    ancestor = ancestor.parent;
  }
  if (!ancestor) {
    throw new Error(`Malformed ${spec.label} joint chain: ${spec.baseNode}`);
  }

  return { base, tool, joints };
}

export function createArticulatedRig(
  source: Group,
  spec: ArticulatedRigSpec,
): ArticulatedRig {
  const scene = source.clone(true);
  const { base, tool, joints } = validateArticulatedHierarchy(scene, spec);

  configureAssetShadows(scene);

  return {
    scene,
    base,
    tool,
    joints,
    setJoints(angles: readonly number[]) {
      if (angles.length !== spec.joints.length) {
        throw new Error(`Invalid ${spec.label} joint angles`);
      }
      for (
        let jointIndex = 0;
        jointIndex < spec.joints.length;
        jointIndex += 1
      ) {
        if (!Number.isFinite(angles[jointIndex])) {
          throw new Error(`Invalid ${spec.label} joint angles`);
        }
      }
      for (
        let jointIndex = 0;
        jointIndex < spec.joints.length;
        jointIndex += 1
      ) {
        applyJointRotation(
          joints[jointIndex],
          spec.joints[jointIndex].axis,
          angles[jointIndex],
        );
      }
      scene.updateMatrixWorld(true);
    },
    toolPosition: () => tool.getWorldPosition(new Vector3()),
    basePosition: () => base.getWorldPosition(new Vector3()),
    dispose() {
      scene.removeFromParent();
    },
  };
}
