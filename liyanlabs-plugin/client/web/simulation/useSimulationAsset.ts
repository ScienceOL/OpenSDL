import { useCallback, useEffect, useState } from "react";
import type { Object3D } from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  bindInstrument,
  createReadouts,
  type InstrumentBinding,
} from "@opensdl/instrument-model";
import { applyLaboratoryPreviewMaterials } from "./laboratoryPreviewMaterials";
import { configureAssetShadows } from "./simulationAssetResources";
import { acquireGltfAsset } from "./gltfAssetPool";
import { enhanceGltfMaterials } from "./studio";

type AssetInstance = {
  model: Object3D;
  binding: InstrumentBinding | null;
  readouts: ReturnType<typeof createReadouts> | null;
};
type AssetState = {
  identity: string;
  digest: string | undefined;
  url: string | undefined;
} & (
  | { status: "unavailable" | "loading" | "error"; instance?: never }
  | { status: "ready"; instance: AssetInstance }
);
export function useSimulationAsset(
  identity: string,
  digest?: string,
  url?: string,
) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<AssetState>({
    identity,
    digest,
    url,
    status: digest ? "loading" : "unavailable",
  });
  const retry = useCallback(
    () => setAttempt((currentAttempt) => currentAttempt + 1),
    [],
  );
  useEffect(() => {
    setState({
      identity,
      digest,
      url,
      status: digest ? "loading" : "unavailable",
    });
    if (!digest) return;
    let instance: AssetInstance | undefined;
    const release = acquireGltfAsset({
      key: `instrument:${identity}`,
      digest,
      manifest: url === undefined ? identity : undefined,
      url,
      prepare: (asset) => {
        applyLaboratoryPreviewMaterials(
          asset.scene,
          identity,
          asset.parser.json.materials?.length ?? 0,
        );
        enhanceGltfMaterials(asset.scene);
        configureAssetShadows(asset.scene);
      },
      ready: (asset) => {
        const scene = clone(asset.scene);
        const binding = bindInstrument(scene);
        const model = scene;
        model.userData.previewDigest = digest;
        const readouts = binding ? createReadouts(binding) : null;
        readouts?.update({});
        const next = { model, binding, readouts };
        instance = next;
        setState({ identity, digest, url, status: "ready", instance: next });
      },
      failed: () => setState({ identity, digest, url, status: "error" }),
    });
    return () => {
      instance?.readouts?.dispose();
      instance?.model.removeFromParent();
      release();
    };
  }, [identity, url, digest, attempt]);
  const current =
    state.identity === identity && state.digest === digest && state.url === url
      ? state
      : {
          identity,
          digest,
          url,
          status: digest ? ("loading" as const) : ("unavailable" as const),
        };
  return { ...current, retry };
}
