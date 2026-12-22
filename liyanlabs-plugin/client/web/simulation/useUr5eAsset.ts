import { usePooledGltfRig } from "./pooledGltfRig";
import { acquireUr5eAsset } from "./ur5eAssetPool";

export function useUr5eAsset() {
  return usePooledGltfRig(acquireUr5eAsset);
}
