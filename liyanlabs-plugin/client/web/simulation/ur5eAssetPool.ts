import { acquirePooledGltfRig } from "./pooledGltfRig";
import { createUr5eRig, validateUr5eHierarchy, type Ur5eRig } from "./ur5eRig";

export function acquireUr5eAsset(
  ready: (rig: Ur5eRig) => void,
  failed: () => void,
) {
  return acquirePooledGltfRig({
    key: "laboratory:ur5e",
    assetPath: "laboratory/ur5e/ur5e.glb",
    prepare: (scene) => {
      validateUr5eHierarchy(scene);
    },
    createRig: createUr5eRig,
    ready,
    failed,
  });
}
