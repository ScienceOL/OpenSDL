import { URL as FileURL } from "node:url";
import "../__fixtures__/assetIO";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Mesh, Vector3 } from "three";
import { createUr5eRig } from "./ur5eRig";

async function manufacturerScene() {
  const bytes = readFileSync(
    new FileURL("../../assets/laboratory/ur5e/ur5e.glb", import.meta.url),
  );
  const data = new ArrayBuffer(bytes.length);
  new Uint8Array(data).set(bytes);
  return (await new GLTFLoader().parseAsync(data, "")).scene;
}

it("matches source-derived zero and articulated tool coordinates while keeping the base fixed", async () => {
  const source = await manufacturerScene();
  const arm = createUr5eRig(source);
  // URDF: base Rz(pi), offsets d1=.1625,a2=-.425,a3=-.3922,d4=.1333,d5=.0997,d6=.0996;
  // scene = Rx(-pi/2) * ROS. These coordinates were independently evaluated from the source serial chain.
  expect(
    arm.toolPosition().distanceTo(new Vector3(0.8172, 0.0628, -0.2329)),
  ).toBeLessThan(1e-8);
  const fixed = arm.basePosition();
  arm.setJoints([Math.PI / 2, -Math.PI / 2, 0, 0, 0, 0]);
  expect(
    arm.toolPosition().distanceTo(new Vector3(-0.2329, 0.9797, -0.0997)),
  ).toBeLessThan(1e-8);
  expect(arm.basePosition().distanceTo(fixed)).toBe(0);
  expect(arm.toolPosition().distanceTo(fixed)).toBeLessThan(1.4);
  arm.setJoints([0.3, -0.8, 1.2, -1.1, 0.4, 0.7]);
  // Independent scalar Rz*Ry*Rx multiplication of all six YAML origins and flange/tool0.
  expect(
    arm
      .toolPosition()
      .distanceTo(
        new Vector3(
          0.6511782600270373,
          0.2633783689731199,
          -0.43699158749980677,
        ),
      ),
  ).toBeLessThan(1e-8);
  const toolAxisPoint = arm.scene
    .getObjectByName("tool0")!
    .localToWorld(new Vector3(0.1, 0, 0));
  expect(
    toolAxisPoint.distanceTo(
      new Vector3(
        0.5512542864882748,
        0.26726789006629464,
        -0.43725830437302227,
      ),
    ),
  ).toBeLessThan(1e-8);
});

it("clones movable nodes while retaining shared GPU resources until their source owner releases them", async () => {
  const source = await manufacturerScene();
  const left = createUr5eRig(source),
    right = createUr5eRig(source);
  left.setJoints([0, -1.1, 1.5, -1.8, -1.57, 0]);
  expect(left.joints[1]).not.toBe(right.joints[1]);
  expect(right.joints[1].rotation.z).toBeCloseTo(0);
  expect(
    right.toolPosition().distanceTo(new Vector3(0.8172, 0.0628, -0.2329)),
  ).toBeLessThan(1e-8);
  const mesh = source.getObjectByProperty("isMesh", true) as Mesh;
  const shadingModes = new Set<boolean>();
  source.traverse((node) => {
    if (node instanceof Mesh && !Array.isArray(node.material)) {
      shadingModes.add(
        "flatShading" in node.material && node.material.flatShading === true,
      );
    }
  });
  expect(shadingModes).toEqual(new Set([true, false]));
  const dispose = vi.spyOn(mesh.geometry, "dispose");
  expect(left.scene.getObjectByProperty("isMesh", true)).not.toBe(mesh);
  expect(
    (left.scene.getObjectByProperty("isMesh", true) as Mesh).geometry,
  ).toBe(mesh.geometry);
  left.dispose();
  expect(dispose).not.toHaveBeenCalled();
  expect(right.toolPosition().distanceTo(right.basePosition())).toBeLessThan(
    1.4,
  );
});

it("rejects malformed joints and non-finite poses before mutating an arm", async () => {
  const source = await manufacturerScene();
  const arm = createUr5eRig(source);
  const before = arm.toolPosition();
  expect(() => arm.setJoints([1, 2, 3, 4, NaN, 6])).toThrow();
  expect(arm.toolPosition().distanceTo(before)).toBe(0);
  source.getObjectByName("wrist_2_joint")!.removeFromParent();
  expect(() => createUr5eRig(source)).toThrow(/wrist_2_joint/);
});
