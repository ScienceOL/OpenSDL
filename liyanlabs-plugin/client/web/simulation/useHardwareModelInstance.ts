import { useEffect, useState } from "react";
import type { HardwareModelId } from "../../shared/core/liveLabSimulation";
import { getPackagedCadLoader } from "./hardwareModelAssets";
import { createHardwareModel, type HardwareModelInstance } from "./models";
import { usePooledGltfRig } from "./pooledGltfRig";

interface ProceduralModelEntry {
  readonly modelId: HardwareModelId;
  readonly instance: HardwareModelInstance;
}

export function useHardwareModelInstance(
  modelId: HardwareModelId,
): HardwareModelInstance | null {
  const cadLoader = getPackagedCadLoader(modelId);
  const cadAsset = usePooledGltfRig(cadLoader);
  const needsProcedural =
    cadLoader === undefined || cadAsset.status === "error";
  const [procedural, setProcedural] = useState<ProceduralModelEntry | null>(
    null,
  );

  useEffect(() => {
    if (!needsProcedural) {
      setProcedural(null);
      return undefined;
    }
    const instance = createHardwareModel(modelId);
    setProcedural({ modelId, instance });
    return () => {
      instance.root.removeFromParent();
      instance.dispose();
      setProcedural((current) =>
        current?.instance === instance ? null : current,
      );
    };
  }, [modelId, needsProcedural]);

  if (cadLoader !== undefined) {
    if (cadAsset.status === "ready") {
      return cadAsset.rig;
    }
    if (cadAsset.status !== "error") {
      return null;
    }
  }

  return procedural && procedural.modelId === modelId
    ? procedural.instance
    : null;
}
