import { useEffect, useState } from "react";
import { useFrame } from "@react-three/fiber";
import type { SimulationDisplayEntity } from "../../shared/core/simulationSceneDisplay";
import { useLaboratoryKit } from "./LaboratoryKit";
import { createLaboratoryInstrumentModel } from "./laboratoryInstrumentModel";
export function LabInstrument({
  entity,
  available,
  reducedMotion,
}: {
  entity: SimulationDisplayEntity;
  available: boolean;
  reducedMotion: boolean;
}) {
  const kit = useLaboratoryKit();
  const [model, setModel] = useState<ReturnType<
    typeof createLaboratoryInstrumentModel
  > | null>(null);
  useEffect(() => {
    const owned = createLaboratoryInstrumentModel(kit, entity.kind);
    setModel(owned);
    return () => owned.dispose();
  }, [kit, entity.kind]);
  useEffect(() => {
    model?.update(entity, available);
  }, [model, entity, available]);
  useFrame((_, delta) =>
    model?.step(delta, entity, available && !document.hidden, reducedMotion),
  );
  return model ? <primitive object={model.root} dispose={null} /> : null;
}
