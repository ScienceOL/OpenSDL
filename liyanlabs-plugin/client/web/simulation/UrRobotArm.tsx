import { createPortal } from "@react-three/fiber";
import type { Ur5eRig } from "./ur5eRig";
import { useEffect, useRef, type RefObject, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Vector3Tuple } from "three";
import type { Ur5eJointAngles } from "../../shared/core/simulationWorkstation";
import { StatefulButton } from "@liyanlabs/plugin-ui";
import { SceneLabel } from "./SceneLabel";
import { useUr5eAsset } from "./useUr5eAsset";

export function UrRobotArm({
  position,
  yaw,
  joints,
  onError,
  rigRef,
  toolAttachment,
}: {
  position: Vector3Tuple;
  yaw: number;
  joints: Ur5eJointAngles;
  onError: () => void;
  rigRef?: RefObject<Ur5eRig | null>;
  toolAttachment?: ReactNode;
}) {
  const { t } = useTranslation();
  const asset = useUr5eAsset();
  const errorHandler = useRef(onError);
  useEffect(() => {
    errorHandler.current = onError;
  }, [onError]);
  const rig = asset.status === "ready" ? asset.rig : null;
  useEffect(() => {
    rig?.setJoints(joints);
    if (rigRef) rigRef.current = rig;
    return () => {
      if (rigRef) rigRef.current = null;
    };
  }, [rig, joints, rigRef]);
  useEffect(() => {
    if (asset.status === "error") errorHandler.current();
  }, [asset.status]);
  return (
    <>
      <group position={position} rotation={[0, yaw, 0]}>
        {rig && <primitive object={rig.scene} dispose={null} />}
        {rig && toolAttachment && createPortal(toolAttachment, rig.tool)}
      </group>
      {!rig && (
        <SceneLabel>
          <div
            role="status"
            className="osdl:pointer-events-auto osdl:flex osdl:max-w-44 osdl:flex-col osdl:gap-1 osdl:rounded-sm osdl:border osdl:border-stone-200 osdl:bg-stone-50/95 osdl:p-2 osdl:text-center osdl:text-2xs osdl:text-stone-700 osdl:shadow-sm osdl:dark:border-stone-700 osdl:dark:bg-stone-900/95 osdl:dark:text-stone-200"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span>
              {t(
                asset.status === "error"
                  ? "capsule.simulation.armFailed"
                  : "capsule.simulation.armLoading",
              )}
            </span>
            <StatefulButton
              state={asset.status === "loading" ? "loading" : "error"}
              loadingText={t("capsule.simulation.armLoading")}
              errorText={t("common.retry")}
              size="sm"
              variant="outline"
              onClick={(event) => {
                event.stopPropagation();
                asset.retry();
              }}
            >
              {t("common.retry")}
            </StatefulButton>
          </div>
        </SceneLabel>
      )}
    </>
  );
}
