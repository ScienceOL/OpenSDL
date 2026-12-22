import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import { Object3D, type DirectionalLight } from "three";
import {
  computeBoundsFromRoom,
  computeShadowFrustum,
  resolveQualityBudget,
  resolveStudioPresetConfig,
  type RenderQuality,
  type StudioBounds,
  type StudioPreset,
} from "./studioConfig";

export interface StudioLightingProps {
  roomBounds?: StudioBounds;
  preset?: StudioPreset;
  quality?: RenderQuality;
  dark?: boolean;
  shadowMargin?: number;
}

export function StudioLighting({
  roomBounds,
  preset = "cycles",
  quality = "high",
  dark = false,
  shadowMargin = 0.45,
}: StudioLightingProps) {
  const { invalidate } = useThree();
  const keyLightRef = useRef<DirectionalLight | null>(null);

  const config = useMemo(
    () => resolveStudioPresetConfig(preset, dark),
    [preset, dark],
  );
  const budget = useMemo(() => resolveQualityBudget(quality), [quality]);
  const bounds = useMemo(
    () =>
      roomBounds
        ? computeBoundsFromRoom({ bounds: roomBounds })
        : computeBoundsFromRoom(null),
    [roomBounds],
  );
  const frustum = useMemo(
    () =>
      computeShadowFrustum(
        bounds,
        config.lighting.key.direction,
        config.lighting.fill.direction,
        config.lighting.rim.direction,
        shadowMargin,
      ),
    [bounds, config, shadowMargin],
  );

  const sharedTarget = useMemo(() => new Object3D(), []);

  useEffect(() => {
    const [targetX, targetY, targetZ] = frustum.target;
    sharedTarget.position.set(targetX, targetY, targetZ);
    sharedTarget.updateMatrixWorld();

    const keyLight = keyLightRef.current;
    if (keyLight?.shadow?.camera) {
      keyLight.shadow.camera.left = frustum.left;
      keyLight.shadow.camera.right = frustum.right;
      keyLight.shadow.camera.top = frustum.top;
      keyLight.shadow.camera.bottom = frustum.bottom;
      keyLight.shadow.camera.near = frustum.near;
      keyLight.shadow.camera.far = frustum.far;
      keyLight.shadow.camera.updateProjectionMatrix();
      keyLight.shadow.needsUpdate = true;
    }
    invalidate();
  }, [frustum, sharedTarget, budget.shadowMapSize, config, invalidate]);

  return (
    <group name="studio_lighting_rig">
      <primitive object={sharedTarget} />

      <directionalLight
        ref={keyLightRef}
        key={`studio-key-${budget.shadowMapSize}`}
        name="studio_key_light"
        position={frustum.keyPosition}
        target={sharedTarget}
        color={config.lighting.key.color}
        intensity={config.lighting.key.intensity}
        castShadow
        shadow-mapSize={[budget.shadowMapSize, budget.shadowMapSize]}
        shadow-bias={config.lighting.shadowBias}
        shadow-normalBias={config.lighting.shadowNormalBias}
        shadow-radius={config.lighting.shadowRadius}
      />

      <directionalLight
        name="studio_fill_light"
        position={frustum.fillPosition}
        target={sharedTarget}
        color={config.lighting.fill.color}
        intensity={config.lighting.fill.intensity}
        castShadow={false}
      />

      <directionalLight
        name="studio_rim_light"
        position={frustum.rimPosition}
        target={sharedTarget}
        color={config.lighting.rim.color}
        intensity={config.lighting.rim.intensity}
        castShadow={false}
      />

      <hemisphereLight
        name="studio_hemisphere_light"
        args={[
          config.lighting.hemisphere.skyColor,
          config.lighting.hemisphere.groundColor,
          config.lighting.hemisphere.intensity,
        ]}
      />
    </group>
  );
}
