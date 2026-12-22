import * as THREE from "three";
import type {
  HardwareModelId,
  HardwareTwinTelemetry,
} from "../../shared/core/liveLabSimulation";
import { acquireEc66Asset } from "./ec66Rig";
import { createHardwareModel, type HardwareModelInstance } from "./models";
import type { PooledGltfRigAcquire } from "./pooledGltfRig";
import { configureAssetShadows } from "./simulationAssetResources";

export type HardwareCadLoader = PooledGltfRigAcquire<HardwareModelInstance>;

export interface LoadedHardwareModelAsset {
  readonly object: THREE.Object3D;
  readonly dispose: () => void;
}

const PACKAGED_CAD_LOADERS: Partial<
  Record<HardwareModelId, HardwareCadLoader>
> = {
  "elite-es66-robot": acquireEc66Asset,
};

export function getPackagedCadLoader(
  modelId: HardwareModelId,
): HardwareCadLoader | undefined {
  return PACKAGED_CAD_LOADERS[modelId];
}

function createProceduralHardwareAsset(
  modelId: HardwareModelId,
  telemetry?: HardwareTwinTelemetry,
): LoadedHardwareModelAsset {
  const model = createHardwareModel(modelId);
  if (telemetry) {
    model.applyTelemetry(telemetry);
  }
  return {
    object: model.root,
    dispose: () => {
      model.root.removeFromParent();
      model.dispose();
    },
  };
}

export function loadHardwareModelAsset(
  modelId: HardwareModelId,
  signal: AbortSignal,
  telemetry?: HardwareTwinTelemetry,
): Promise<LoadedHardwareModelAsset> {
  const cadLoader = getPackagedCadLoader(modelId);
  if (!cadLoader) {
    if (signal.aborted) {
      return Promise.resolve({ object: new THREE.Group(), dispose: () => {} });
    }
    return Promise.resolve(createProceduralHardwareAsset(modelId, telemetry));
  }
  return new Promise<LoadedHardwareModelAsset>((resolve) => {
    let settled = false;
    let releaseAsset: (() => void) | null = null;
    let releaseDeferred = false;

    const releasePool = () => {
      if (releaseAsset) {
        const release = releaseAsset;
        releaseAsset = null;
        release();
      } else {
        releaseDeferred = true;
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      releasePool();
      resolve({ object: new THREE.Group(), dispose: () => {} });
    };

    const fallback = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      releasePool();
      resolve(createProceduralHardwareAsset(modelId, telemetry));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    releaseAsset = cadLoader((rig) => {
      if (settled) {
        releasePool();
        return;
      }
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (telemetry) {
        rig.applyTelemetry(telemetry);
      }
      configureAssetShadows(rig.root);
      resolve({
        object: rig.root,
        dispose: () => {
          rig.root.removeFromParent();
          releasePool();
        },
      });
    }, fallback);
    if (releaseDeferred) {
      releasePool();
    }
  });
}
