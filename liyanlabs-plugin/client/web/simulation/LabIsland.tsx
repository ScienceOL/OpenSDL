import { useLayoutEffect, useState } from "react";
import type { WorkstationIsland } from "../../shared/core/simulationWorkstation";
import type {
  LaboratoryPartInstance,
  LaboratoryLightingPolicy,
} from "./laboratoryMaterialPolicy";
import { useLaboratoryKit } from "./LaboratoryKit";

export function LabIsland({
  island,
  decorated,
  floorY,
  lightingPolicy,
}: {
  island: WorkstationIsland;
  dark: boolean;
  decorated: boolean;
  floorY: number;
  lightingPolicy: LaboratoryLightingPolicy;
}) {
  const kit = useLaboratoryKit();
  const [parts, setParts] = useState<{
    top: LaboratoryPartInstance;
    base: LaboratoryPartInstance;
    glassware: LaboratoryPartInstance | null;
  } | null>(null);
  useLayoutEffect(() => {
    const owned = {
      top: kit.clonePart(
        decorated ? `${island.kind}_top` : "support_top",
        lightingPolicy,
      ),
      base: kit.clonePart(
        decorated ? `${island.kind}_base` : "support_base",
        lightingPolicy,
      ),
      glassware: decorated ? kit.clonePart("glassware") : null,
    };
    setParts(owned);
    return () => {
      owned.top.dispose();
      owned.base.dispose();
      owned.glassware?.dispose();
    };
  }, [kit, decorated, island.kind, lightingPolicy]);
  if (!parts) return null;
  const { top, base, glassware } = parts;
  const [width, depth] = island.size;
  const authoredWidth = decorated ? 2.6 : 0.7,
    authoredDepth = decorated ? 1.8 : 0.7;
  return (
    <group position={island.center} dispose={null}>
      <primitive
        object={top}
        scale={[width / authoredWidth, 1, depth / authoredDepth]}
      />
      <primitive
        object={base}
        position={[0, floorY - island.surfaceY, 0]}
        scale={[
          width / authoredWidth,
          (island.surfaceY - floorY - 0.08) / 0.86,
          depth / authoredDepth,
        ]}
      />
      {glassware && <primitive object={glassware} position={[0.4, 0, -0.65]} />}
    </group>
  );
}
