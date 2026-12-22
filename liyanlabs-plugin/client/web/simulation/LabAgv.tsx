import { useEffect, useState, type RefObject } from "react";
import { createLabAgvModel, type LabAgvModel } from "./labAgvModel";
import { useLaboratoryKit } from "./LaboratoryKit";
export function LabAgv({
  actorRef,
}: {
  actorRef: RefObject<LabAgvModel | null>;
}) {
  const kit = useLaboratoryKit();
  const [model, setModel] = useState<LabAgvModel | null>(null);
  useEffect(() => {
    const owned = createLabAgvModel(kit);
    actorRef.current = owned;
    setModel(owned);
    return () => {
      actorRef.current = null;
      owned.dispose();
    };
  }, [actorRef, kit]);
  return model ? <primitive object={model.body} dispose={null} /> : null;
}
